/** Pi Learn-only presentation. The model supplies parameters, never code or actions. */
export const ACTIVITY_GUIDE = [
  'In Pi Learn, offer an interactive activity only when manipulating a variable teaches more than prose. Ask for a prediction first with the existing prediction quiz or a plain question, then wait.',
  'Emit one top-level `learn-activity` fenced block in your completed reply. Its entire body is JSON using one of these shapes (version 1):',
  '- Bounded queue: {"version":1,"kind":"queue","title":"Bounded queue","prompt":"Predict when the queue fills.","capacity":20,"arrival":8,"service":6,"initial":0,"seconds":20} (whole numbers: capacity 1–1000, arrival 0–100, service 0–200, initial 0–capacity, seconds 1–120).',
  '- Tradeoff curve: {"version":1,"kind":"tradeoff","title":"Utilization vs latency","prompt":"Predict where latency spikes.","xLabel":"Utilization (%)","yLabel":"Latency (ms)","xMin":10,"xMax":95,"xStep":5,"xInitial":50,"points":[{"x":10,"y":2},{"x":50,"y":5},{"x":80,"y":15},{"x":95,"y":60}]} (2–20 strictly increasing x points).',
  '- Step trace: {"version":1,"kind":"trace","title":"TCP handshake","prompt":"Step through each transition.","steps":[{"label":"1. SYN","state":"SYN_SENT","detail":"Client sends initial sequence number."}]} (2–12 steps).',
  '- Classify: {"version":1,"kind":"classify","title":"Failure modes","prompt":"Assign each symptom to its cause.","buckets":["Timeout","Backpressure"],"items":[{"text":"Queue depth hits cap","bucket":1}]} (2–4 buckets, 2–8 items; bucket index optional).',
  'Include a short prose fallback outside the block. Ask the learner to report what they changed, saw and why; adapt the next question to their explanation. A prediction or control change is not evidence of mastery. Do not emit executable or transcluded embeds in replies.',
].join('\n');

export interface QueueActivity {
  version: 1;
  kind: 'queue';
  title: string;
  prompt: string;
  capacity: number;
  arrival: number;
  service: number;
  initial: number;
  seconds: number;
}

export interface TradeoffPoint {
  x: number;
  y: number;
}

export interface TradeoffActivity {
  version: 1;
  kind: 'tradeoff';
  title: string;
  prompt: string;
  xLabel: string;
  yLabel: string;
  xMin: number;
  xMax: number;
  xStep: number;
  xInitial: number;
  points: TradeoffPoint[];
}

export interface TraceStep {
  label: string;
  state: string;
  detail?: string;
}

export interface TraceActivity {
  version: 1;
  kind: 'trace';
  title: string;
  prompt: string;
  steps: TraceStep[];
}

export interface ClassifyItem {
  text: string;
  bucket?: number;
}

export interface ClassifyActivity {
  version: 1;
  kind: 'classify';
  title: string;
  prompt: string;
  buckets: string[];
  items: ClassifyItem[];
}

export type LearnActivity = QueueActivity | TradeoffActivity | TraceActivity | ClassifyActivity;

const QUEUE_FIELDS = new Set(['version', 'kind', 'title', 'prompt', 'capacity', 'arrival', 'service', 'initial', 'seconds']);
const TRADEOFF_FIELDS = new Set(['version', 'kind', 'title', 'prompt', 'xLabel', 'yLabel', 'xMin', 'xMax', 'xStep', 'xInitial', 'points']);
const TRACE_FIELDS = new Set(['version', 'kind', 'title', 'prompt', 'steps']);
const CLASSIFY_FIELDS = new Set(['version', 'kind', 'title', 'prompt', 'buckets', 'items']);

const isText = (x: unknown, max: number): x is string => typeof x === 'string' && x.trim().length > 0 && x.length <= max;
const isInt = (x: unknown, min: number, max: number): x is number =>
  typeof x === 'number' && Number.isInteger(x) && x >= min && x <= max;
const isFiniteNum = (x: unknown, min: number, max: number): x is number =>
  typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max;
const hasOnly = (obj: Record<string, unknown>, allowed: Set<string>) => Object.keys(obj).every((k) => allowed.has(k));

export function parseActivity(raw: string): LearnActivity | null {
  if (raw.length > 4096) return null;
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== 'object' || Array.isArray(v) || v.version !== 1) return null;
    if (!isText(v.title, 100) || !isText(v.prompt, 400)) return null;

    if (v.kind === 'queue') {
      if (!hasOnly(v, QUEUE_FIELDS)) return null;
      if (!isInt(v.capacity, 1, 1000) || !isInt(v.arrival, 0, 100) || !isInt(v.service, 0, 200)
        || !isInt(v.initial, 0, v.capacity) || !isInt(v.seconds, 1, 120)) return null;
      return v;
    }

    if (v.kind === 'tradeoff') {
      if (!hasOnly(v, TRADEOFF_FIELDS)) return null;
      if (!isText(v.xLabel, 60) || !isText(v.yLabel, 60)) return null;
      if (!isFiniteNum(v.xMin, -1e6, 1e6) || !isFiniteNum(v.xMax, v.xMin, 1e6) || v.xMax <= v.xMin) return null;
      if (!isFiniteNum(v.xStep, 0.001, v.xMax - v.xMin)) return null;
      if (!isFiniteNum(v.xInitial, v.xMin, v.xMax)) return null;
      if (!Array.isArray(v.points) || v.points.length < 2 || v.points.length > 20) return null;
      let prevX = -Infinity;
      for (const p of v.points) {
        if (!p || typeof p !== 'object' || Array.isArray(p) || !hasOnly(p, new Set(['x', 'y']))) return null;
        if (!isFiniteNum(p.x, -1e6, 1e6) || !isFiniteNum(p.y, -1e6, 1e6) || p.x <= prevX) return null;
        prevX = p.x;
      }
      return v;
    }

    if (v.kind === 'trace') {
      if (!hasOnly(v, TRACE_FIELDS)) return null;
      if (!Array.isArray(v.steps) || v.steps.length < 2 || v.steps.length > 12) return null;
      for (const s of v.steps) {
        if (!s || typeof s !== 'object' || Array.isArray(s) || !hasOnly(s, new Set(['label', 'state', 'detail']))) return null;
        if (!isText(s.label, 80) || !isText(s.state, 160)) return null;
        if (s.detail !== undefined && !isText(s.detail, 300)) return null;
      }
      return v;
    }

    if (v.kind === 'classify') {
      if (!hasOnly(v, CLASSIFY_FIELDS)) return null;
      if (!Array.isArray(v.buckets) || v.buckets.length < 2 || v.buckets.length > 4) return null;
      if (!v.buckets.every((b: unknown) => isText(b, 60))) return null;
      if (!Array.isArray(v.items) || v.items.length < 2 || v.items.length > 8) return null;
      for (const item of v.items) {
        if (!item || typeof item !== 'object' || Array.isArray(item) || !hasOnly(item, new Set(['text', 'bucket']))) return null;
        if (!isText(item.text, 160)) return null;
        if (item.bucket !== undefined && !isInt(item.bucket, 0, v.buckets.length - 1)) return null;
      }
      return v;
    }

    return null;
  } catch {
    return null;
  }
}

export function queueDepth(q: QueueActivity, service: number, time: number): number {
  return Math.min(q.capacity, Math.max(0, q.initial + (q.arrival - service) * time));
}

export function interpolateTradeoff(points: TradeoffPoint[], x: number): number {
  if (x <= points[0].x) return points[0].y;
  const last = points[points.length - 1];
  if (x >= last.x) return last.y;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (x <= b.x) {
      const t = (x - a.x) / (b.x - a.x);
      return a.y + t * (b.y - a.y);
    }
  }
  return last.y;
}

const fmtNum = (v: number) => String(Number(v.toFixed(2)));

function addFooterActions(
  card: HTMLElement,
  readOnly: boolean,
  onReset: () => void,
  getObservation: () => string,
  onObserve?: (text: string) => void,
) {
  if (readOnly) {
    card.createEl('p', { cls: 'pi-learn-experiment-assumptions', text: 'Saved experiment setup · control changes were not recorded.' });
    return;
  }
  const actions = card.createDiv({ cls: 'pi-learn-experiment-actions' });
  const reset = actions.createEl('button', { text: 'Reset experiment', attr: { type: 'button' } });
  reset.onclick = onReset;
  if (onObserve) {
    const draft = actions.createEl('button', { text: 'Draft observation', cls: 'mod-cta', attr: { type: 'button' } });
    draft.onclick = () => onObserve(getObservation());
  }
}

export function renderActivity(
  el: HTMLElement,
  activity: LearnActivity,
  readOnly: boolean,
  onObserve?: (summary: string) => void,
): void {
  if (activity.kind === 'queue') return renderQueue(el, activity, readOnly, onObserve);
  if (activity.kind === 'tradeoff') return renderTradeoff(el, activity, readOnly, onObserve);
  if (activity.kind === 'trace') return renderTrace(el, activity, readOnly, onObserve);
  if (activity.kind === 'classify') return renderClassify(el, activity, readOnly, onObserve);
}

function renderQueue(el: HTMLElement, q: QueueActivity, readOnly: boolean, onObserve?: (summary: string) => void) {
  const card = el.createEl('fieldset', { cls: 'pi-learn-experiment' });
  card.createEl('legend', { text: q.title });
  card.createEl('p', { text: q.prompt });
  card.createEl('p', {
    cls: 'pi-learn-experiment-assumptions',
    text: `${q.initial} of ${q.capacity} items initially · ${q.arrival} arrivals/s · ${q.seconds} s. Fixed rates; the full buffer blocks excess arrivals.`,
  });
  const control = card.createEl('label');
  const label = control.createSpan();
  const slider = control.createEl('input', {
    attr: { type: 'range', min: '0', max: String(Math.max(1, q.service, q.arrival * 2)), step: '1', value: String(q.service) },
  });
  const output = card.createEl('output', { attr: { 'aria-live': 'polite' } });

  const svgNS = 'http://www.w3.org/2000/svg';
  const svgEl = (tag: string, cls?: string) => {
    const node = el.ownerDocument.createElementNS(svgNS, tag);
    if (cls) node.setAttribute('class', cls);
    return node;
  };
  const left = 30, right = 290, top = 10, bottom = 82;
  const width = right - left, height = bottom - top;

  const plot = svgEl('svg', 'pi-learn-experiment-plot');
  plot.setAttribute('viewBox', '0 0 300 102');
  plot.setAttribute('aria-hidden', 'true');

  const bounds = svgEl('path', 'pi-learn-experiment-bounds');
  bounds.setAttribute('d', `M${left} ${top} H${right} M${left} ${bottom} H${right}`);

  const axisText = (x: number, y: number, txt: string, anchor = 'start') => {
    const t = svgEl('text', 'pi-learn-experiment-axis');
    t.setAttribute('x', String(x));
    t.setAttribute('y', String(y));
    t.setAttribute('text-anchor', anchor);
    t.textContent = txt;
    return t;
  };
  plot.append(
    bounds,
    axisText(left - 4, top + 3, String(q.capacity), 'end'),
    axisText(left - 4, bottom + 3, '0', 'end'),
    axisText(left, bottom + 14, '0s', 'start'),
    axisText(right, bottom + 14, `${q.seconds}s`, 'end'),
  );

  const area = svgEl('polygon', 'pi-learn-experiment-area');
  const markerLine = svgEl('line', 'pi-learn-experiment-marker');
  markerLine.setAttribute('y1', String(top));
  markerLine.setAttribute('y2', String(bottom));
  const line = svgEl('polyline', 'pi-learn-experiment-line');
  const markerDot = svgEl('circle', 'pi-learn-experiment-dot');
  markerDot.setAttribute('r', '3.5');
  plot.append(area, markerLine, line, markerDot);
  card.appendChild(plot);

  let lastSummary = '';
  const update = () => {
    const service = Number(slider.value);
    const delta = q.arrival - service;
    label.textContent = `Service rate: ${service} items/s`;
    const end = queueDepth(q, service, q.seconds);
    const threshold = delta > 0 ? (q.capacity - q.initial) / delta : delta < 0 ? q.initial / -delta : Infinity;
    const reached = threshold > 0 && threshold <= q.seconds;
    const transition = reached ? ` ${delta > 0 ? 'Full' : 'Empty'} at ${fmtNum(threshold)} s.` : '';
    const msg = `Depth after ${q.seconds} s: ${end}/${q.capacity} items. ${delta === 0 ? 'Balanced; depth stays constant.' : delta > 0 ? 'Arrivals outpace service.' : 'Service outpaces arrivals.'}${transition}`;
    output.textContent = msg;
    lastSummary = `In "${q.title}" at service=${service}/s (arrival=${q.arrival}/s): ${msg} Because `;

    const xy = (time: number): [number, number] => [
      left + (time / q.seconds) * width,
      bottom - (queueDepth(q, service, time) / q.capacity) * height,
    ];
    const pts = [xy(0), ...(reached ? [xy(threshold)] : []), xy(q.seconds)];
    line.setAttribute('points', pts.map(([x, y]) => `${x},${y}`).join(' '));
    area.setAttribute('points', [`${left},${bottom}`, ...pts.map(([x, y]) => `${x},${y}`), `${right},${bottom}`].join(' '));
    if (reached) {
      const [tx, ty] = xy(threshold);
      markerLine.setAttribute('x1', String(tx));
      markerLine.setAttribute('x2', String(tx));
      markerLine.setAttribute('visibility', 'visible');
      markerDot.setAttribute('cx', String(tx));
      markerDot.setAttribute('cy', String(ty));
      markerDot.setAttribute('visibility', 'visible');
    } else {
      markerLine.setAttribute('visibility', 'hidden');
      markerDot.setAttribute('visibility', 'hidden');
    }
  };
  slider.value = String(q.service);
  slider.addEventListener('input', update);
  if (readOnly) slider.disabled = true;
  addFooterActions(card, readOnly, () => { slider.value = String(q.service); update(); }, () => lastSummary, onObserve);
  update();
}

function renderTradeoff(el: HTMLElement, t: TradeoffActivity, readOnly: boolean, onObserve?: (summary: string) => void) {
  const card = el.createEl('fieldset', { cls: 'pi-learn-experiment' });
  card.createEl('legend', { text: t.title });
  card.createEl('p', { text: t.prompt });
  const control = card.createEl('label');
  const label = control.createSpan();
  const slider = control.createEl('input', {
    attr: { type: 'range', min: String(t.xMin), max: String(t.xMax), step: String(t.xStep), value: String(t.xInitial) },
  });
  const output = card.createEl('output', { attr: { 'aria-live': 'polite' } });

  const svgNS = 'http://www.w3.org/2000/svg';
  const svgEl = (tag: string, cls?: string) => {
    const node = el.ownerDocument.createElementNS(svgNS, tag);
    if (cls) node.setAttribute('class', cls);
    return node;
  };
  const left = 36, right = 290, top = 10, bottom = 82;
  const width = right - left, height = bottom - top;
  const ys = t.points.map((p) => p.y);
  const yMin = Math.min(0, ...ys);
  const yMax = Math.max(...ys, yMin + 1);

  const plot = svgEl('svg', 'pi-learn-experiment-plot');
  plot.setAttribute('viewBox', '0 0 300 102');
  plot.setAttribute('aria-hidden', 'true');

  const bounds = svgEl('path', 'pi-learn-experiment-bounds');
  bounds.setAttribute('d', `M${left} ${top} H${right} M${left} ${bottom} H${right}`);
  const axisText = (x: number, y: number, txt: string, anchor = 'start') => {
    const node = svgEl('text', 'pi-learn-experiment-axis');
    node.setAttribute('x', String(x));
    node.setAttribute('y', String(y));
    node.setAttribute('text-anchor', anchor);
    node.textContent = txt;
    return node;
  };
  plot.append(
    bounds,
    axisText(left - 4, top + 3, fmtNum(yMax), 'end'),
    axisText(left - 4, bottom + 3, fmtNum(yMin), 'end'),
    axisText(left, bottom + 14, fmtNum(t.xMin), 'start'),
    axisText(right, bottom + 14, fmtNum(t.xMax), 'end'),
  );

  const toXY = (x: number, y: number): [number, number] => [
    left + ((x - t.xMin) / (t.xMax - t.xMin)) * width,
    bottom - ((y - yMin) / (yMax - yMin)) * height,
  ];
  const curvePts = t.points.map((p) => toXY(p.x, p.y));
  const area = svgEl('polygon', 'pi-learn-experiment-area');
  area.setAttribute('points', [`${left},${bottom}`, ...curvePts.map(([x, y]) => `${x},${y}`), `${right},${bottom}`].join(' '));
  const line = svgEl('polyline', 'pi-learn-experiment-line');
  line.setAttribute('points', curvePts.map(([x, y]) => `${x},${y}`).join(' '));
  const cursor = svgEl('line', 'pi-learn-experiment-marker');
  cursor.setAttribute('y1', String(top));
  cursor.setAttribute('y2', String(bottom));
  const dot = svgEl('circle', 'pi-learn-experiment-dot');
  dot.setAttribute('r', '4');
  plot.append(area, line, cursor, dot);
  card.appendChild(plot);

  let lastSummary = '';
  const update = () => {
    const x = Number(slider.value);
    const y = interpolateTradeoff(t.points, x);
    label.textContent = `${t.xLabel}: ${fmtNum(x)}`;
    output.textContent = `${t.yLabel}: ${fmtNum(y)}`;
    lastSummary = `In "${t.title}" at ${t.xLabel}=${fmtNum(x)}, ${t.yLabel}=${fmtNum(y)}. I notice `;
    const [cx, cy] = toXY(x, y);
    cursor.setAttribute('x1', String(cx));
    cursor.setAttribute('x2', String(cx));
    dot.setAttribute('cx', String(cx));
    dot.setAttribute('cy', String(cy));
  };
  slider.value = String(t.xInitial);
  slider.addEventListener('input', update);
  if (readOnly) slider.disabled = true;
  addFooterActions(card, readOnly, () => { slider.value = String(t.xInitial); update(); }, () => lastSummary, onObserve);
  update();
}

function renderTrace(el: HTMLElement, t: TraceActivity, readOnly: boolean, onObserve?: (summary: string) => void) {
  const card = el.createEl('fieldset', { cls: 'pi-learn-experiment' });
  card.createEl('legend', { text: t.title });
  card.createEl('p', { text: t.prompt });
  let idx = 0;

  const rail = card.createDiv({ cls: 'pi-learn-trace-rail' });
  const stepBtns = t.steps.map((s, i) => {
    const b = rail.createEl('button', { cls: 'pi-learn-trace-step', text: s.label, attr: { type: 'button' } });
    b.onclick = () => { idx = i; paint(); };
    if (readOnly) b.disabled = true;
    return b;
  });
  const stage = card.createDiv({ cls: 'pi-learn-trace-stage', attr: { 'aria-live': 'polite' } });
  const stateEl = stage.createDiv({ cls: 'pi-learn-trace-state' });
  const detailEl = stage.createDiv({ cls: 'pi-learn-trace-detail' });

  const nav = card.createDiv({ cls: 'pi-learn-trace-nav' });
  const prev = nav.createEl('button', { text: 'Prev', attr: { type: 'button' } });
  const count = nav.createSpan({ cls: 'pi-learn-trace-count' });
  const next = nav.createEl('button', { text: 'Next', attr: { type: 'button' } });
  prev.onclick = () => { if (idx > 0) { idx--; paint(); } };
  next.onclick = () => { if (idx + 1 < t.steps.length) { idx++; paint(); } };

  const paint = () => {
    const step = t.steps[idx];
    stateEl.setText(step.state);
    detailEl.setText(step.detail ?? '');
    detailEl.toggle(Boolean(step.detail));
    count.setText(`Step ${idx + 1} / ${t.steps.length}`);
    stepBtns.forEach((b, i) => b.toggleClass('is-active', i === idx));
    prev.disabled = readOnly || idx === 0;
    next.disabled = readOnly || idx === t.steps.length - 1;
  };
  addFooterActions(
    card,
    readOnly,
    () => { idx = 0; paint(); },
    () => `In "${t.title}" at step ${idx + 1} (${t.steps[idx].label}: ${t.steps[idx].state}), I noticed `,
    onObserve,
  );
  paint();
}

function renderClassify(el: HTMLElement, c: ClassifyActivity, readOnly: boolean, onObserve?: (summary: string) => void) {
  const card = el.createEl('fieldset', { cls: 'pi-learn-experiment' });
  card.createEl('legend', { text: c.title });
  card.createEl('p', { text: c.prompt });
  const picks = new Array<number | null>(c.items.length).fill(null);
  let checked = false;

  const list = card.createDiv({ cls: 'pi-learn-classify-list' });
  const rows = c.items.map((item, idx) => {
    const row = list.createDiv({ cls: 'pi-learn-classify-row' });
    row.createDiv({ cls: 'pi-learn-classify-text', text: item.text });
    const btns = row.createDiv({ cls: 'pi-learn-classify-buckets' });
    const bucketBtns = c.buckets.map((bucket, bi) => {
      const b = btns.createEl('button', { cls: 'pi-learn-conf-pill', text: bucket, attr: { type: 'button', 'aria-pressed': 'false' } });
      b.onclick = () => {
        if (readOnly) return;
        picks[idx] = bi;
        checked = false;
        paint();
      };
      if (readOnly) b.disabled = true;
      return b;
    });
    return { row, bucketBtns };
  });

  const output = card.createEl('output', { attr: { 'aria-live': 'polite' } });
  const hasKey = c.items.some((item) => item.bucket !== undefined);
  let checkBtn: HTMLButtonElement | null = null;
  if (hasKey && !readOnly) {
    checkBtn = card.createEl('button', { text: 'Check grouping', attr: { type: 'button' } });
    checkBtn.onclick = () => { checked = true; paint(); };
  }

  const paint = () => {
    let correct = 0;
    let graded = 0;
    rows.forEach(({ row, bucketBtns }, idx) => {
      const pick = picks[idx];
      const expected = c.items[idx].bucket;
      row.removeClass('is-correct', 'is-wrong');
      if (checked && expected !== undefined && pick !== null) {
        graded++;
        if (pick === expected) { correct++; row.addClass('is-correct'); }
        else row.addClass('is-wrong');
      }
      bucketBtns.forEach((b, bi) => {
        b.toggleClass('is-selected', pick === bi);
        b.setAttribute('aria-pressed', String(pick === bi));
      });
    });
    const placed = picks.filter((p) => p !== null).length;
    output.textContent = checked && graded
      ? `${correct}/${graded} matched the reference grouping.`
      : `${placed}/${c.items.length} items placed.`;
    if (checkBtn) checkBtn.disabled = placed === 0;
  };

  addFooterActions(
    card,
    readOnly,
    () => { picks.fill(null); checked = false; paint(); },
    () => {
      const pairs = c.items.map((item, i) => `${item.text} → ${picks[i] !== null ? c.buckets[picks[i]!] : 'unplaced'}`);
      return `In "${c.title}", I grouped: ${pairs.join('; ')}. My reasoning: `;
    },
    onObserve,
  );
  paint();
}
