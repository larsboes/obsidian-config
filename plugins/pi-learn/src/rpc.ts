import type { ChildProcessWithoutNullStreams } from 'child_process';
import type { Launch } from './launch';

/** One record Pi writes on stdout that is not a command response. */
export type PiEvent = { type: string; [key: string]: any };

type Pending = { resolve: (data: any) => void; reject: (err: Error) => void };

/** One model as `get_available_models` lists it (`docs/rpc-commands.md`, Model object). */
export interface PiModel {
  id: string;
  name?: string;
  provider: string;
  reasoning?: boolean;
  contextWindow?: number;
}

/** Metadata from the learning extension; Pi remains the transcript store. */
export interface LearnSession {
  path: string;
  name?: string;
  modified: string;
  messageCount: number;
  kind: 'teach' | 'practice' | 'curate' | 'ingest' | 'synthesize';
  target: string;
}

/** The Pi RPC client interface. `PiRpc` implements it with a local `pi --mode rpc` process. */
export interface PiClient {
  readonly running: boolean;
  start(): void;
  command(cmd: Record<string, unknown>): Promise<any>;
  respond(id: string, answer: { value?: string; confirmed?: boolean; cancelled?: true }): void;
  stop(): void;
}

/** `provider/id`, the form the settings store and `splitModel` reads. */
/** Pi extensions may colour a status for the terminal. The view shows plain text. */
export const stripAnsi = (text: string) => text.replace(/\u001b\[[0-9;]*m/g, '');
export const modelKey = (m: Pick<PiModel, 'provider' | 'id'>) => `${m.provider}/${m.id}`;

/** Query models and current default from any PiClient, stopping it afterwards. */
export async function listModelsFromClient(pi: PiClient): Promise<{ models: PiModel[]; current: string | null }> {
  pi.start();
  try {
    const [list, state] = await Promise.all([
      pi.command({ type: 'get_available_models' }),
      pi.command({ type: 'get_state' }),
    ]);
    return { models: list?.models ?? [], current: state?.model ? modelKey(state.model) : null };
  } finally {
    pi.stop();
  }
}

/** Start a short-lived local pi to list its models and its default, for the settings tab. */
export async function listModels(launch: Launch): Promise<{ models: PiModel[]; current: string | null }> {
  const pi = new PiRpc(launch, () => undefined, () => undefined);
  return listModelsFromClient(pi);
}

/**
 * Shared JSONL request/response multiplexer for Pi RPC transports.
 */
abstract class BasePiRpc implements PiClient {
  protected buffer = '';
  protected seq = 0;
  protected pending = new Map<string, Pending>();

  constructor(
    protected readonly onEvent: (event: PiEvent) => void,
    protected readonly onExit: (code: number | null, stderr: string) => void,
  ) {}

  abstract get running(): boolean;
  abstract start(): void;
  abstract stop(): void;
  protected abstract write(record: Record<string, unknown>): void;

  /** Send one command and resolve with its response `data`, or reject with its `error`. */
  command(cmd: Record<string, unknown>): Promise<any> {
    if (!this.running) return Promise.reject(new Error('pi is not running'));
    const id = `c${++this.seq}`;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.write({ ...cmd, id });
    });
  }

  /** Answer an `extension_ui_request` dialog. */
  respond(id: string, answer: { value?: string; confirmed?: boolean; cancelled?: true }): void {
    this.write({ type: 'extension_ui_response', id, ...answer });
  }

  protected handleRecord(record: PiEvent): void {
    const waiter = record.type === 'response' && record.id ? this.pending.get(record.id) : undefined;
    if (waiter) {
      this.pending.delete(record.id);
      if (record.success === false) waiter.reject(new Error(record.error ?? `${record.command} failed`));
      else waiter.resolve(record.data);
    } else {
      this.onEvent(record);
    }
  }

  protected readChunk(chunk: string): void {
    this.buffer += chunk;
    let nl: number;
    while ((nl = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, nl).replace(/\r$/, '');
      this.buffer = this.buffer.slice(nl + 1);
      if (!line.trim()) continue;
      let record: PiEvent;
      try {
        record = JSON.parse(line);
      } catch {
        continue;
      }
      this.handleRecord(record);
    }
  }

  protected failPending(message = 'pi exited'): void {
    for (const p of this.pending.values()) p.reject(new Error(message));
    this.pending.clear();
  }
}

/**
 * Pi in RPC mode as a local desktop child process: JSONL commands on stdin, responses and events on stdout.
 * Records split on LF only, as `docs/rpc.md` (Framing) requires: JSON strings may hold U+2028.
 * `child_process` is loaded lazily inside `start()` so this module can be imported safely on mobile.
 */
export class PiRpc extends BasePiRpc {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private stderr = '';

  constructor(
    private readonly launch: Launch,
    onEvent: (event: PiEvent) => void,
    onExit: (code: number | null, stderr: string) => void,
  ) {
    super(onEvent, onExit);
  }

  get running(): boolean {
    return this.proc !== null;
  }

  start(): void {
    let spawnFn: typeof import('child_process').spawn;
    try {
      // Dynamic require keeps mobile WebViews (where child_process doesn't exist) from crashing at load.
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      spawnFn = (globalThis as any).require?.('child_process')?.spawn ?? require('child_process').spawn;
    } catch {
      this.onExit(null, 'Pi sittings need Obsidian on the desktop. On this device, use Quick review.');
      return;
    }
    const proc = spawnFn(this.launch.command, this.launch.args, {
      cwd: this.launch.cwd,
      env: this.launch.env,
      shell: this.launch.shell,
      windowsHide: true,
    });
    this.proc = proc;
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => this.readChunk(chunk));
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk: string) => {
      this.stderr = (this.stderr + chunk).slice(-4000);
    });
    proc.on('error', (err) => this.exit(null, `${err.message}\n${this.stderr}`));
    proc.on('close', (code) => this.exit(code, this.stderr));
  }

  stop(): void {
    this.proc?.kill();
  }

  protected write(record: Record<string, unknown>): void {
    this.proc?.stdin.write(JSON.stringify(record) + '\n');
  }

  private exit(code: number | null, stderr: string): void {
    if (!this.proc) return;
    this.proc = null;
    this.failPending('pi exited');
    this.onExit(code, stderr);
  }
}
