import { MarkdownView, TFile, type App } from 'obsidian';
import type PiLearnPlugin from './main';
import { isLearningNote, learningPaths } from './catalog';
import { parsePath, type Kind } from './path';

export interface LensInfo {
  pathFile: TFile | null;
  pathName: string | null;
  nodeState: 'held' | 'current' | 'open' | null;
  claimStatus: string | null;
  claimTone: 'is-error' | 'is-current' | 'is-ready';
}

/** Resolve learning-path membership, node state, and claim status for one Knowledge/ note. */
export async function inspectNoteForLens(app: App, file: TFile): Promise<LensInfo> {
  const fm = app.metadataCache.getFileCache(file)?.frontmatter ?? {};
  const links = app.metadataCache.resolvedLinks;
  const pathFile = learningPaths(app).find((p) => links[p.path]?.[file.path] || links[file.path]?.[p.path]) ?? null;
  let nodeState: 'held' | 'current' | 'open' | null = null;
  if (pathFile) {
    const parsed = parsePath(await app.vault.cachedRead(pathFile).catch(() => ''));
    const lower = file.basename.toLowerCase();
    const hit = parsed?.nodes.find((n) => n.label.trim().toLowerCase() === lower);
    if (hit) nodeState = hit.state;
  }

  let claimStatus: string | null = null;
  let claimTone: 'is-error' | 'is-current' | 'is-ready' = 'is-ready';
  if (fm.type === 'claim') {
    if (fm.contested === true) {
      claimStatus = 'Contested';
      claimTone = 'is-error';
    } else if (typeof fm.last_practiced === 'string' && fm.last_practiced.trim()) {
      claimStatus = `Practiced ${fm.last_practiced.trim()}`;
      claimTone = 'is-ready';
    } else {
      claimStatus = 'Untested claim';
      claimTone = 'is-current';
    }
  }

  return {
    pathFile,
    pathName: pathFile ? pathFile.basename.replace(/\s+—\s+Learning Path$/, '') : null,
    nodeState,
    claimStatus,
    claimTone,
  };
}

/** Manages the subtle Study Lens header bar on active Knowledge/ markdown views. */
export class StudyLens {
  private seq = 0;

  constructor(private readonly app: App, private readonly plugin: PiLearnPlugin) {}

  register() {
    const refresh = () => void this.updateActive();
    this.plugin.registerEvent(this.app.workspace.on('active-leaf-change', refresh));
    this.plugin.registerEvent(this.app.workspace.on('file-open', refresh));
    this.plugin.registerEvent(this.app.metadataCache.on('changed', (f) => {
      const active = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (active?.file && active.file.path === f.path) refresh();
    }));
    refresh();
  }

  unload() {
    this.seq++;
    document.querySelectorAll('.pi-learn-lens').forEach((el) => el.remove());
  }

  async updateActive() {
    const seq = ++this.seq;
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view) return;
    const host = view.contentEl;
    host.querySelectorAll('.pi-learn-lens').forEach((el) => el.remove());
    const file = view.file;
    if (!file || !isLearningNote(this.app, file)) return;

    const info = await inspectNoteForLens(this.app, file);
    if (seq !== this.seq || view.file?.path !== file.path) return;
    host.querySelectorAll('.pi-learn-lens').forEach((el) => el.remove());

    const bar = document.createElement('div');
    bar.className = 'pi-learn-lens';
    const meta = bar.createDiv({ cls: 'pi-learn-lens-meta' });
    if (info.pathFile && info.pathName) {
      const pathBtn = meta.createEl('button', { cls: 'pi-learn-lens-path', text: info.pathName, attr: { type: 'button', title: `Open ${info.pathFile.path}` } });
      pathBtn.onclick = () => void this.app.workspace.openLinkText(info.pathFile!.path, file.path);
      if (info.nodeState) meta.createSpan({ cls: `pi-learn-lens-pill is-${info.nodeState}`, text: info.nodeState });
    } else {
      meta.createSpan({ cls: 'pi-learn-lens-pill', text: 'Standalone concept' });
    }
    if (info.claimStatus) meta.createSpan({ cls: `pi-learn-lens-pill ${info.claimTone}`, text: info.claimStatus });

    const actions = bar.createDiv({ cls: 'pi-learn-lens-actions' });
    const addBtn = (label: string, kind: Kind) => {
      const b = actions.createEl('button', { cls: 'pi-learn-lens-btn', text: label, attr: { type: 'button' } });
      b.onclick = () => void this.plugin.prepare(file, kind);
    };
    addBtn('Teach', 'teach');
    addBtn('Practice', 'practice');
    addBtn('Curate', 'curate');

    host.prepend(bar);
  }
}
