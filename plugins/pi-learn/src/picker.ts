import { App, FuzzySuggestModal } from 'obsidian';
import { modelKey, type LearnSession, type PiModel } from './rpc';

function relativeTime(iso: string): string {
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 0) return new Date(iso).toLocaleDateString();
  const min = Math.floor(ms / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 14) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

function sessionTitle(target: string): string {
  const base = target.split('/').pop() ?? target;
  return base.replace(/\.md$/i, '').replace(/\s+—\s+Learning Path$/, '');
}

/** Saved learning conversations, read from Pi's native session directory. */
export class SessionPicker extends FuzzySuggestModal<LearnSession> {
  constructor(app: App, private readonly sessions: LearnSession[], private readonly onPick: (session: LearnSession) => void) {
    super(app);
    this.setPlaceholder('Find a saved learning session');
  }

  getItems() { return this.sessions; }
  getItemText(session: LearnSession) {
    return `${session.target} · ${session.kind} · ${new Date(session.modified).toLocaleString()}`;
  }

  renderSuggestion(match: { item: LearnSession }, el: HTMLElement) {
    const s = match.item;
    el.addClass('pi-learn-suggest');
    const top = el.createDiv({ cls: 'pi-learn-suggest-top' });
    top.createSpan({ cls: 'pi-learn-suggest-title', text: sessionTitle(s.target) });
    top.createSpan({ cls: `pi-learn-suggest-kind is-${s.kind}`, text: s.kind });
    const meta = [
      relativeTime(s.modified),
      s.target.includes('/') ? s.target : '',
      s.messageCount ? `${s.messageCount} msgs` : '',
    ].filter(Boolean).join(' · ');
    el.createDiv({ cls: 'pi-learn-suggest-meta', text: meta });
  }

  onChooseItem(session: LearnSession) { this.onPick(session); }
}

/** The empty choice: keep pi's own default model. */
const DEFAULT = { provider: '', id: '', name: 'pi default' } as PiModel;

const fmt = (n?: number) => (!n ? '' : n >= 1e6 ? `${(n / 1e6).toFixed(n % 1e6 ? 1 : 0)}M` : `${Math.round(n / 1e3)}k`);

/**
 * A fuzzy model picker over everything `get_available_models` lists: several hundred entries, too
 * many for a dropdown. `onPick` receives `provider/id`, or '' for pi's default.
 */
export class ModelPicker extends FuzzySuggestModal<PiModel> {
  constructor(
    app: App,
    private readonly models: PiModel[],
    private readonly onPick: (key: string) => void,
    private readonly allowDefault: boolean,
  ) {
    super(app);
    this.setPlaceholder('Type a model or provider, e.g. "deepseek flash"');
  }

  getItems(): PiModel[] {
    return this.allowDefault ? [DEFAULT, ...this.models] : this.models;
  }

  getItemText(m: PiModel): string {
    return m === DEFAULT ? 'pi default' : `${modelKey(m)} ${m.name ?? ''}`;
  }

  renderSuggestion(match: { item: PiModel }, el: HTMLElement) {
    const m = match.item;
    el.addClass('pi-learn-suggest');
    el.createDiv({ cls: 'pi-learn-suggest-name', text: m === DEFAULT ? 'pi default' : modelKey(m) });
    if (m !== DEFAULT) {
      const meta = [m.reasoning ? 'reasoning' : '', fmt(m.contextWindow) && `${fmt(m.contextWindow)} context`]
        .filter(Boolean)
        .join(' · ');
      if (meta) el.createDiv({ cls: 'pi-learn-suggest-meta', text: meta });
    }
  }

  onChooseItem(m: PiModel) {
    this.onPick(m === DEFAULT ? '' : modelKey(m));
  }
}
