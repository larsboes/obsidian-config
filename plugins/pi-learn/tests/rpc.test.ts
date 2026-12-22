import { afterEach, beforeEach, expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import { PiRpc, listModels, stripAnsi, type PiEvent } from '../src/rpc';

test('a coloured extension status shows as plain text', () => {
  expect(stripAnsi('\u001b[38;5;102mme\u001b[39m · 7d \u001b[1m26%\u001b[0m')).toBe('me · 7d 26%');
});

/** Stands in for the `pi --mode rpc` process: the test reads what was sent and writes stdout. */
class FakePi extends EventEmitter {
  sent: any[] = [];
  killed = false;
  stdout = Object.assign(new EventEmitter(), { setEncoding() {} });
  stderr = Object.assign(new EventEmitter(), { setEncoding() {} });
  stdin = { write: (line: string) => {
    expect(line.endsWith('\n')).toBe(true);
    const record = JSON.parse(line);
    this.sent.push(record);
    this.onSend?.(record);
  } };
  onSend?: (record: any) => void;
  say(record: unknown) { this.stdout.emit('data', JSON.stringify(record) + '\n'); }
  kill() { this.killed = true; this.emit('close', null); }
}

const launch = { command: 'pi', args: ['--mode', 'rpc'], cwd: '/vault', env: {} };
const originalRequire = (globalThis as any).require;
let child: FakePi;
let spawned: unknown[][];
let events: PiEvent[];
let exits: Array<[number | null, string]>;

beforeEach(() => {
  child = new FakePi();
  spawned = [];
  events = [];
  exits = [];
  (globalThis as any).require = () => ({ spawn: (...args: unknown[]) => { spawned.push(args); return child; } });
});
afterEach(() => { (globalThis as any).require = originalRequire; });

function started() {
  const pi = new PiRpc(launch, (event) => events.push(event), (code, stderr) => exits.push([code, stderr]));
  pi.start();
  return pi;
}

test('responses reach their own command in any order, and events pass through', async () => {
  const pi = started();
  expect(spawned[0].slice(0, 2)).toEqual(['pi', ['--mode', 'rpc']]);
  expect(spawned[0][2]).toMatchObject({ cwd: '/vault' });
  const first = pi.command({ type: 'get_state' });
  const second = pi.command({ type: 'get_commands' });
  const [a, b] = child.sent;
  expect(a.id).not.toBe(b.id);
  child.say({ type: 'response', id: b.id, success: true, data: 'second' });
  child.say({ type: 'agent_start' });
  child.say({ type: 'response', id: a.id, success: true, data: 'first' });
  expect(await Promise.all([first, second])).toEqual(['first', 'second']);
  expect(events).toEqual([{ type: 'agent_start' }]);
});

test('records split only on LF, across chunks, and a broken line is skipped', () => {
  started();
  child.stdout.emit('data', '{"type":"text","text":"a\u2028b"}\r\nnot json\n\n{"type":');
  child.stdout.emit('data', '"done"}');
  expect(events).toEqual([{ type: 'text', text: 'a\u2028b' }]);
  child.stdout.emit('data', '\n');
  expect(events.at(-1)).toEqual({ type: 'done' });
});

test('a failed command rejects with its error', async () => {
  const pi = started();
  const result = pi.command({ type: 'set_model' });
  child.say({ type: 'response', id: child.sent[0].id, command: 'set_model', success: false, error: 'unknown model' });
  await expect(result).rejects.toThrow('unknown model');
});

test('an exit rejects open commands and reports stderr once', async () => {
  const pi = started();
  const result = pi.command({ type: 'get_state' });
  child.stderr.emit('data', 'boom');
  child.emit('close', 3);
  child.emit('close', 3);
  await expect(result).rejects.toThrow('pi exited');
  expect(exits).toEqual([[3, 'boom']]);
  expect(pi.running).toBe(false);
  await expect(pi.command({ type: 'get_state' })).rejects.toThrow('pi is not running');
});

test('a dialog answer keeps the id of its request', () => {
  started().respond('ask-1', { value: 'yes' });
  expect(child.sent).toEqual([{ type: 'extension_ui_response', id: 'ask-1', value: 'yes' }]);
});

test('listing the models stops the process, also after a failure', async () => {
  const model = { provider: 'local', id: 'small' };
  child.onSend = ({ id, type }) => child.say({ type: 'response', id, success: true,
    data: type === 'get_state' ? { model } : { models: [model] } });
  expect(await listModels(launch)).toEqual({ models: [model], current: 'local/small' });
  expect(child.killed).toBe(true);

  child = new FakePi();
  child.onSend = ({ id }) => child.say({ type: 'response', id, success: false, error: 'no models' });
  await expect(listModels(launch)).rejects.toThrow('no models');
  expect(child.killed).toBe(true);
});
