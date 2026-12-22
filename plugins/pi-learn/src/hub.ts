import { Component, MarkdownRenderChild, MarkdownRenderer, TFile } from 'obsidian';
import type PiLearnPlugin from './main';
import { learningPaths } from './catalog';
import { vaultLayout } from './layout';
import { parsePath, progress, resumePoint, type Kind } from './path';

export interface DueClaim {
  file: TFile;
  priority: number; // 0 = shaky/contested, 1 = untested, 2 = stale
  reason: string;
  tone: 'is-error' | 'is-current' | 'is-ready';
  lastMs: number;
}

const SHAKY_STATUS = new Set(['shaky', 'contested', 'review', 'pending', 'weak']);

/** Rank claim notes for spaced retrieval using frontmatter and Learning Log lines only. */
export function rankDueClaims(
  claims: TFile[],
  getFrontmatter: (file: TFile) => Record<string, any> | undefined,
  logLines: string[],
  now = Date.now(),
): DueClaim[] {
  const logIndex = new Map<string, { lastMs: number; shaky: boolean }>();
  for (const line of logLines) {
    const dateMatch = /^- (\d{4}-\d{2}-\d{2})\b/.exec(line);
    const ms = dateMatch ? Date.parse(dateMatch[1]) : NaN;
    const shaky = /\b(contest|shaky|pending|retest|missed)\b/i.test(line);
    const lower = line.toLowerCase();
    for (const file of claims) {
      const key = file.basename.toLowerCase();
      if (!lower.includes(`[[${key}`) && !lower.includes(key)) continue;
      const prev = logIndex.get(file.path);
      const nextMs = Number.isFinite(ms) ? Math.max(prev?.lastMs ?? 0, ms) : (prev?.lastMs ?? 0);
      logIndex.set(file.path, { lastMs: nextMs, shaky: Boolean(prev?.shaky || shaky) });
    }
  }

  return claims.map((file): DueClaim => {
    const fm = getFrontmatter(file) ?? {};
    const log = logIndex.get(file.path);
    const fmDateRaw = fm.last_practiced ?? fm.reviewed ?? fm.last_reviewed;
    const fmMs = typeof fmDateRaw === 'string' ? Date.parse(fmDateRaw) : NaN;
    const lastMs = Math.max(Number.isFinite(fmMs) ? fmMs : 0, log?.lastMs ?? 0);
    const status = typeof fm.status === 'string' ? fm.status.toLowerCase() : '';
    const shaky = fm.contested === true || SHAKY_STATUS.has(status) || Boolean(log?.shaky);
    if (shaky) return { file, priority: 0, reason: fm.contested === true ? 'Contested' : 'Needs review', tone: 'is-error', lastMs };
    if (!lastMs) return { file, priority: 1, reason: 'Untested', tone: 'is-current', lastMs: 0 };
    const days = Math.max(0, Math.floor((now - lastMs) / 86_400_000));
    return {
      file,
      priority: 2,
      reason: days === 0 ? 'Today' : `${days}d ago`,
      tone: days >= 14 ? 'is-current' : 'is-ready',
      lastMs,
    };
  }).sort((a, b) => a.priority - b.priority || a.lastMs - b.lastMs || a.file.path.localeCompare(b.file.path));
}

/** Live vault projection; no progress or planning state is copied into the home note. */
export class LearningHub extends MarkdownRenderChild {
  private timer: number | null = null;
  private revision = 0;
  private disposed = false;
  private history: Component | null = null;

  constructor(el: HTMLElement, private readonly plugin: PiLearnPlugin, private readonly sourcePath: string) {
    super(el);
  }

  onload() {
    const isRelevant = (file?: unknown, oldPath?: string): boolean => {
      if (!file && !oldPath) return true;
      const path = typeof (file as any)?.path === 'string' ? (file as any).path as string : '';
      const layout = vaultLayout(this.plugin.app);
      const matches = (p: string) =>
        p === layout.log ||
        p.startsWith(`${layout.learning}/`) ||
        p.startsWith(`${layout.knowledge}/`) ||
        p.startsWith(`${layout.resources}/`);
      return (path ? matches(path) : true) || (oldPath ? matches(oldPath) : false);
    };
    const refresh = (file?: unknown, oldPath?: string) => {
      if (this.disposed || !isRelevant(file, oldPath)) return;
      if (this.timer !== null) window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => { this.timer = null; void this.render(); }, 150);
    };
    const { vault, metadataCache } = this.plugin.app;
    this.registerEvent(vault.on('create', (f) => refresh(f)));
    this.registerEvent(vault.on('delete', (f) => refresh(f)));
    this.registerEvent(vault.on('rename', (f, oldPath) => refresh(f, oldPath)));
    this.registerEvent(vault.on('modify', (f) => refresh(f)));
    this.registerEvent(metadataCache.on('changed', (f) => refresh(f)));
    this.registerEvent(metadataCache.on('resolved', () => refresh()));
    void this.render();
  }

  onunload() {
    this.disposed = true;
    this.revision++;
    if (this.timer !== null) window.clearTimeout(this.timer);
  }

  private action(el: HTMLElement, label: string, file: TFile | null, kind: Kind, cls = '') {
    const button = el.createEl('button', { text: label, cls, attr: { type: 'button' } });
    button.onclick = () => void this.plugin.prepare(file, kind);
    return button;
  }

  private link(el: HTMLElement, file: TFile, label = file.basename) {
    const link = el.createEl('a', { text: label, cls: 'internal-link', attr: { href: file.path, 'data-href': file.path } });
    link.onclick = (event) => { event.preventDefault(); void this.plugin.app.workspace.openLinkText(file.path, this.sourcePath); };
  }

  private async render() {
    const revision = ++this.revision;
    const { app } = this.plugin;
    try {
      const paths = await Promise.all(learningPaths(app).map(async (file) => {
        try { return { file, path: parsePath(await app.vault.cachedRead(file)), error: '' }; }
        catch (error) { return { file, path: null, error: (error as Error).message }; }
      }));
      const layout = vaultLayout(app);
      const notes = app.vault.getMarkdownFiles().filter((f) => f.path.startsWith(`${layout.knowledge}/`));
      const concepts = notes.filter((f) => ['note', 'concept'].includes(app.metadataCache.getFileCache(f)?.frontmatter?.type));
      const claims = notes.filter((f) => app.metadataCache.getFileCache(f)?.frontmatter?.type === 'claim').sort((a, b) => a.path.localeCompare(b.path));
      const log = app.vault.getAbstractFileByPath(layout.log);
      const logLines = log instanceof TFile ? (await app.vault.cachedRead(log)).split('\n').filter((line) => /^- \d{4}-\d{2}-\d{2} ·/.test(line)) : [];
      const history = logLines.slice(-5).reverse().join('\n');
      const due = rankDueClaims(claims, (f) => app.metadataCache.getFileCache(f)?.frontmatter, logLines);
      const attentionCount = due.filter((d) => d.priority <= 1).length;
      if (this.disposed || revision !== this.revision) return;
      if (this.history) { this.removeChild(this.history); this.history = null; }
      const el = this.containerEl;
      el.empty();
      el.addClass('learn-hub');

      const toolbar = el.createDiv({ cls: 'learn-hub-toolbar' });
      const stats = toolbar.createDiv({ cls: 'learn-hub-stats' });
      stats.createSpan({ cls: 'learn-hub-stat', text: `${paths.length} ${paths.length === 1 ? 'path' : 'paths'}` });
      stats.createSpan({ cls: 'learn-hub-stat', text: `${concepts.length} ${concepts.length === 1 ? 'concept' : 'concepts'}` });
      stats.createSpan({ cls: 'learn-hub-stat', text: `${claims.length} ${claims.length === 1 ? 'claim' : 'claims'}` });
      if (attentionCount > 0) stats.createSpan({ cls: 'learn-hub-stat is-attention', text: `${attentionCount} due` });
      this.action(toolbar, 'Plan a new topic', null, 'teach', 'mod-cta');

      el.createEl('h2', { text: 'Choose a learning path' });
      if (!paths.length) {
        el.createEl('p', { cls: 'learn-hub-empty', text: 'No learning paths yet. Plan a new topic to probe the foundations and build a path.' });
      } else {
        const grid = el.createDiv({ cls: 'learn-hub-grid' });
        for (const { file, path, error } of paths) {
          const card = grid.createDiv({ cls: 'learn-hub-card' });
          const head = card.createDiv({ cls: 'learn-hub-card-head' });
          const title = head.createDiv({ cls: 'learn-hub-path-title' });
          this.link(title, file, file.basename.replace(/\s+—\s+Learning Path$/, ''));
          if (!path) {
            head.createSpan({ cls: 'learn-hub-status is-error', text: 'Needs repair' });
            card.createEl('p', { cls: 'learn-hub-summary', text: error ? `Could not read path: ${error}` : 'Repair the Learning Path graph before resuming.' });
            continue;
          }
          const counts = progress(path);
          const next = resumePoint(path);
          const statusLabel = next.node ? (next.reason === 'current' ? 'In progress' : 'Ready') : next.reason === 'complete' ? 'Complete' : 'Blocked';
          const statusCls = next.node ? (next.reason === 'current' ? 'is-current' : 'is-ready') : next.reason === 'complete' ? 'is-complete' : 'is-error';
          head.createSpan({ cls: `learn-hub-status ${statusCls}`, text: statusLabel });

          const summary = app.metadataCache.getFileCache(file)?.frontmatter?.summary;
          if (typeof summary === 'string') card.createEl('p', { cls: 'learn-hub-summary', text: summary });

          const bar = card.createDiv({ cls: 'learn-hub-bar', attr: { 'aria-hidden': 'true' } });
          const pct = path.nodes.length ? Math.round((counts.held / path.nodes.length) * 100) : 0;
          bar.createDiv({ cls: 'learn-hub-bar-fill' }).style.width = `${pct}%`;

          const dots = card.createDiv({ cls: 'pi-learn-dots' });
          for (const n of path.nodes) {
            dots.createSpan({ cls: `pi-learn-dot is-${n.state}`, attr: { title: `${n.label} · ${n.state}` } });
          }

          card.createEl('p', {
            cls: 'learn-hub-progress',
            text: `${counts.held} / ${path.nodes.length} held · ${next.node ? `${next.reason === 'current' ? 'Resume' : 'Next'}: ${next.node.label}` : next.reason === 'complete' ? 'Path complete' : next.reason === 'blocked' ? 'No ready step; check prerequisite cycle or states' : 'Check graph syntax or current nodes'}`,
          });

          const actions = card.createDiv({ cls: 'learn-hub-actions' });
          const teach = this.action(actions, 'Plan teaching', file, 'teach', next.node ? 'mod-cta' : '');
          teach.disabled = !next.node;
          teach.title = next.node ? `Plan ${next.node.label}` : 'Open the path to inspect its graph; no next step can be selected';
          const practice = this.action(actions, 'Plan practice', file, 'practice');
          practice.disabled = !counts.held || !claims.length;
          practice.title = practice.disabled ? 'Teaching must produce held nodes and claim notes first' : 'Practice existing claims from held nodes';
        }
      }

      if (due.length > 0) {
        const dueBox = el.createDiv({ cls: 'learn-hub-due' });
        const dueHead = dueBox.createDiv({ cls: 'learn-hub-due-head' });
        const shaky = due.filter((d) => d.priority === 0).length;
        const untested = due.filter((d) => d.priority === 1).length;
        const titleWrap = dueHead.createDiv();
        titleWrap.createEl('h2', { text: 'Due for practice' });
        const sub = [shaky && `${shaky} needs review`, untested && `${untested} untested`].filter(Boolean).join(' · ') || 'Ordered by oldest review';
        titleWrap.createEl('p', { cls: 'learn-hub-summary', text: sub });
        const dueActions = dueHead.createDiv({ cls: 'learn-hub-due-actions' });
        const quickBtn = dueActions.createEl('button', { text: 'Quick review', attr: { type: 'button', title: 'Offline flashcard drill for due claims' } });
        quickBtn.onclick = () => this.plugin.openQuickReview?.();
        this.action(dueActions, 'Practice next due', due[0].file, 'practice', 'mod-cta');
        const list = dueBox.createEl('ul', { cls: 'learn-hub-list' });
        for (const item of due.slice(0, 5)) {
          const row = list.createEl('li', { cls: 'learn-hub-row' });
          const left = row.createDiv({ cls: 'learn-hub-row-main' });
          this.link(left, item.file);
          left.createSpan({ cls: `learn-hub-status ${item.tone}`, text: item.reason });
          this.action(row, 'Plan practice', item.file, 'practice');
        }
      }

      const practice = el.createEl('details', { cls: 'learn-hub-section learn-hub-practice' });
      practice.createEl('summary', { text: `Practice material · ${claims.length} claims` });
      if (!claims.length) {
        practice.createEl('p', { cls: 'learn-hub-summary', text: 'Teach a concept first. Claim notes will appear here automatically.' });
      } else {
        const list = practice.createEl('ul', { cls: 'learn-hub-list' });
        for (const file of claims.slice(0, 10)) {
          const item = list.createEl('li', { cls: 'learn-hub-row' });
          this.link(item, file);
          this.action(item, 'Plan practice', file, 'practice');
        }
        if (claims.length > 10) practice.createEl('p', { cls: 'learn-hub-summary', text: 'Open a concept or claim in the vault to practice beyond this preview.' });
      }

      for (const [label, files] of [
        ['Reusable knowledge', notes.filter((f) => app.metadataCache.getFileCache(f)?.frontmatter?.type !== 'claim')],
        ['Supporting resources', app.vault.getMarkdownFiles().filter((f) => f.path.startsWith(`${layout.resources}/`))],
      ] as const) {
        const section = el.createEl('details', { cls: 'learn-hub-section' });
        section.createEl('summary', { text: `${label} · ${files.length}` });
        const links = section.createEl('ul', { cls: 'learn-hub-links' });
        for (const file of [...files].sort((a, b) => a.path.localeCompare(b.path))) this.link(links.createEl('li'), file);
      }

      el.createEl('h2', { text: 'Recent sittings' });
      if (history) {
        this.history = this.addChild(new Component());
        await MarkdownRenderer.render(app, history, el.createDiv({ cls: 'learn-hub-recent' }), this.sourcePath, this.history);
      } else {
        el.createEl('p', { cls: 'learn-hub-summary', text: 'No recorded sittings yet. Finish a teaching or practice sitting to save its handoff here.' });
      }
    } catch (error) {
      if (this.disposed || revision !== this.revision) return;
      this.containerEl.empty();
      this.containerEl.createEl('p', { text: `Could not refresh learning hub: ${(error as Error).message}` });
      this.containerEl.createEl('button', { text: 'Retry', attr: { type: 'button' } }).onclick = () => void this.render();
    }
  }
}
