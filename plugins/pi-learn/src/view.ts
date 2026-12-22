import { Component, ItemView, MarkdownRenderer, Modal, Notice, Platform, TFile, WorkspaceLeaf, setIcon } from 'obsidian';
import type PiLearnPlugin from './main';
import { askCard, quizCard, reviewCard } from './cards';
import { narrowCard, orderCard, recallCard, spotCard } from './cards-extra';
import { buildCalibrationBrief } from './brief';
import { confirmResetModal, renderGenericDialog, type DialogAnswer, type PendingDialog } from './dialogs';
import { renderInteractivePath } from './graph';
import { buildHeader } from './header';
import { QUESTIONS_PROTOCOL, THINKING_LEVELS, buildLaunch, learnResources, splitModel } from './launch';
import { parsePath, pathGraph, progress, resumePoint, sittingPrompt, type Kind, type SittingBrief } from './path';
import { curationNeighbors, isCuratableNote, isLearningNote, isLearningPath, learningPaths } from './catalog';
import { organizationIssues } from './organization';
import { ModelPicker, SessionPicker } from './picker';
import { PiRpc, modelKey, stripAnsi, type LearnSession, type PiClient, type PiEvent, type PiModel } from './rpc';
import { canFollowNote, renderReply, splitStableBlocks } from './reply';

export const VIEW_TYPE = 'pi-learn';

/** Built-in pi tools whose `path` argument names a file they change. */
const WRITING_TOOLS = new Set(['write', 'edit']);
const CARD_TOOLS = new Set(['quiz', 'ask', 'narrow', 'recall', 'spot', 'order']);

/** One assistant message being streamed: completed blocks stay frozen while only the tail re-renders. */
interface Live {
  el: HTMLElement;
  stableEl: HTMLElement;
  tailEl: HTMLElement;
  renderedStableCount: number;
  text: string;
  component: Component;
  tailComponent: Component;
  timer: number | null;
}

interface PendingWrite {
  rel: string;
  action: 'created' | 'edited';
  oldText?: string;
  newText?: string;
}

interface TouchedNote {
  path: string;
  action: 'created' | 'edited';
  edits: number;
  diffs: Array<{ oldText?: string; newText?: string }>;
}

const compact = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));
const CLOSED_MARKER = '<!-- pi-learn:sitting-closed -->';

export class LearnView extends ItemView {
  private pi: PiClient | null = null;
  private sessionDiscoveryCheckedFor: PiClient | null = null;
  private streaming = false;
  private kind: Kind = 'teach';
  private live: Live | null = null;
  private components: Component[] = [];
  private pendingWrites = new Map<string, PendingWrite>();
  private touchedNotes = new Map<string, TouchedNote>();
  private touchedOpen = false;
  private budgetMinutes: number | null = null;
  private sittingStartedAt: number | null = null;
  private pacingTimer: number | null = null;
  private transcriptVersion = 0;
  private pathFile: TFile | null = null;
  /** The open note when it is not a path note: the concept a sitting starts from. */
  private focusFile: TFile | null = null;
  private curateFile: TFile | null = null;
  private browsingFile: TFile | null = null;
  private plannedFocus: TFile | null = null;
  private planOpen = false;
  private paintSeq = 0;
  private models: PiModel[] = [];
  private sittingActive = false;
  private lastTopic = '';
  private transitioning = false;
  private closing = false;
  private closeConfirmed = false;
  private closeFailed = false;
  private stopping = false;
  private disposed = false;
  private stickToBottom = true;
  private dialogs = new Map<string, PendingDialog>();
  private resetModal: Modal | null = null;
  private activity: HTMLDetailsElement | null = null;
  private replyFailed = false;
  private sessions: LearnSession[] = [];
  private sessionFile: string | null = null;
  private mainSession: LearnSession | null = null;
  private sessionUnavailable = false;
  private sessionPicker: SessionPicker | null = null;

  /** Not `titleEl`: ItemView owns that name, and a field declaration resets it. */
  private pathTitleEl!: HTMLElement;
  private badgeEl!: HTMLElement;
  private dotsEl!: HTMLElement;
  private planEl!: HTMLElement;
  private scopeEl!: HTMLElement;
  private planBtn!: HTMLButtonElement;
  private touchedBtn!: HTMLButtonElement;
  private touchedEl!: HTMLElement;
  private timerEl!: HTMLElement;
  private statusEl!: HTMLElement;
  private tangentBarEl!: HTMLElement;
  private jumpBtn!: HTMLButtonElement;
  private streamEl!: HTMLElement;
  private composerEl!: HTMLElement;
  private steerBadgeEl!: HTMLElement;
  private input!: HTMLTextAreaElement;
  private modelBtn!: HTMLButtonElement;
  private thinkSel!: HTMLSelectElement;
  private meterEl!: HTMLElement;
  private sendBtn!: HTMLButtonElement;
  private idleBar!: HTMLElement;
  private continueBtn!: HTMLButtonElement;
  private newBtn!: HTMLButtonElement;
  private historyBtn!: HTMLButtonElement;
  private teachBtn!: HTMLButtonElement;
  private practiceBtn!: HTMLButtonElement;
  private curateBtn!: HTMLButtonElement;
  private moreSel!: HTMLSelectElement;
  private finishBtn!: HTMLButtonElement;
  private planner!: HTMLDetailsElement;
  private targetSel!: HTMLSelectElement;
  private outcomeInput!: HTMLInputElement;
  private minutesInput!: HTMLInputElement;
  private startBtn!: HTMLButtonElement;

  constructor(leaf: WorkspaceLeaf, private readonly plugin: PiLearnPlugin) {
    super(leaf);
  }

  getViewType() {
    return VIEW_TYPE;
  }
  getDisplayText() {
    return 'Pi Learn';
  }
  getIcon() {
    return 'graduation-cap';
  }

  async onOpen() {
    this.disposed = false;
    this.sittingActive = false;
    this.closing = false;
    this.streaming = false;
    const root = this.contentEl;
    root.empty();
    root.addClass('pi-learn');

    const header = buildHeader(root, {
      onTogglePlan: () => void this.togglePlan(),
      onToggleTouched: () => this.toggleTouched(),
      onMode: (kind) => void this.startOrContinue(kind),
      onQuickReview: () => this.plugin.openQuickReview?.(),
      onFinish: () => void this.finishSitting(),
      onContinue: () => void this.startOrContinue(this.kind),
      onNew: () => void this.sitting(this.kind, true),
      onHistory: () => void this.showHistory(),
      onTargetChange: () => void this.trackPath(this.app.workspace.getActiveFile()),
      onStartPlanned: () => void this.sitting(this.kind),
      onPlannerToggle: (open) => {
        if (open) {
          if (this.planOpen) void this.togglePlan(false);
          if (this.touchedOpen) this.toggleTouched(false);
        }
      },
    });
    Object.assign(this, header);
    this.refreshTargets();

    // Stream wrapper holds the tangent banner, transcript, floating jump-to-latest pill, and live status bar.
    const streamWrap = root.createDiv({ cls: 'pi-learn-stream-wrap' });
    this.tangentBarEl = streamWrap.createDiv({ cls: 'pi-learn-tangent-bar' });
    this.tangentBarEl.hide();
    this.streamEl = streamWrap.createDiv({ cls: 'pi-learn-stream' });
    this.streamEl.addEventListener('scroll', () => {
      this.stickToBottom = this.streamEl.scrollHeight - this.streamEl.clientHeight - this.streamEl.scrollTop < 48;
      this.paintJump();
    });
    this.jumpBtn = streamWrap.createEl('button', {
      cls: 'pi-learn-jump',
      attr: { type: 'button', 'aria-label': 'Jump to latest message' },
    });
    setIcon(this.jumpBtn.createSpan({ cls: 'pi-learn-chip-icon' }), 'arrow-down');
    this.jumpBtn.createSpan({ text: 'Latest' });
    this.jumpBtn.hide();
    this.jumpBtn.onclick = () => {
      this.stickToBottom = true;
      this.scrollDown();
      this.paintJump();
    };
    this.statusEl = streamWrap.createDiv({ cls: 'pi-learn-status', attr: { role: 'status' } });
    this.statusEl.hide();
    this.emptyState();

    // Composer and footer.
    const dock = root.createDiv({ cls: 'pi-learn-dock' });
    this.composerEl = dock.createDiv({ cls: 'pi-learn-composer' });
    this.input = this.composerEl.createEl('textarea', {
      cls: 'pi-learn-input',
      attr: { rows: '1', placeholder: 'Name a topic…', 'aria-label': 'Topic or message' },
    });
    this.input.addEventListener('input', () => { this.grow(); this.paintControls(); });
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        void this.send();
      }
    });
    this.steerBadgeEl = this.composerEl.createSpan({ cls: 'pi-learn-steer-badge', text: 'Steer' });
    this.steerBadgeEl.hide();
    this.sendBtn = this.composerEl.createEl('button', { cls: 'pi-learn-send', attr: { type: 'button' } });
    this.sendBtn.onclick = () => (this.streaming && !this.input.value.trim() ? void this.abort() : void this.send());

    const foot = dock.createDiv({ cls: 'pi-learn-foot' });
    this.modelBtn = foot.createEl('button', { cls: 'pi-learn-chip pi-learn-model', text: 'model', attr: { type: 'button', 'aria-label': 'Choose the model' } });
    this.modelBtn.onclick = () => this.chooseModel();
    const thinkWrap = foot.createDiv({ cls: 'pi-learn-think-chip' });
    setIcon(thinkWrap.createSpan({ cls: 'pi-learn-chip-icon' }), 'sparkles');
    this.thinkSel = thinkWrap.createEl('select', { cls: 'pi-learn-select dropdown', attr: { 'aria-label': 'Thinking' } });
    this.thinkSel.createEl('option', { text: 'off', value: '' });
    this.thinkSel.onchange = () => void this.pickThinking(this.thinkSel.value);
    this.meterEl = foot.createDiv({ cls: 'pi-learn-meter' });

    this.registerEvent(this.app.workspace.on('file-open', (f) => void this.trackPath(f)));
    this.registerEvent(
      this.app.vault.on('modify', (f) => {
        if (f instanceof TFile && f.path === this.pathFile?.path) void this.paintPath();
      }),
    );
    this.registerEvent(this.app.metadataCache.on('changed', () => {
      this.refreshTargets();
      if (!this.sittingActive) void this.trackPath(this.app.workspace.getActiveFile());
    }));
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
      if (this.targetSel.value === oldPath) {
        this.refreshTargets();
        this.targetSel.value = file.path;
      }
    }));
    await this.trackPath(this.app.workspace.getActiveFile());
    await this.paintPath();
    this.paintBadge();
    this.paintControls();
    void this.connect();
  }

  async onClose() {
    this.disposed = true;
    this.resetModal?.close();
    this.sessionPicker?.close();
    await this.cancelDialogs();
    this.pi?.stop();
    this.pi = null;
    this.clearTranscript();
    if (this.sittingActive) this.notice('Sitting stopped without finishing. Notes already written remain; resume from the learning path.');
  }

  private clearTranscript() {
    this.transcriptVersion++;
    this.pendingWrites.clear();
    this.touchedNotes.clear();
    this.touchedOpen = false;
    this.paintTouched();
    this.stopPacing();
    if (this.live?.timer !== null && this.live?.timer !== undefined) window.clearTimeout(this.live.timer);
    this.live = null;
    this.activity = null;
    this.replyFailed = false;
    for (const c of this.components) c.unload();
    this.components = [];
    this.streamEl.empty();
    this.stickToBottom = true;
    this.paintJump();
  }

  /** Prefill the composer without sending (used by activities and editor selection). */
  prefillComposer(text: string) {
    if (this.disposed || this.sessionUnavailable) return;
    const existing = this.input.value.trim();
    this.input.value = existing ? `${existing}\n\n${text}` : text;
    this.grow();
    this.input.focus();
  }

  /** Command-palette entry points. */
  async startMode(kind: Kind) { await this.startOrContinue(kind); }
  async openHistory() { await this.showHistory(); }
  async requestFinish() { await this.finishSitting(); }

  /* ───────────── learning path context ───────────── */

  private refreshTargets() {
    const selected = this.targetSel.value;
    this.targetSel.empty();
    this.targetSel.createEl('option', { text: 'Follow the open note or path', attr: { value: '' } });
    this.targetSel.createEl('option', { text: 'New topic', attr: { value: '__new__' } });
    for (const file of learningPaths(this.app)) this.targetSel.createEl('option', { text: file.basename, attr: { value: file.path } });
    if (this.plannedFocus) this.targetSel.createEl('option', { text: this.plannedFocus.basename, attr: { value: this.plannedFocus.path } });
    this.targetSel.value = selected || '';
  }

  /** Stage a target without starting a model-backed sitting. */
  async prepare(file: TFile | null, kind: Kind) {
    if (this.sittingActive) {
      this.notice('Finish the current sitting before planning another.');
      return;
    }
    this.plannedFocus = file && (kind === 'curate' ? isCuratableNote(this.app, file) : isLearningNote(this.app, file)) ? file : null;
    this.refreshTargets();
    this.targetSel.value = file ? file.path : '__new__';
    this.lastTopic = '';
    this.kind = kind;
    this.input.value = '';
    await this.trackPath(file);
    if (this.planOpen) await this.togglePlan(false);
    this.planner.open = true;
    this.paintControls();
    (file ? this.outcomeInput : this.input).focus();
  }

  private async trackPath(file: TFile | null) {
    this.browsingFile = file;
    if (this.sittingActive || this.transitioning) { this.paintScope(); return; }
    if (this.targetSel.value === '__new__') file = null;
    else if (this.targetSel.value) {
      const target = this.app.vault.getAbstractFileByPath(this.targetSel.value);
      file = target instanceof TFile ? target : null;
    }
    this.pathFile = null;
    this.focusFile = null;
    this.curateFile = file && isCuratableNote(this.app, file) ? file : null;
    if (file?.extension === 'md' && isLearningPath(this.app, file)) this.pathFile = file;
    else if (file?.extension === 'md' && isLearningNote(this.app, file)) {
      const links = this.app.metadataCache.resolvedLinks;
      this.focusFile = file;
      this.pathFile = learningPaths(this.app).find((p) => links[p.path]?.[file!.path] || links[file!.path]?.[p.path]) ?? null;
    }
    await this.paintPath();
  }

  private paintScope() {
    if (!this.scopeEl) return;
    const curation = this.kind === 'curate';
    this.scopeEl.toggle(curation);
    if (!curation) return;
    const anchor = this.curateFile;
    this.scopeEl.setText(anchor
      ? `${this.sittingActive ? 'Fixed curation target' : 'Curation target'}: ${anchor.path}${this.sittingActive && this.browsingFile && this.browsingFile.path !== anchor.path ? ` · Viewing ${this.browsingFile.basename} does not change this target. Finish this sitting before curating another note.` : ''}`
      : 'Select an existing note to curate; a typed topic must resolve to one anchor.');
  }

  private createTitleButton(label: string, file: TFile | null) {
    if (!file) {
      this.pathTitleEl.createDiv({ cls: 'pi-learn-title-name is-none', text: label });
      return;
    }
    const btn = this.pathTitleEl.createEl('button', {
      cls: 'pi-learn-title-name',
      text: label,
      attr: { type: 'button', title: `Open ${file.path}` },
    });
    btn.onclick = () => void this.openInMain(file);
  }

  private async paintPath() {
    this.paintScope();
    const seq = ++this.paintSeq;
    this.pathTitleEl.empty();
    this.dotsEl.empty();
    this.planBtn.toggle(this.kind !== 'curate' && this.pathFile !== null);
    this.planEl.toggle(this.kind !== 'curate' && this.planOpen);
    if (this.kind === 'curate') {
      this.createTitleButton(this.curateFile?.basename ?? 'Choose a note to curate', this.curateFile);
      this.pathTitleEl.createDiv({ cls: 'pi-learn-title-sub', text: 'Slim, connect and organize · one note and its direct links' });
      return;
    }
    const focus = this.focusFile;
    if (!this.pathFile) {
      this.createTitleButton(focus?.basename ?? 'No learning path', focus);
      this.pathTitleEl.createDiv({
        cls: 'pi-learn-title-sub',
        text: focus ? 'Not on a learning path · Teach starts from this note' : 'Open a note or a path, or type a topic',
      });
      return;
    }
    const file = this.pathFile;
    this.createTitleButton(file.basename.replace(/\s+—\s+Learning Path$/, ''), file);
    const markdown = await this.app.vault.cachedRead(file);
    if (seq !== this.paintSeq || this.disposed) return;
    const path = parsePath(markdown);
    if (path) {
      const p = progress(path);
      const next = resumePoint(path);
      this.pathTitleEl.createDiv({
        cls: 'pi-learn-title-sub',
        text: `${p.held} of ${path.nodes.length} held${focus ? ` · at ${focus.basename}` : next.node ? ` · ${next.reason === 'current' ? 'resume' : 'next'}: ${next.node.label}` : ` · ${next.reason}`}`,
      });
      for (const n of path.nodes) {
        const dot = this.dotsEl.createEl('button', {
          cls: `pi-learn-dot is-${n.state}`,
          attr: { type: 'button', 'aria-label': `${n.label}: ${n.state}`, title: `${n.label} · ${n.state}` },
        });
        dot.onclick = () => void this.openNodeOrPlan(n.label);
      }
    }
    if (this.planOpen) await this.paintPlan(markdown, seq);
  }

  private async openNodeOrPlan(label: string) {
    const match = this.findNoteByLabel(label);
    if (match) await this.openInMain(match);
    else await this.togglePlan(true);
  }

  private async togglePlan(force?: boolean) {
    this.planOpen = force ?? !this.planOpen;
    if (this.planOpen) {
      this.planner.open = false;
      if (this.touchedOpen) this.toggleTouched(false);
    }
    this.planBtn.toggleClass('is-active', this.planOpen);
    this.planEl.toggle(this.planOpen);
    if (this.planOpen && this.pathFile) {
      const seq = this.paintSeq;
      await this.paintPlan(await this.app.vault.cachedRead(this.pathFile), seq);
    }
  }

  private async paintPlan(markdown: string, seq: number) {
    const graph = pathGraph(markdown);
    if (!graph || seq !== this.paintSeq || this.disposed) return;
    this.planEl.empty();
    const parsed = parsePath(markdown);
    if (parsed && parsed.nodes.length) {
      renderInteractivePath(this.planEl, parsed, {
        findNote: (label) => this.findNoteByLabel(label),
        onOpenNote: (file) => void this.openInMain(file),
        onPlanNode: (file, label, kind) => {
          if (file) void this.prepare(file, kind);
          else {
            this.kind = kind;
            this.input.value = label;
            this.planner.open = true;
            this.paintControls();
            this.outcomeInput.focus();
          }
        },
        isSittingActive: () => this.sittingActive,
      });
      const details = this.planEl.createEl('details', { cls: 'pi-learn-graph-mermaid' });
      details.createEl('summary', { text: 'Mermaid diagram' });
      const target = details.createDiv();
      await MarkdownRenderer.render(this.app, '```mermaid\n' + graph + '```', target, this.pathFile?.path ?? '', this);
      return;
    }
    await MarkdownRenderer.render(this.app, '```mermaid\n' + graph + '```', this.planEl, this.pathFile?.path ?? '', this);
  }

  private findNoteByLabel(label: string): TFile | null {
    const trimmed = label.trim();
    if (!trimmed) return null;
    const direct = this.app.metadataCache.getFirstLinkpathDest?.(trimmed, this.pathFile?.path ?? '');
    if (direct instanceof TFile) return direct;
    const lower = trimmed.toLowerCase();
    return this.app.vault.getMarkdownFiles().find((f) => f.basename.toLowerCase() === lower) ?? null;
  }

  private toggleTouched(force?: boolean) {
    this.touchedOpen = force ?? !this.touchedOpen;
    if (this.touchedOpen) {
      this.planner.open = false;
      if (this.planOpen) void this.togglePlan(false);
    }
    this.touchedBtn.toggleClass('is-active', this.touchedOpen);
    this.touchedEl.toggle(this.touchedOpen && this.touchedNotes.size > 0);
  }

  private paintTouched() {
    if (!this.touchedBtn || !this.touchedEl) return;
    const count = this.touchedNotes.size;
    this.touchedBtn.toggle(count > 0);
    const badge = this.touchedBtn.querySelector('.pi-learn-touched-count');
    if (badge) badge.textContent = String(count);
    this.touchedBtn.setAttr('title', `${count} ${count === 1 ? 'note' : 'notes'} modified in this sitting`);
    this.touchedEl.empty();
    if (!count) {
      this.touchedOpen = false;
      this.touchedBtn.removeClass('is-active');
      this.touchedEl.hide();
      return;
    }
    const header = this.touchedEl.createDiv({ cls: 'pi-learn-touched-head', text: `Notes touched this sitting (${count})` });
    header.setAttr('role', 'heading');
    for (const entry of this.touchedNotes.values()) {
      const row = this.touchedEl.createDiv({ cls: 'pi-learn-touched-item' });
      const top = row.createDiv({ cls: 'pi-learn-touched-row' });
      const name = top.createEl('button', {
        cls: 'pi-learn-touched-link',
        text: entry.path,
        attr: { type: 'button', title: `Open ${entry.path}` },
      });
      name.onclick = () => {
        const f = this.app.vault.getAbstractFileByPath(entry.path);
        if (f instanceof TFile) void this.openInMain(f);
      };
      top.createSpan({
        cls: `pi-learn-touched-tag is-${entry.action}`,
        text: entry.edits > 1 ? `${entry.action} ×${entry.edits}` : entry.action,
      });
      const latest = entry.diffs.at(-1);
      if (latest && (latest.oldText || latest.newText)) {
        const diff = row.createEl('details', { cls: 'pi-learn-diff' });
        diff.createEl('summary', { text: 'Preview change' });
        const box = diff.createDiv({ cls: 'pi-learn-diff-body' });
        if (latest.oldText) box.createEl('pre', { cls: 'pi-learn-diff-del', text: `- ${latest.oldText.slice(0, 400)}` });
        if (latest.newText) box.createEl('pre', { cls: 'pi-learn-diff-add', text: `+ ${latest.newText.slice(0, 400)}` });
      }
    }
    this.touchedEl.toggle(this.touchedOpen);
  }

  private startPacing(minutes: number | undefined) {
    this.stopPacing();
    if (!minutes || minutes < 1) return;
    this.budgetMinutes = minutes;
    this.sittingStartedAt = Date.now();
    this.paintPacing();
    this.pacingTimer = window.setInterval(() => this.paintPacing(), 30_000);
  }

  private stopPacing() {
    if (this.pacingTimer !== null) {
      window.clearInterval(this.pacingTimer);
      this.pacingTimer = null;
    }
    this.budgetMinutes = null;
    this.sittingStartedAt = null;
    this.timerEl?.hide();
    this.finishBtn?.removeClass('is-wrapping-up');
  }

  private paintPacing() {
    if (!this.timerEl || !this.budgetMinutes || !this.sittingStartedAt) return;
    const elapsed = Math.floor((Date.now() - this.sittingStartedAt) / 60_000);
    const remaining = this.budgetMinutes - elapsed;
    const wrapping = remaining <= 3;
    this.timerEl.setText(`${elapsed}/${this.budgetMinutes}m`);
    this.timerEl.setAttr('title', remaining > 0 ? `${remaining} min remaining in budget` : 'Time budget reached — consider finishing the sitting');
    this.timerEl.toggleClass('is-warn', wrapping);
    this.timerEl.show();
    this.finishBtn?.toggleClass('is-wrapping-up', wrapping && this.sittingActive);
  }

  /* ───────────── pi process, models, meter ───────────── */

  private vaultPath(): string {
    const adapter = this.app.vault.adapter as unknown as { getBasePath?: () => string };
    return typeof adapter?.getBasePath === 'function' ? adapter.getBasePath() : '';
  }

  /** Pi runs as a local process, so a sitting needs Obsidian on the desktop. */
  private offline(): boolean {
    return Boolean(Platform?.isMobile);
  }

  private ensurePi(): PiClient {
    if (this.disposed) throw new Error('Pi Learn is closed');
    if (this.pi?.running) return this.pi;
    const onEvent = (e: PiEvent) => { if (this.pi === pi) this.onEvent(e); };
    const onExit = (code: number | null, stderr: string) => {
      if (this.pi !== pi || this.disposed) return;
      this.sessionDiscoveryCheckedFor = null;
      this.cancelDialogs();
      this.closing = false;
      this.setStreaming(false);
      if (code !== 0) this.notice(`pi stopped (exit ${code ?? 'error'}). ${stderr.trim().split('\n').pop() ?? ''}`, true);
    };
    if (this.offline()) throw new Error('Pi sittings need Obsidian on the desktop. On this device, use Quick review.');
    const vault = this.vaultPath();
    const resources = this.plugin.manifest?.dir ? learnResources(vault, this.plugin.manifest.dir) : undefined;
    const launch = buildLaunch(this.plugin.settings, vault, process.platform, process.env, resources);
    const pi: PiClient = new PiRpc(launch, onEvent, onExit);
    this.pi = pi;
    this.sessionDiscoveryCheckedFor = null;
    pi.start();
    return pi;
  }

  /** Start pi, list its models, and show the current one. */
  private async connect() {
    if (this.offline()) {
      this.modelBtn.setText('Offline mode');
      this.modelBtn.setAttr('title', 'Pi sittings need Obsidian on the desktop');
      return;
    }
    const pi = this.ensurePi();
    try {
      const list = await pi.command({ type: 'get_available_models' });
      this.models = (list?.models ?? []).sort((a: PiModel, b: PiModel) => modelKey(a).localeCompare(modelKey(b)));
      this.plugin.cachedModels = this.models;
      await this.paintModel();
    } catch (err) {
      this.notice(`Could not reach pi: ${(err as Error).message}. Check Settings → Pi Learn.`, true);
    }
  }

  private kindPrefix(kind: Kind = this.kind): 'teach' | 'practice' | 'curate' | 'ingest' | 'synthesize' {
    return kind;
  }

  /** Apply the model and thinking level remembered for the current kind, then show what pi uses. */
  private async applyKind() {
    const pi = this.ensurePi();
    const s = this.plugin.settings;
    const key = this.kindPrefix();
    const model = splitModel(s[`${key}Model`] ?? '');
    const level = s[`${key}Thinking`];
    if (model) await pi.command({ type: 'set_model', ...model }).catch((e) => this.notice(e.message, true));
    if (level) await pi.command({ type: 'set_thinking_level', level }).catch(() => undefined);
    await this.paintModel();
  }

  private async paintModel() {
    const pi = this.ensurePi();
    const state = await pi.command({ type: 'get_state' }).catch(() => null);
    if (state?.model) this.plugin.cachedDefaultModel = modelKey(state.model);
    this.modelBtn.setText(state?.model?.id ?? 'Choose model');
    this.modelBtn.setAttr('title', state?.model ? modelKey(state.model) : 'Choose the model');
    const levels: string[] = (await pi.command({ type: 'get_available_thinking_levels' }).catch(() => null))?.levels ?? THINKING_LEVELS;
    this.thinkSel.empty();
    for (const l of levels) this.thinkSel.createEl('option', { text: l, value: l });
    if (state?.thinkingLevel) this.thinkSel.value = state.thinkingLevel;
    await this.paintMeter();
  }

  private async pickModel(key: string) {
    const model = splitModel(key);
    if (!model) return;
    await this.ensurePi().command({ type: 'set_model', ...model }).catch((e) => this.notice(e.message, true));
    const slot = `${this.kindPrefix()}Model` as const;
    this.plugin.settings[slot] = key;
    await this.plugin.save();
    await this.paintModel();
  }

  private chooseModel() {
    new ModelPicker(this.app, this.models, (key) => void this.pickModel(key), false).open();
  }

  private async pickThinking(level: string) {
    await this.ensurePi().command({ type: 'set_thinking_level', level }).catch((e) => this.notice(e.message, true));
    const slot = `${this.kindPrefix()}Thinking` as const;
    this.plugin.settings[slot] = level;
    await this.plugin.save();
  }

  private async paintMeter() {
    const stats = await this.pi?.command({ type: 'get_session_stats' }).catch(() => null);
    this.meterEl.empty();
    this.meterEl.removeClass('is-warn', 'is-danger');
    if (!stats) return;
    const ctx = stats.contextUsage;
    const ratio = ctx?.tokens != null && ctx?.contextWindow ? ctx.tokens / ctx.contextWindow : 0;
    if (ratio >= 0.9) this.meterEl.addClass('is-danger');
    else if (ratio >= 0.75) this.meterEl.addClass('is-warn');
    const used = ctx?.tokens != null && ctx?.contextWindow ? `${compact(ctx.tokens)}/${compact(ctx.contextWindow)}` : null;
    const hasCost = typeof stats.cost === 'number' && stats.cost > 0;
    const costShort = hasCost ? (stats.cost >= 0.01 ? `$${stats.cost.toFixed(2)}` : `$${stats.cost.toFixed(3)}`) : null;
    const costExact = hasCost ? `$${stats.cost.toFixed(4)}` : null;
    this.meterEl.setText([used, costShort].filter(Boolean).join(' · '));
    const tip = [used && `Context: ${used} (${Math.round(ratio * 100)}%)`, costExact && `Est. cost: ${costExact}`].filter(Boolean).join(' · ');
    this.meterEl.setAttr('title', tip || 'Context used · estimated API cost of this sitting');
    this.meterEl.setAttr('aria-label', tip || 'Context used · estimated API cost of this sitting');
  }

  /* ───────────── sittings and messages ───────────── */

  private target(kind: Kind): string {
    return (kind === 'curate' ? this.curateFile?.path : this.pathFile?.path ?? this.focusFile?.path)
      ?? ((!this.sittingActive ? this.input.value.trim() : '') || this.lastTopic);
  }

  private async savedSessions(): Promise<LearnSession[]> {
    const pi = this.ensurePi();
    if (this.sessionDiscoveryCheckedFor !== pi) {
      const commands = await pi.command({ type: 'get_commands' });
      if (!commands?.commands?.some((command: { name: string }) => command.name === 'learn-sessions')) {
        throw new Error('Session discovery is not loaded. Reload Pi Learn to load its extension');
      }
      this.sessionDiscoveryCheckedFor = pi;
    }
    this.sessions = [];
    await pi.command({ type: 'prompt', message: '/learn-sessions' });
    return this.sessions;
  }

  private async startOrContinue(kind: Kind) {
    if (this.transitioning || this.disposed || this.stopping) return;
    if (this.sittingActive && this.kind === kind) { this.input.focus(); return; }
    this.transitioning = true;
    this.paintControls();
    let latest: LearnSession | undefined;
    try {
      const target = this.target(kind);
      latest = (await this.savedSessions()).find((session) => session.kind === kind && session.target === target);
    } catch (err) {
      this.notice(`Could not read saved sessions: ${(err as Error).message}. New session is still available.`, true);
      return;
    } finally {
      this.transitioning = false;
      this.paintControls();
    }
    if (latest) await this.resumeSession(latest, this.sittingActive ? '' : this.input.value);
    else await this.sitting(kind);
  }

  private async showHistory() {
    if (this.transitioning || this.disposed || this.stopping || this.streaming) return;
    this.transitioning = true;
    this.paintControls();
    try {
      const sessions = await this.savedSessions();
      if (!sessions.length) { this.notice('No saved learning sessions yet. Choose New session.'); return; }
      this.sessionPicker = new SessionPicker(this.app, sessions, (session) => void this.resumeSession(session));
      this.sessionPicker.open();
    } catch (err) {
      this.notice(`Could not read saved sessions: ${(err as Error).message}`, true);
    } finally {
      this.transitioning = false;
      this.paintControls();
    }
  }

  private async resumeSession(session: LearnSession, draft = '') {
    if (this.transitioning || this.disposed || this.stopping) return;
    if (this.sittingActive && this.sessionFile === session.path) { this.input.focus(); return; }
    this.transitioning = true;
    this.paintControls();
    try {
      if ((this.streaming || this.dialogs.size) && !(await this.abort())) return;
      const pi = this.ensurePi();
      const result = await pi.command({ type: 'switch_session', sessionPath: session.path });
      if (result?.cancelled || this.disposed) return;
      this.sessionUnavailable = true;
      this.sittingActive = false;
      this.clearTranscript();
      this.sessionFile = session.path;
      this.kind = session.kind;
      this.lastTopic = session.target;
      this.pathFile = null;
      this.focusFile = null;
      this.curateFile = null;
      const file = this.app.vault.getAbstractFileByPath(session.target);
      if (file instanceof TFile) {
        this.curateFile = isCuratableNote(this.app, file) ? file : null;
        if (isLearningPath(this.app, file)) this.pathFile = file;
        else if (isLearningNote(this.app, file)) this.focusFile = file;
      }
      this.input.value = draft;
      await this.paintPath();
      const history = await pi.command({ type: 'get_messages' });
      if (this.disposed || this.pi !== pi) return;
      this.sittingActive = true;
      this.sessionUnavailable = false;
      this.closing = false;
      this.replyFailed = false;
      this.divider(`Continued · ${session.target} · ${session.kind}`);
      for (const message of history?.messages ?? []) this.restoreMessage(message);
      await this.paintModel();
      this.grow();
      this.setStreaming(false);
      this.input.focus();
    } catch (err) {
      if (this.sessionUnavailable && !this.disposed) {
        this.replyFailed = true;
        this.divider(`Could not load ${session.target}. Choose Continue or History to retry, or New session.`);
      }
      this.notice(`Could not continue the session: ${(err as Error).message}`, true);
    } finally {
      this.transitioning = false;
      this.paintControls();
    }
  }

  private restoreMessage(message: any) {
    const content = typeof message.content === 'string' ? message.content : (message.content ?? [])
      .filter((part: any) => part.type === 'text').map((part: any) => part.text).join('\n\n');
    if (message.role === 'user') {
      const shown = content.replace(/<skill\b[^>]*>[\s\S]*?<\/skill>\s*/g, '').trim();
      if (shown) this.bubble(shown);
    } else if (message.role === 'assistant') {
      this.startAssistant();
      this.endAssistant(message, true);
    } else if (message.role === 'toolResult' && CARD_TOOLS.has(message.toolName)) {
      const card = this.streamEl.createDiv({ cls: 'pi-learn-card is-done is-restored' });
      const receipt = card.createEl('details', { cls: 'pi-learn-card-archive is-neutral' });
      receipt.createEl('summary', { text: `Saved ${message.toolName} result · read-only` });
      const component = new Component();
      component.load();
      this.components.push(component);
      void renderReply(this.app, content, receipt.createDiv({ cls: 'pi-learn-restored-body' }), this.pathFile?.path ?? '', component, 'plain');
    }
  }

  private async sitting(kind: Kind, explicitNew = false) {
    if (this.transitioning || this.disposed || this.stopping) return;
    const topic = this.input.value.trim() || (!this.pathFile && !this.focusFile ? this.lastTopic : '');
    const path = kind !== 'curate' && this.pathFile ? `[[${this.pathFile.path.replace(/\.md$/, '')}]]` : null;
    const focusFile = kind === 'curate' || kind === 'ingest' ? this.curateFile : this.focusFile;
    const focus = focusFile ? `[[${focusFile.path.replace(/\.md$/, '')}]]` : null;
    if (!path && !focus && !topic) {
      this.input.focus();
      this.notice('Open a note or a learning path, or type a topic first.');
      return;
    }
    const minutes = this.minutesInput.value.trim();
    if (minutes && (!Number.isInteger(Number(minutes)) || Number(minutes) < 1)) {
      this.notice('Enter a positive whole number of minutes.');
      this.minutesInput.focus();
      return;
    }
    const brief: SittingBrief = { outcome: this.outcomeInput.value, minutes: minutes ? Number(minutes) : undefined };
    this.transitioning = true;
    this.paintControls();
    try {
      if ((kind === 'curate' || kind === 'synthesize') && focusFile) {
        const neighbors = curationNeighbors(this.app, focusFile);
        const scope = new Set([focusFile.path, ...neighbors.map((file) => file.path)]);
        brief.related = neighbors.map((file) => `[[${file.path.replace(/\.md$/, '')}]]`);
        if (kind === 'curate') {
          brief.structure = organizationIssues(this.app).filter((issue) => scope.has(issue.file.path)).map((issue) => `${issue.file.path}: ${issue.message}`);
        }
      }
      if (kind === 'teach' && this.pathFile && !this.focusFile) {
        const graph = parsePath(await this.app.vault.cachedRead(this.pathFile));
        const next = graph && resumePoint(graph);
        if (!next?.node) {
          this.notice(next?.reason === 'complete' ? 'This path is complete. Choose Practice or a new topic.' : 'No ready step. Open the path and check its prerequisites, syntax and current nodes.');
          return;
        }
        brief.next = `${next.node.id}: ${next.node.label}`;
      }
      if (this.sittingActive && !explicitNew && !(await this.confirmReset())) return;
      if (this.disposed) return;
      if (kind === 'teach' || kind === 'practice') {
        const cal = await buildCalibrationBrief(this.app, this.pathFile, focusFile);
        if (cal.length) brief.calibration = cal;
      }
      const pi = this.ensurePi();
      if ((this.streaming || this.dialogs.size) && !(await this.abort())) return;
      const result = await pi.command({ type: 'new_session' });
      if (result?.cancelled) {
        this.notice('pi kept the current sitting.');
        return;
      }
      this.cancelDialogs();
      this.sessionUnavailable = true;
      this.sittingActive = false;
      this.clearTranscript();
      this.sessionFile = null;
      this.kind = kind;
      const target = (kind === 'curate' ? focusFile?.path : this.pathFile?.path ?? focusFile?.path) ?? topic;
      await pi.command({ type: 'set_session_name', name: `Learn · ${kind} · ${target}` });
      await this.applyKind();
      await this.paintPath();
    } catch (err) {
      this.notice(`Could not start the sitting: ${(err as Error).message}`, true);
      return;
    } finally {
      this.transitioning = false;
      this.paintControls();
    }
    if (this.disposed) return;
    this.clearTranscript();
    this.sittingActive = true;
    this.sessionUnavailable = false;
    this.startPacing(brief.minutes);
    this.paintScope();
    this.planner.open = false;
    this.lastTopic = topic;
    this.closing = false;
    this.paintBadge();
    this.paintControls();
    const label = focusFile?.basename ?? this.pathFile?.basename.replace(/\s+—\s+Learning Path$/, '') ?? topic;
    const modeTitle = kind === 'teach' ? 'Teaching' : kind === 'curate' ? 'Curation' : kind === 'ingest' ? 'Ingest' : kind === 'synthesize' ? 'Synthesis' : 'Practice';
    this.divider(`${modeTitle} · ${label}`);
    this.input.value = '';
    this.grow();
    await this.prompt(sittingPrompt(kind, path, focus, topic, brief), null);
  }

  private async send() {
    if (this.transitioning || this.stopping || this.disposed || this.sessionUnavailable) return;
    if (!this.sittingActive) return this.startOrContinue(this.kind);
    const message = this.input.value.trim();
    if (!message) return;
    this.input.value = '';
    this.grow();
    await this.prompt(message, message);
  }

  /** Send a prompt; while a turn runs it becomes a steer. `shown` is what the user bubble says. */
  private async prompt(message: string, shown: string | null) {
    if (this.sessionUnavailable) return false;
    const pi = this.ensurePi();
    if (shown !== null) this.bubble(shown);
    const wasStreaming = this.streaming;
    this.replyFailed = false;
    this.activity = null;
    this.setStreaming(true);
    try {
      const result = await pi.command(
        wasStreaming ? { type: 'prompt', message, streamingBehavior: 'steer' } : { type: 'prompt', message },
      );
      if (result?.disposition === 'handled' && !wasStreaming) {
        this.closing = false;
        this.setStreaming(false);
      }
      return true;
    } catch (err) {
      this.closing = false;
      this.setStreaming(false);
      this.notice(`pi rejected the message: ${(err as Error).message}`, true);
      return false;
    }
  }

  private confirmReset(): Promise<boolean> {
    return confirmResetModal(this.app, (modal) => { this.resetModal = modal; });
  }

  private async finishSitting() {
    if (!this.sittingActive || this.closing || this.transitioning || this.stopping) return;
    this.transitioning = true;
    this.paintControls();
    try {
      if ((this.streaming || this.dialogs.size) && !(await this.abort())) return;
      if (this.disposed) return;
      this.closing = true;
      this.closeConfirmed = false;
      this.closeFailed = false;
      this.paintControls();
      await this.prompt(
        this.kind === 'curate'
          ? `Finish this curation sitting using the curate skill's Close procedure. Stop editing now, verify changes already made, and summarize changed files, preserved sources and unresolved proposals. Do not apply unapproved merges, deletions or restructuring. Do not change learning-path states, invent claims or append a teaching/practice session to the Learning Log. End with ${CLOSED_MARKER} only after the required checks and writes succeed; report failures without the marker.`
          : `Finish this ${this.kind} sitting using the active skill's Close procedure. Treat Finish as a request to stop teaching or posing problems now. Save an honest partial handoff when a gate, contest, problem or retest remains; list each unresolved item rather than requiring another question. Complete the required claim review, note and learning-path updates, and Learning Log entry that apply to this sitting. Do not invent mastery or record a completed session when the closing checks or writes fail. Summarize what was saved and the next step. Only after the closing procedure and required writes succeed, end the final reply with ${CLOSED_MARKER}. Unfinished learning may be recorded as pending and still close the sitting. A failed required write or a claim saved without required review is a closing failure: report it and do not emit that marker. Save already reviewed material and defer unreviewed claims when stopping.`,
        null,
      );
    } catch (err) {
      this.closing = false;
      this.notice(`Could not finish the sitting: ${(err as Error).message}`, true);
    } finally {
      this.transitioning = false;
      this.paintControls();
    }
  }

  private async abort(): Promise<boolean> {
    if (this.stopping) return false;
    let stopped = false;
    this.stopping = true;
    this.closing = false;
    this.closeConfirmed = false;
    this.paintControls();
    await this.cancelDialogs();
    try {
      if (this.pi?.running) {
        await this.pi.command({ type: 'clear_queue' });
        await this.pi.command({ type: 'abort' });
      }
      stopped = true;
    } catch (err) {
      this.notice(`Could not stop pi: ${(err as Error).message}`, true);
    } finally {
      this.stopping = false;
      if (stopped || !this.pi?.running) this.setStreaming(false);
      else this.paintControls();
    }
    return stopped;
  }

  /* ───────────── events ───────────── */

  private onEvent(e: PiEvent) {
    if (this.disposed) return;
    switch (e.type) {
      case 'agent_start':
        this.setStreaming(true);
        break;
      case 'agent_settled':
        if (this.closing) {
          if (this.closeConfirmed && !this.closeFailed && this.dialogs.size === 0) {
            this.sittingActive = false;
            this.stopPacing();
            this.divider('Sitting closed · choose Teach or Practice to start fresh');
          }
          this.closing = false;
        }
        this.setStreaming(false);
        void this.paintMeter();
        break;
      case 'message_start':
        if (e.message?.role === 'assistant') this.startAssistant();
        break;
      case 'message_update': {
        const ev = e.assistantMessageEvent;
        if (ev?.type === 'text_delta' && this.live) {
          this.live.text += ev.delta;
          this.scheduleRender();
        } else if (ev?.type === 'thinking_start') {
          this.setStatus('Thinking');
        } else if (ev?.type === 'text_start') {
          this.setStatus('');
        }
        break;
      }
      case 'message_end':
        if (e.message?.role === 'assistant') this.endAssistant(e.message);
        break;
      case 'tool_execution_start':
        this.toolStarted(e.toolCallId, e.toolName, e.args ?? {});
        break;
      case 'tool_execution_end': {
        const write = this.pendingWrites.get(e.toolCallId);
        this.pendingWrites.delete(e.toolCallId);
        if (e.isError) {
          if (this.closing) this.closeFailed = true;
          this.toolLine('alert-triangle', `${e.toolName} failed`, 'is-error');
        } else if (write) {
          const existing = this.touchedNotes.get(write.rel);
          if (existing) {
            existing.edits++;
            if (write.oldText || write.newText) existing.diffs.push({ oldText: write.oldText, newText: write.newText });
          } else {
            this.touchedNotes.set(write.rel, {
              path: write.rel,
              action: write.action,
              edits: 1,
              diffs: write.oldText || write.newText ? [{ oldText: write.oldText, newText: write.newText }] : [],
            });
          }
          this.paintTouched();
          if (!this.stopping && this.plugin.settings.followEdits) void this.follow(write.rel);
        }
        break;
      }
      case 'extension_ui_request':
        void this.uiRequest(e);
        break;
      case 'auto_retry_start':
        this.setStatus('Retrying');
        break;
    }
  }

  private startAssistant() {
    this.setStatus('');
    const el = this.streamEl.createDiv({ cls: 'pi-learn-msg is-assistant markdown-rendered' });
    const stableEl = el.createDiv({ cls: 'pi-learn-msg-stable' });
    const tailEl = el.createDiv({ cls: 'pi-learn-msg-tail' });
    const component = new Component();
    const tailComponent = new Component();
    component.load();
    tailComponent.load();
    this.components.push(component, tailComponent);
    this.live = { el, stableEl, tailEl, renderedStableCount: 0, text: '', component, tailComponent, timer: null };
  }

  private scheduleRender() {
    const live = this.live;
    if (!live || live.timer !== null) return;
    live.timer = window.setTimeout(() => {
      live.timer = null;
      void this.renderLive(live);
    }, 120);
  }

  private async renderLive(live: Live, mode: 'stream' | 'final' | 'history' = 'stream') {
    const index = this.components.indexOf(live.component);
    if (this.disposed || index < 0) return;

    if (mode === 'stream') {
      const { stable, tail } = splitStableBlocks(live.text);
      const pending: Promise<void>[] = [];
      for (let i = live.renderedStableCount; i < stable.length; i++) {
        const blockEl = live.stableEl.createDiv();
        pending.push(
          renderReply(this.app, stable[i], blockEl, this.pathFile?.path ?? '', live.component, 'stream'),
        );
      }
      live.renderedStableCount = stable.length;

      const tailIdx = this.components.indexOf(live.tailComponent);
      live.tailComponent.unload();
      const nextTail = live.tailComponent = new Component();
      nextTail.load();
      if (tailIdx >= 0) this.components[tailIdx] = nextTail;
      else this.components.push(nextTail);
      live.tailEl.empty();
      if (tail) {
        pending.push(
          renderReply(this.app, tail, live.tailEl.createDiv(), this.pathFile?.path ?? '', nextTail, 'stream'),
        );
      }
      await Promise.all(pending);
      if (!this.disposed && this.components.includes(live.component)) this.scrollDown();
      return;
    }

    // Final or history render: single clean pass that also mounts interactive activities.
    live.component.unload();
    live.tailComponent.unload();
    const component = live.component = new Component();
    component.load();
    this.components[index] = component;
    live.el.empty();
    await renderReply(
      this.app,
      live.text,
      live.el.createDiv(),
      this.pathFile?.path ?? '',
      component,
      mode,
      (summary) => this.prefillComposer(summary),
    );
    if (!this.disposed && this.components.includes(component)) this.scrollDown();
  }

  private endAssistant(message: any, restored = false) {
    const live = this.live;
    this.live = null;
    if (!live) return;
    if (live.timer !== null) window.clearTimeout(live.timer);
    const final = typeof message.content === 'string' ? message.content : (message.content ?? [])
      .filter((c: any) => c.type === 'text')
      .map((c: any) => c.text)
      .join('\n\n');
    if (this.closing) {
      if (message.stopReason === 'error' || message.stopReason === 'aborted') this.closeFailed = true;
      if (message.stopReason === 'stop' && final.includes(CLOSED_MARKER)) this.closeConfirmed = true;
    }
    if (final) live.text = final.replaceAll(CLOSED_MARKER, '').trimEnd();
    if (message.stopReason === 'error') {
      this.replyFailed = true;
      this.showReplyError(message.errorMessage || 'The provider returned no reply.');
    }
    if (!live.text.trim()) {
      live.el.remove();
      return;
    }
    this.activity = null;
    const completed = message.stopReason === 'stop' || (restored && message.stopReason == null);
    const snapshotText = live.text;
    void this.renderLive(live, completed ? (restored ? 'history' : 'final') : 'stream').then(() => {
      if (completed && !restored && !this.disposed && live.el.isConnected && !this.mainSession) {
        this.attachTangentAction(live.el, snapshotText);
      }
    });
  }

  private attachTangentAction(msgEl: HTMLElement, text: string) {
    const bar = msgEl.createDiv({ cls: 'pi-learn-msg-actions' });
    const copyBtn = bar.createEl('button', { cls: 'pi-learn-chip pi-learn-copy-btn', text: 'Copy', attr: { type: 'button', title: 'Copy reply as Markdown' } });
    setIcon(copyBtn.createSpan({ cls: 'pi-learn-chip-icon' }), 'copy');
    copyBtn.onclick = () => {
      void navigator.clipboard?.writeText(text).then(() => {
        copyBtn.setText('Copied');
        window.setTimeout(() => { if (copyBtn.isConnected) copyBtn.setText('Copy'); }, 1500);
      }).catch(() => this.notice('Could not copy to clipboard.', true));
    };
    const btn = bar.createEl('button', { cls: 'pi-learn-chip pi-learn-tangent-btn', text: 'Explore tangent', attr: { type: 'button', title: 'Branch into a side question without cluttering the main sitting' } });
    setIcon(btn.createSpan({ cls: 'pi-learn-chip-icon' }), 'git-branch');
    btn.onclick = () => void this.startTangent(text);
  }

  private async startTangent(excerpt: string) {
    if (this.transitioning || this.disposed || this.stopping || this.streaming) return;
    this.transitioning = true;
    this.paintControls();
    try {
      const pi = this.ensurePi();
      const state = await pi.command({ type: 'get_state' }).catch(() => null);
      const returnPath = this.sessionFile ?? state?.sessionFile ?? null;
      const target = this.target(this.kind) || 'Main sitting';
      if (returnPath) {
        this.mainSession = {
          path: returnPath,
          modified: new Date().toISOString(),
          messageCount: 1,
          kind: this.kind,
          target,
        };
      }
      const result = await pi.command({ type: 'new_session' });
      if (result?.cancelled || this.disposed) {
        this.mainSession = null;
        return;
      }
      this.clearTranscript();
      this.sittingActive = true;
      this.paintTangentBanner();
      const snippet = excerpt.replace(/\s+/g, ' ').trim().slice(0, 220);
      this.divider(`Tangent branch · ${target}`);
      this.prefillComposer(`Side question about: "${snippet}"\n\n`);
    } catch (err) {
      this.mainSession = null;
      this.notice(`Could not open tangent: ${(err as Error).message}`, true);
    } finally {
      this.transitioning = false;
      this.paintControls();
    }
  }

  private paintTangentBanner() {
    if (!this.tangentBarEl) return;
    this.tangentBarEl.empty();
    if (!this.mainSession) {
      this.tangentBarEl.hide();
      return;
    }
    this.tangentBarEl.createSpan({ text: `Tangent off ${this.mainSession.target}` });
    const back = this.tangentBarEl.createEl('button', { cls: 'pi-learn-chip', text: 'Return to main sitting', attr: { type: 'button' } });
    back.onclick = () => {
      const target = this.mainSession;
      this.mainSession = null;
      this.paintTangentBanner();
      if (target) void this.resumeSession(target);
    };
    this.tangentBarEl.show();
  }

  private showReplyError(raw: string) {
    this.activity = null;
    const error = this.streamEl.createDiv({ cls: 'pi-learn-error', attr: { role: 'alert' } });
    error.createDiv({ cls: 'pi-learn-error-title', text: this.closing ? 'Could not finish the sitting' : 'The model could not respond' });
    let reason = raw;
    const jsonStart = raw.indexOf('{');
    if (jsonStart !== -1) {
      try {
        const body = JSON.parse(raw.slice(jsonStart));
        reason = body.error?.message ?? body.message ?? raw;
      } catch { /* Non-JSON provider errors remain readable as plain text. */ }
    }
    error.createEl('p', { text: reason });
    error.createEl('p', { cls: 'pi-learn-error-help', text: 'Choose an available model, then send your message again or retry Finish sitting.' });
    const actions = error.createDiv({ cls: 'pi-learn-error-actions' });
    actions.createEl('button', { text: 'Choose model', attr: { type: 'button' } }).onclick = () => this.chooseModel();
    const details = actions.createEl('details');
    details.createEl('summary', { text: 'Technical details' });
    details.createEl('pre', { text: raw });
    this.scrollDown();
  }

  private toolStarted(id: string | undefined, name: string, args: Record<string, any>) {
    if (CARD_TOOLS.has(name)) return; // their card arrives as a dialog
    if (WRITING_TOOLS.has(name) && typeof args.path === 'string') {
      const rel = this.vaultRelative(args.path);
      this.toolLine(name === 'write' ? 'file-plus' : 'pencil', rel ?? args.path);
      if (id && rel) {
        this.pendingWrites.set(id, {
          rel,
          action: name === 'write' ? 'created' : 'edited',
          oldText: typeof args.oldText === 'string' ? args.oldText : undefined,
          newText: typeof args.newText === 'string' ? args.newText : typeof args.content === 'string' ? args.content : undefined,
        });
      }
      return;
    }
    if (name === 'read' && typeof args.path === 'string') {
      this.toolLine('file-text', this.vaultRelative(args.path) ?? args.path, 'is-quiet');
      return;
    }
    this.toolLine('wrench', name, 'is-quiet');
  }

  private vaultRelative(path: string): string | null {
    const base = this.vaultPath().replace(/\\/g, '/').replace(/\/$/, '');
    const p = path.replace(/\\/g, '/');
    if (p.startsWith(base + '/')) return p.slice(base.length + 1);
    if (!p.startsWith('/') && !/^[A-Za-z]:\//.test(p)) return p.replace(/^\.\//, '');
    return null;
  }

  /** Follow a successful write only after checking the finished note, never a partial write. */
  private async follow(rel: string) {
    if (!rel.endsWith('.md') || rel.split('/').some((part) => !part || part === '..' || part === '.')) return;
    const version = this.transcriptVersion;
    const active = () => !this.disposed && !this.stopping && version === this.transcriptVersion;
    for (let i = 0; i < 20 && active(); i++) {
      const f = this.app.vault.getAbstractFileByPath(rel);
      if (f instanceof TFile) {
        try {
          const text = await this.app.vault.read(f);
          if (active() && canFollowNote(text)) await this.openInMain(f);
        } catch { /* Obsidian may not have synced the file yet; never open it unchecked. */ }
        return;
      }
      await sleep(250);
    }
  }

  private async openInMain(file: TFile) {
    if (this.disposed) return;
    const existing = this.app.workspace.getLeavesOfType('markdown').find((l) => (l.view as any).file?.path === file.path);
    if (existing) {
      this.app.workspace.revealLeaf(existing);
      return;
    }
    const leaf = this.app.workspace.getMostRecentLeaf(this.app.workspace.rootSplit) ?? this.app.workspace.getLeaf('tab');
    await leaf.openFile(file, { active: false });
  }

  /* ───────────── extension dialogs ───────────── */

  private async cancelDialogs() {
    const responses: Promise<void>[] = [];
    for (const [id, dialog] of this.dialogs) {
      if (dialog.response) {
        dialog.controller.abort();
        responses.push(dialog.response);
      } else {
        this.dialogs.delete(id);
        if (dialog.pi.running) dialog.pi.respond(id, { cancelled: true });
        dialog.controller.abort();
      }
    }
    await Promise.all(responses);
  }

  private replyDialog(id: string, dialog: PendingDialog, answer: DialogAnswer) {
    if (this.dialogs.get(id) !== dialog) return;
    this.dialogs.delete(id);
    if (dialog.pi.running) dialog.pi.respond(id, answer);
  }

  private async uiRequest(e: PiEvent) {
    const pi = this.pi;
    if (!pi || this.disposed) return;
    const isDialog = ['select', 'confirm', 'input', 'editor'].includes(e.method);
    if (isDialog && (this.stopping || this.dialogs.has(e.id))) {
      if (!this.dialogs.has(e.id)) pi.respond(e.id, { cancelled: true });
      return;
    }
    const dialog: PendingDialog | null = isDialog ? { controller: new AbortController(), pi } : null;
    if (dialog) this.dialogs.set(e.id, dialog);
    const md = (el: HTMLElement, text: string) => {
      const component = new Component();
      component.load();
      this.components.push(component);
      void renderReply(this.app, text, el, this.pathFile?.path ?? '', component, 'plain');
    };

    if ((e.method === 'editor' || e.method === 'input') && typeof e.title === 'string' && e.title.startsWith(`${QUESTIONS_PROTOCOL} `)) {
      const widget = e.title.slice(QUESTIONS_PROTOCOL.length + 1);
      let params: any;
      try {
        params = JSON.parse((e.method === 'input' ? e.placeholder : e.prefill) ?? '');
      } catch {
        this.replyDialog(e.id, dialog!, { cancelled: true });
        return;
      }
      const slot = this.streamEl.createDiv({ cls: 'pi-learn-slot' });
      this.setStatus('');
      this.revealPending(slot);
      try {
        const signal = dialog!.controller.signal;
        const response =
          widget === 'quiz'
            ? quizCard(slot, params, md, signal)
            : widget === 'quiz-review'
              ? reviewCard(slot, params, md, signal)
              : widget === 'ask'
                ? askCard(slot, params, md, signal)
                : widget === 'narrow'
                  ? narrowCard(slot, params, md, signal)
                  : widget === 'recall'
                    ? recallCard(slot, params, md, signal)
                    : widget === 'spot'
                      ? spotCard(slot, params, md, signal)
                      : widget === 'order'
                        ? orderCard(slot, params, md, signal)
                        : Promise.resolve(null);
        const completion = response.then((result) => {
          this.replyDialog(e.id, dialog!, result === null ? { cancelled: true } : { value: JSON.stringify(result) });
        });
        if (widget === 'ask') dialog!.response = completion;
        await completion;
      } catch (err) {
        dialog!.controller.abort();
        this.replyDialog(e.id, dialog!, { cancelled: true });
        this.notice(`Could not display the question: ${(err as Error).message}`, true);
      }
      this.scrollDown();
      return;
    }

    switch (e.method) {
      case 'select':
      case 'confirm':
      case 'input':
      case 'editor':
        renderGenericDialog(this.streamEl, e, dialog!, {
          isCurrent: () => this.dialogs.get(e.id) === dialog,
          reply: (answer) => this.replyDialog(e.id, dialog!, answer),
          reveal: (el) => this.revealPending(el),
          scrollDown: () => this.scrollDown(),
        });
        break;
      case 'notify':
        this.notice(e.message ?? '', e.notifyType === 'error');
        break;
      case 'setWidget':
        if (e.widgetKey === 'learn-sessions') {
          try {
            const data = JSON.parse(e.widgetLines?.[0] ?? e.widgetText?.[0] ?? '');
            if (Array.isArray(data.sessions)) this.sessions = data.sessions;
          } catch { this.notice('Could not read the saved-session list.', true); }
        }
        break;
      case 'setStatus':
        this.setStatus(e.statusText ?? '');
        break;
    }
  }

  /* ───────────── small pieces ───────────── */

  private emptyState() {
    const empty = this.streamEl.createDiv({ cls: 'pi-learn-empty' });
    const icon = empty.createDiv({ cls: 'pi-learn-empty-icon' });
    setIcon(icon, 'graduation-cap');
    const mobileOffline = this.offline();
    empty.createDiv({ cls: 'pi-learn-empty-title', text: mobileOffline ? 'Ready for offline review' : 'Teach, practice or curate' });
    if (mobileOffline) {
      empty.createDiv({
        cls: 'pi-learn-empty-note',
        text: 'Quick review works on this device. Pi sittings need Obsidian on the desktop.',
      });
      const qr = empty.createEl('button', { cls: 'pi-learn-btn mod-cta', text: 'Quick review due claims', attr: { type: 'button' } });
      qr.onclick = () => this.plugin.openQuickReview?.();
    } else {
      empty.createDiv({ cls: 'pi-learn-empty-note', text: 'Continue the selected track, start a New session, or open History.' });
      empty.createDiv({ cls: 'pi-learn-empty-note', text: 'Conversations are saved in pi. Notes carry learning progress. Time and depth are optional.' });
    }
  }

  private paintBadge() {
    this.badgeEl.empty();
    this.badgeEl.toggleClass('is-busy', this.streaming);
    this.badgeEl.toggleClass('is-error', this.replyFailed);
    this.badgeEl.toggleClass('is-active', this.sittingActive && !this.streaming && !this.replyFailed);
    this.badgeEl.createSpan({ cls: 'pi-learn-spinner' });
    this.badgeEl.createSpan({ text: this.replyFailed ? 'Reply failed' : this.closing ? 'Finishing' : this.streaming ? 'Working' : this.sittingActive ? 'Your turn' : 'Ready' });
  }

  private bubble(text: string) {
    this.activity = null;
    this.streamEl.querySelector('.pi-learn-empty')?.remove();
    this.streamEl.createDiv({ cls: 'pi-learn-msg is-user', text });
    this.scrollDown();
  }

  private divider(label: string) {
    this.activity = null;
    this.streamEl.createDiv({ cls: 'pi-learn-divider', text: label });
  }

  private toolLine(icon: string, label: string, cls = '') {
    if (!this.activity) {
      this.activity = this.streamEl.createEl('details', { cls: 'pi-learn-activity' });
      this.activity.createEl('summary');
    }
    const line = this.activity.createDiv({ cls: `pi-learn-tool ${cls}`.trim(), attr: { title: label } });
    setIcon(line.createSpan({ cls: 'pi-learn-tool-icon' }), icon);
    line.createSpan({ text: label });
    const count = this.activity.querySelectorAll('.pi-learn-tool').length;
    const failed = this.activity.querySelectorAll('.is-error').length;
    this.activity.querySelector('summary')!.setText(`Activity · ${count} ${count === 1 ? 'step' : 'steps'}${failed ? ` · ${failed} failed` : ''}`);
    this.activity.toggleClass('has-error', failed > 0);
    this.scrollDown();
  }

  private grow() {
    this.input.style.height = 'auto';
    this.input.style.height = `${Math.min(this.input.scrollHeight, 240)}px`;
    this.paintControls();
  }

  private paintControls() {
    this.paintScope();
    if (!this.sendBtn) return;
    this.contentEl.toggleClass('is-active-sitting', this.sittingActive);
    const locked = this.transitioning || this.stopping || this.disposed;
    const planningLocked = locked || this.sittingActive;
    for (const field of [this.targetSel, this.outcomeInput, this.minutesInput, this.startBtn]) {
      field.disabled = planningLocked;
      field.title = this.sittingActive ? 'Finish the current sitting before planning another' : '';
    }
    this.idleBar.toggle(!this.sittingActive);
    this.continueBtn.disabled = locked || this.closing || this.streaming;
    this.newBtn.disabled = locked || this.closing;
    this.historyBtn.disabled = locked || this.closing || this.streaming;
    const sessionLock = locked ? 'A session change is in progress' : this.closing ? 'Finish is saving learning records' : this.streaming ? 'Stop the current reply first' : '';
    this.continueBtn.title = sessionLock || 'Restore the selected track’s last conversation without generating a reply';
    this.newBtn.title = locked || this.closing ? sessionLock : 'Start fresh; the previous conversation stays saved';
    this.historyBtn.title = sessionLock || 'Find a saved learning conversation';
    this.teachBtn.disabled = locked || this.closing;
    this.practiceBtn.disabled = locked || this.closing;
    this.curateBtn.disabled = locked || this.closing;
    if (this.moreSel) this.moreSel.disabled = locked || this.closing;
    this.teachBtn.setAttr('aria-pressed', String(this.kind === 'teach'));
    this.practiceBtn.setAttr('aria-pressed', String(this.kind === 'practice'));
    this.curateBtn.setAttr('aria-pressed', String(this.kind === 'curate'));
    this.finishBtn.toggle(this.sittingActive);
    this.finishBtn.disabled = locked || !this.sittingActive || this.closing;
    this.finishBtn.setAttr('title', !this.sittingActive ? 'Start a sitting first' : this.closing ? 'Saving learning records and the next step' : 'Complete the skill’s closing procedure and save its learning records');
    this.finishBtn.setText(this.closing ? 'Finishing…' : 'Finish sitting');
    this.sendBtn.disabled = locked || this.sessionUnavailable;
    this.input.disabled = this.sessionUnavailable;
    const hasDraft = Boolean(this.input.value.trim());
    const steering = this.streaming && hasDraft;
    const stop = this.streaming && !hasDraft;
    this.composerEl.toggleClass('is-steering', steering);
    this.steerBadgeEl.toggle(steering);
    const kindVerb = this.kind === 'teach' ? 'teaching' : this.kind === 'curate' ? 'curation' : this.kind === 'ingest' ? 'ingestion' : this.kind === 'synthesize' ? 'synthesis' : 'practice';
    const label = stop ? 'Stop generating' : steering ? 'Send steering message (Enter)' : this.sittingActive ? 'Send message (Enter)' : `Start ${kindVerb} (Enter)`;
    setIcon(this.sendBtn, stop ? 'square' : 'arrow-up');
    this.sendBtn.setAttr('aria-label', label);
    this.sendBtn.setAttr('title', label);
    this.input.placeholder = this.sessionUnavailable ? 'Reopen the conversation or start a New session' : this.sittingActive ? 'Answer or ask…' : 'Name a topic, or use the open note…';
  }

  private setStreaming(on: boolean) {
    this.streaming = on;
    this.contentEl.toggleClass('is-streaming', on);
    this.paintBadge();
    if (!on) this.setStatus('');
    this.paintControls();
    this.paintJump();
  }

  private setStatus(text: string) {
    const plain = stripAnsi(text);
    this.statusEl.setText(plain);
    this.statusEl.toggle(Boolean(plain));
  }

  private paintJump() {
    if (!this.jumpBtn) return;
    const show = !this.stickToBottom && this.streamEl.scrollHeight > this.streamEl.clientHeight + 60;
    this.jumpBtn.toggle(show);
  }

  private notice(text: string, error = false) {
    new Notice(error ? `Pi Learn: ${text}` : text, error ? 8000 : 4000);
  }

  /** A blocking question takes the reader to it, even when an earlier passage was being read. */
  private revealPending(el: HTMLElement) {
    this.stickToBottom = true;
    el.scrollIntoView?.({ block: 'nearest' });
    this.scrollDown();
    this.paintJump();
  }

  private scrollDown() {
    if (this.stickToBottom) this.streamEl.scrollTop = this.streamEl.scrollHeight;
    else this.paintJump();
  }
}
