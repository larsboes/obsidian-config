import { expect, test } from 'bun:test';
import { interpolateTradeoff, parseActivity, queueDepth, renderActivity, type ClassifyActivity, type QueueActivity, type TraceActivity, type TradeoffActivity } from '../src/activity';
import { button, root } from './dom';

const q: QueueActivity = {
  version: 1, kind: 'queue', title: 'Bounded queue', prompt: 'Predict the trend',
  capacity: 20, arrival: 8, service: 6, initial: 0, seconds: 20,
};

const tradeoff: TradeoffActivity = {
  version: 1, kind: 'tradeoff', title: 'Utilization vs latency', prompt: 'Where does latency knee?',
  xLabel: 'Utilization', yLabel: 'Latency (ms)', xMin: 10, xMax: 90, xStep: 10, xInitial: 50,
  points: [{ x: 10, y: 2 }, { x: 50, y: 6 }, { x: 90, y: 46 }],
};

const trace: TraceActivity = {
  version: 1, kind: 'trace', title: 'Handshake', prompt: 'Step through transitions.',
  steps: [
    { label: '1. SYN', state: 'SYN_SENT', detail: 'Client initiates.' },
    { label: '2. SYN-ACK', state: 'ESTABLISHED', detail: 'Server responds.' },
  ],
};

const classify: ClassifyActivity = {
  version: 1, kind: 'classify', title: 'Failure modes', prompt: 'Sort each symptom.',
  buckets: ['Timeout', 'Backpressure'],
  items: [
    { text: 'Queue hits capacity', bucket: 1 },
    { text: 'No response after 5s', bucket: 0 },
  ],
};

test('the queue model clamps, stays balanced and drains existing backlog', () => {
  expect([0, 5, 10, 20].map((t) => queueDepth(q, 6, t))).toEqual([0, 10, 20, 20]);
  expect(queueDepth(q, 8, 20)).toBe(0);
  const loaded = { ...q, initial: 10 };
  expect(queueDepth(loaded, 8, 20)).toBe(10);
  expect([0, 2, 5, 20].map((t) => queueDepth(loaded, 10, t))).toEqual([10, 6, 0, 0]);
});

test('the activity protocol accepts valid queue, tradeoff, trace and classify shapes only', () => {
  expect(parseActivity(JSON.stringify(q))).toEqual(q);
  expect(parseActivity(JSON.stringify(tradeoff))).toEqual(tradeoff);
  expect(parseActivity(JSON.stringify(trace))).toEqual(trace);
  expect(parseActivity(JSON.stringify(classify))).toEqual(classify);
  for (const change of [{ version: 2 }, { capacity: 0 }, { initial: 21 }, { arrival: -1 },
    { service: 0.5 }, { seconds: 121 }, { path: 'demo.html' }, { script: 'inert' }]) {
    expect(parseActivity(JSON.stringify({ ...q, ...change }))).toBeNull();
  }
  expect(parseActivity(JSON.stringify({ ...tradeoff, points: [{ x: 50, y: 1 }, { x: 10, y: 2 }] }))).toBeNull();
  expect(parseActivity(JSON.stringify({ ...trace, steps: [trace.steps[0]] }))).toBeNull();
  expect(parseActivity(JSON.stringify({ ...classify, items: [{ text: 'Bad', bucket: 5 }, { text: 'Ok', bucket: 0 }] }))).toBeNull();
  expect(parseActivity('null')).toBeNull();
  expect(parseActivity('{not valid JSON}')).toBeNull();
});

test('tradeoff interpolation and interactive primitives draft observations cleanly', () => {
  expect(interpolateTradeoff(tradeoff.points, 30)).toBe(4);
  expect(interpolateTradeoff(tradeoff.points, 70)).toBe(26);
  const observations: string[] = [];

  const elTrace = root();
  renderActivity(elTrace, trace, false, (s) => observations.push(s));
  button(elTrace, 'Next').click();
  expect(elTrace.textContent).toContain('ESTABLISHED');
  button(elTrace, 'Draft observation').click();
  expect(observations.at(-1)).toContain('2. SYN-ACK');

  const elClassify = root();
  renderActivity(elClassify, classify, false, (s) => observations.push(s));
  elClassify.querySelectorAll<HTMLButtonElement>('.pi-learn-classify-row')[0].querySelectorAll<HTMLButtonElement>('button')[1].click();
  button(elClassify, 'Check grouping').click();
  expect(elClassify.textContent).toContain('1/1 matched');
});
