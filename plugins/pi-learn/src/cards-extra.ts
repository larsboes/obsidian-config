import type { RenderMarkdown } from './cards';

export interface NarrowCandidate {
  id: string;
  oneLine: string;
  generator?: string;
  cost?: string;
  firstTest?: string;
  preview?: string;
}
export interface NarrowVerdict { id: string; kept: boolean; why: string | null }
export interface NarrowResult { topic: string; verdicts: NarrowVerdict[]; cancelled: boolean }

export interface RecallPrompt { id: string; prompt: string; reference: string; hint?: string }
export interface RecallAnswer {
  id: string; response: string | null; rating: 'missed' | 'partial' | 'solid' | null;
  confidence: number | null; skipped: boolean;
}

export interface SpotItem { id: string; prompt: string; lines: string[]; flawIndex: number; explanation: string }
export interface SpotAnswer { id: string; selectedIndex: number | null; correct: boolean; reasoning: string | null; confidence: number | null }

export interface OrderItem { id: string; prompt: string; steps: string[]; explanation?: string }
export interface OrderAnswer { id: string; submittedOrder: string[]; correct: boolean; reasoning: string | null }

const text = (s: string) => (s.trim() ? s.trim() : null);

function disableAll(root: HTMLElement) {
  root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLButtonElement | HTMLSelectElement>(
    'input, textarea, button, select',
  ).forEach((el) => { el.disabled = true; });
}

function cardShell(parent: HTMLElement, kind: string, topic: string, total: number) {
  const card = parent.createDiv({ cls: `pi-learn-card pi-learn-card-${kind}` });
  let fill: HTMLElement | null = null;
  if (total > 1) {
    const bar = card.createDiv({ cls: 'pi-learn-card-progress', attr: { 'aria-hidden': 'true' } });
    fill = bar.createDiv({ cls: 'pi-learn-card-progress-fill' });
  }
  const head = card.createDiv({ cls: 'pi-learn-card-label' });
  head.createSpan({ cls: `pi-learn-card-kind is-${kind}`, text: kind });
  head.createSpan({ cls: 'pi-learn-card-topic', text: topic });
  const counter = head.createSpan({ cls: 'pi-learn-card-count', attr: { 'aria-live': 'polite' } });
  const body = card.createDiv({ cls: 'pi-learn-card-body' });
  const setCount = (i: number) => {
    const step = Math.min(i + 1, total);
    counter.setText(`${step} / ${total}`);
    if (fill) fill.style.width = `${Math.round((step / total) * 100)}%`;
  };
  return { card, body, setCount };
}

function archiveItem(item: HTMLElement, summary: string, tone: 'is-correct' | 'is-wrong' | 'is-neutral' = 'is-neutral') {
  disableAll(item);
  item.querySelectorAll('.pi-learn-actions, .pi-learn-card-hint').forEach((el) => el.remove());
  const details = item.parentElement!.createEl('details', { cls: `pi-learn-card-archive ${tone}` });
  details.createEl('summary', { text: summary });
  details.appendChild(item);
}

function finishCard(card: HTMLElement, line: string) {
  card.addClass('is-done');
  disableAll(card);
  card.createDiv({ cls: 'pi-learn-card-summary', text: line });
}

function typingInField(e: KeyboardEvent): boolean {
  return Boolean((e.target as HTMLElement).closest('textarea, input, select'));
}

/* ───────────────────────────── narrow ───────────────────────────── */

export function narrowCard(
  parent: HTMLElement,
  params: { topic: string; candidates: NarrowCandidate[] },
  md: RenderMarkdown,
  signal?: AbortSignal,
): Promise<NarrowResult> {
  const { topic, candidates } = params;
  const { card, body, setCount } = cardShell(parent, 'narrow', topic, candidates.length);
  const verdicts = new Map<string, NarrowVerdict>();
  let idx = 0;
  let done = false;

  return new Promise((resolve) => {
    const complete = (cancelled: boolean) => {
      if (done) return;
      done = true;
      signal?.removeEventListener('abort', onAbort);
      card.removeEventListener('keydown', onKey);
      const list = [...verdicts.values()];
      const kept = list.filter((v) => v.kept).length;
      const dropped = list.filter((v) => !v.kept).length;
      finishCard(card, `${kept} kept · ${dropped} dropped${cancelled ? ' · stopped early' : ''}`);
      resolve({ topic, verdicts: list, cancelled });
    };
    const onAbort = () => complete(true);
    signal?.addEventListener('abort', onAbort);

    const stage = body.createDiv({ cls: 'pi-learn-item' });
    const titleEl = stage.createDiv({ cls: 'pi-learn-prompt' });
    const metaEl = stage.createDiv({ cls: 'pi-learn-context' });
    const previewEl = stage.createEl('pre', { cls: 'pi-learn-preview' });
    const whyEl = stage.createEl('textarea', {
      cls: 'pi-learn-field',
      attr: { rows: '1', placeholder: 'Reason if dropping (optional)', 'aria-label': 'Drop reason' },
    });
    const actions = stage.createDiv({ cls: 'pi-learn-actions' });
    const stopBtn = actions.createEl('button', { cls: 'pi-learn-btn mod-muted', text: 'Stop', attr: { type: 'button' } });
    const undoBtn = actions.createEl('button', { cls: 'pi-learn-btn mod-muted', text: 'Undo', attr: { type: 'button' } });
    const skipBtn = actions.createEl('button', { cls: 'pi-learn-btn mod-muted', text: 'Skip', attr: { type: 'button' } });
    const dropBtn = actions.createEl('button', { cls: 'pi-learn-btn', text: 'Drop', attr: { type: 'button' } });
    const keepBtn = actions.createEl('button', { cls: 'pi-learn-btn mod-cta', text: 'Keep', attr: { type: 'button' } });
    const doneBtn = actions.createEl('button', { cls: 'pi-learn-btn', text: 'Finish', attr: { type: 'button' } });
    stage.createDiv({ cls: 'pi-learn-card-hint', text: 'k keep · x drop · s skip · u undo · d finish' });

    const paint = () => {
      if (done || !candidates.length) return;
      setCount(idx);
      const c = candidates[idx];
      const existing = verdicts.get(c.id);
      titleEl.empty();
      md(titleEl, `${c.oneLine}${existing ? (existing.kept ? '  ✓ kept' : '  ✗ dropped') : ''}`);
      const meta = [c.generator && `generator: ${c.generator}`, c.cost && `cost: ${c.cost}`, c.firstTest && `test: ${c.firstTest}`].filter(Boolean).join(' · ');
      metaEl.setText(meta);
      metaEl.toggle(Boolean(meta));
      previewEl.setText(c.preview ?? '');
      previewEl.toggle(Boolean(c.preview));
      whyEl.value = existing?.why ?? '';
    };

    const advance = () => {
      if (idx + 1 < candidates.length) { idx++; paint(); }
      else complete(false);
    };

    keepBtn.onclick = () => {
      if (done) return;
      verdicts.set(candidates[idx].id, { id: candidates[idx].id, kept: true, why: null });
      advance();
    };
    dropBtn.onclick = () => {
      if (done) return;
      verdicts.set(candidates[idx].id, { id: candidates[idx].id, kept: false, why: text(whyEl.value) });
      advance();
    };
    skipBtn.onclick = () => { if (!done) advance(); };
    undoBtn.onclick = () => {
      if (done) return;
      verdicts.delete(candidates[idx].id);
      if (idx > 0 && !verdicts.has(candidates[idx].id)) idx--;
      paint();
    };
    doneBtn.onclick = () => complete(false);
    stopBtn.onclick = () => complete(true);

    const onKey = (e: KeyboardEvent) => {
      if (done || typingInField(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'k' || k === ' ') { e.preventDefault(); keepBtn.click(); }
      else if (k === 'x') { e.preventDefault(); dropBtn.click(); }
      else if (k === 's') { e.preventDefault(); skipBtn.click(); }
      else if (k === 'u') { e.preventDefault(); undoBtn.click(); }
      else if (k === 'd') { e.preventDefault(); doneBtn.click(); }
    };
    card.tabIndex = -1;
    card.addEventListener('keydown', onKey);
    if (signal?.aborted || !candidates.length) complete(true);
    else { paint(); card.focus({ preventScroll: true }); }
  });
}

/* ───────────────────────────── recall (Feynman) ───────────────────────────── */

export function recallCard(
  parent: HTMLElement,
  params: { topic: string; prompts: RecallPrompt[] },
  md: RenderMarkdown,
  signal?: AbortSignal,
): Promise<{ topic: string; answers: RecallAnswer[]; cancelled: boolean }> {
  const { topic, prompts } = params;
  const answers: RecallAnswer[] = [];
  const { card, body, setCount } = cardShell(parent, 'recall', topic, prompts.length);
  let done = false;

  return new Promise((resolve) => {
    const complete = (cancelled: boolean) => {
      if (done) return;
      done = true;
      signal?.removeEventListener('abort', onAbort);
      const solid = answers.filter((a) => a.rating === 'solid').length;
      finishCard(card, `${answers.length}/${prompts.length} recalled · ${solid} solid${cancelled ? ' · stopped early' : ''}`);
      resolve({ topic, answers, cancelled });
    };
    const onAbort = () => complete(true);
    signal?.addEventListener('abort', onAbort);

    const show = (i: number) => {
      if (done) return;
      if (i >= prompts.length) return complete(false);
      setCount(i);
      const p = prompts[i];
      const item = body.createDiv({ cls: 'pi-learn-item' });
      md(item.createDiv({ cls: 'pi-learn-prompt' }), p.prompt);
      if (p.hint) {
        const hint = item.createEl('details', { cls: 'pi-learn-activity' });
        hint.createEl('summary', { text: 'Show hint' });
        hint.createDiv({ cls: 'pi-learn-context', text: p.hint });
      }
      const response = item.createEl('textarea', {
        cls: 'pi-learn-field',
        attr: { rows: '3', placeholder: 'Explain from memory before revealing…', 'aria-label': 'Your explanation' },
      });
      const actions = item.createDiv({ cls: 'pi-learn-actions' });
      actions.createEl('button', { cls: 'pi-learn-btn mod-muted', text: 'Stop', attr: { type: 'button' } }).onclick = () => complete(true);
      actions.createEl('button', { cls: 'pi-learn-btn mod-muted', text: 'Skip', attr: { type: 'button' } }).onclick = () => {
        answers.push({ id: p.id, response: null, rating: null, confidence: null, skipped: true });
        archiveItem(item, `Recall ${i + 1} · Skipped`, 'is-neutral');
        show(i + 1);
      };
      const revealBtn = actions.createEl('button', { cls: 'pi-learn-btn mod-cta', text: 'Reveal reference', attr: { type: 'button' } });
      revealBtn.onclick = () => {
        if (done) return;
        response.disabled = true;
        actions.remove();
        const refBox = item.createDiv({ cls: 'pi-learn-reveal is-correct' });
        refBox.createDiv({ cls: 'pi-learn-verdict', text: 'Reference explanation' });
        md(refBox.createDiv(), p.reference);

        const rateRow = item.createDiv({ cls: 'pi-learn-actions' });
        rateRow.createEl('button', { cls: 'pi-learn-btn mod-muted', text: 'Stop', attr: { type: 'button' } }).onclick = () => complete(true);
        for (const [rating, label, tone] of [
          ['missed', 'Missed', 'is-wrong'],
          ['partial', 'Partial', 'is-neutral'],
          ['solid', 'Solid', 'is-correct'],
        ] as const) {
          rateRow.createEl('button', { cls: `pi-learn-btn${rating === 'solid' ? ' mod-cta' : ''}`, text: label, attr: { type: 'button' } }).onclick = () => {
            if (done) return;
            answers.push({ id: p.id, response: text(response.value), rating, confidence: null, skipped: false });
            archiveItem(item, `Recall ${i + 1} · ${label}`, tone);
            show(i + 1);
          };
        }
      };
      response.focus({ preventScroll: true });
    };

    if (signal?.aborted) complete(true);
    else show(0);
  });
}

/* ───────────────────────────── spot (find the flaw) ───────────────────────────── */

export function spotCard(
  parent: HTMLElement,
  params: { topic: string; items: SpotItem[] },
  md: RenderMarkdown,
  signal?: AbortSignal,
): Promise<{ topic: string; answers: SpotAnswer[]; cancelled: boolean }> {
  const { topic, items } = params;
  const answers: SpotAnswer[] = [];
  const { card, body, setCount } = cardShell(parent, 'spot', topic, items.length);
  let done = false;

  return new Promise((resolve) => {
    const complete = (cancelled: boolean) => {
      if (done) return;
      done = true;
      signal?.removeEventListener('abort', onAbort);
      const right = answers.filter((a) => a.correct).length;
      finishCard(card, `${right}/${items.length} flaws spotted${cancelled ? ' · stopped early' : ''}`);
      resolve({ topic, answers, cancelled });
    };
    const onAbort = () => complete(true);
    signal?.addEventListener('abort', onAbort);

    const show = (i: number) => {
      if (done) return;
      if (i >= items.length) return complete(false);
      setCount(i);
      const q = items[i];
      const item = body.createDiv({ cls: 'pi-learn-item' });
      md(item.createDiv({ cls: 'pi-learn-prompt' }), q.prompt);

      let selected: number | null = null;
      const list = item.createDiv({ cls: 'pi-learn-options pi-learn-spot-lines' });
      const lineBtns = q.lines.map((line, idx) => {
        const b = list.createEl('button', { cls: 'pi-learn-option pi-learn-spot-line', attr: { type: 'button', 'aria-pressed': 'false' } });
        b.createSpan({ cls: 'pi-learn-option-key', text: String(idx + 1) });
        b.createEl('code', { cls: 'pi-learn-option-label', text: line });
        b.onclick = () => {
          selected = idx;
          lineBtns.forEach((btn, j) => {
            btn.toggleClass('is-selected', j === idx);
            btn.setAttribute('aria-pressed', String(j === idx));
          });
          submit.disabled = false;
        };
        return b;
      });
      const reason = item.createEl('textarea', {
        cls: 'pi-learn-field',
        attr: { rows: '2', placeholder: 'Why is this line flawed? (optional)', 'aria-label': 'Flaw explanation' },
      });
      const actions = item.createDiv({ cls: 'pi-learn-actions' });
      actions.createEl('button', { cls: 'pi-learn-btn mod-muted', text: 'Stop', attr: { type: 'button' } }).onclick = () => complete(true);
      const submit = actions.createEl('button', { cls: 'pi-learn-btn mod-cta', text: 'Check line', attr: { type: 'button' } });
      submit.disabled = true;
      submit.onclick = () => {
        if (done || selected === null) return;
        const correct = selected === q.flawIndex;
        lineBtns.forEach((b, j) => {
          b.disabled = true;
          b.toggleClass('is-correct', j === q.flawIndex);
          b.toggleClass('is-wrong', j === selected && !correct);
        });
        reason.disabled = true;
        actions.remove();
        const rev = item.createDiv({ cls: `pi-learn-reveal ${correct ? 'is-correct' : 'is-wrong'}` });
        rev.createDiv({ cls: 'pi-learn-verdict', text: correct ? 'Flaw spotted' : `Flaw is on line ${q.flawIndex + 1}` });
        md(rev.createDiv(), q.explanation);
        answers.push({ id: q.id, selectedIndex: selected, correct, reasoning: text(reason.value), confidence: null });
        const nextRow = item.createDiv({ cls: 'pi-learn-actions' });
        nextRow.createEl('button', { cls: 'pi-learn-btn mod-cta', text: i + 1 < items.length ? 'Next' : 'Done', attr: { type: 'button' } }).onclick = () => {
          archiveItem(item, `Spot ${i + 1} · ${correct ? 'Spotted' : 'Missed'}`, correct ? 'is-correct' : 'is-wrong');
          show(i + 1);
        };
      };
    };

    if (signal?.aborted) complete(true);
    else show(0);
  });
}

/* ───────────────────────────── order (causal chain) ───────────────────────────── */

function initialShuffle(steps: string[]): string[] {
  if (steps.length < 2) return [...steps];
  // Deterministic non-trivial rotation/swap so the learner always has to arrange them.
  const out = [...steps.slice(1), steps[0]];
  if (out.length >= 4) [out[0], out[2]] = [out[2], out[0]];
  return out;
}

export function orderCard(
  parent: HTMLElement,
  params: { topic: string; items: OrderItem[] },
  md: RenderMarkdown,
  signal?: AbortSignal,
): Promise<{ topic: string; answers: OrderAnswer[]; cancelled: boolean }> {
  const { topic, items } = params;
  const answers: OrderAnswer[] = [];
  const { card, body, setCount } = cardShell(parent, 'order', topic, items.length);
  let done = false;

  return new Promise((resolve) => {
    const complete = (cancelled: boolean) => {
      if (done) return;
      done = true;
      signal?.removeEventListener('abort', onAbort);
      const right = answers.filter((a) => a.correct).length;
      finishCard(card, `${right}/${items.length} sequences matched${cancelled ? ' · stopped early' : ''}`);
      resolve({ topic, answers, cancelled });
    };
    const onAbort = () => complete(true);
    signal?.addEventListener('abort', onAbort);

    const show = (i: number) => {
      if (done) return;
      if (i >= items.length) return complete(false);
      setCount(i);
      const q = items[i];
      const item = body.createDiv({ cls: 'pi-learn-item' });
      md(item.createDiv({ cls: 'pi-learn-prompt' }), q.prompt);

      const current = initialShuffle(q.steps);
      const list = item.createDiv({ cls: 'pi-learn-options' });
      let locked = false;

      const paintList = () => {
        list.empty();
        current.forEach((step, idx) => {
          const row = list.createDiv({ cls: 'pi-learn-order-row' });
          row.createSpan({ cls: 'pi-learn-option-key', text: String(idx + 1) });
          row.createSpan({ cls: 'pi-learn-option-label', text: step });
          if (!locked) {
            const up = row.createEl('button', { cls: 'pi-learn-chip', text: '↑', attr: { type: 'button', 'aria-label': 'Move up' } });
            up.disabled = idx === 0;
            up.onclick = () => { [current[idx - 1], current[idx]] = [current[idx], current[idx - 1]]; paintList(); };
            const down = row.createEl('button', { cls: 'pi-learn-chip', text: '↓', attr: { type: 'button', 'aria-label': 'Move down' } });
            down.disabled = idx === current.length - 1;
            down.onclick = () => { [current[idx], current[idx + 1]] = [current[idx + 1], current[idx]]; paintList(); };
          }
        });
      };
      paintList();

      const reason = item.createEl('textarea', {
        cls: 'pi-learn-field',
        attr: { rows: '1', placeholder: 'Why this causal order? (optional)', 'aria-label': 'Order reasoning' },
      });
      const actions = item.createDiv({ cls: 'pi-learn-actions' });
      actions.createEl('button', { cls: 'pi-learn-btn mod-muted', text: 'Stop', attr: { type: 'button' } }).onclick = () => complete(true);
      const check = actions.createEl('button', { cls: 'pi-learn-btn mod-cta', text: 'Check order', attr: { type: 'button' } });
      check.onclick = () => {
        if (done || locked) return;
        locked = true;
        paintList();
        reason.disabled = true;
        actions.remove();
        const correct = current.every((s, idx) => s === q.steps[idx]);
        const rev = item.createDiv({ cls: `pi-learn-reveal ${correct ? 'is-correct' : 'is-wrong'}` });
        rev.createDiv({ cls: 'pi-learn-verdict', text: correct ? 'Exact causal order' : 'Canonical order:' });
        if (!correct) rev.createDiv({ cls: 'pi-learn-context', text: q.steps.map((s, idx) => `${idx + 1}. ${s}`).join(' → ') });
        if (q.explanation) md(rev.createDiv(), q.explanation);
        answers.push({ id: q.id, submittedOrder: [...current], correct, reasoning: text(reason.value) });
        const nextRow = item.createDiv({ cls: 'pi-learn-actions' });
        nextRow.createEl('button', { cls: 'pi-learn-btn mod-cta', text: i + 1 < items.length ? 'Next' : 'Done', attr: { type: 'button' } }).onclick = () => {
          archiveItem(item, `Order ${i + 1} · ${correct ? 'Matched' : 'Differs'}`, correct ? 'is-correct' : 'is-wrong');
          show(i + 1);
        };
      };
    };

    if (signal?.aborted) complete(true);
    else show(0);
  });
}
