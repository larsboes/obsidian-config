import { App, Editor, Menu, Platform, Plugin, PluginSettingTab, Setting, type MarkdownFileInfo, type MarkdownView, type TFile } from 'obsidian';
import { THINKING_LEVELS, buildLaunch, type Launcher } from './launch';
import { ModelPicker } from './picker';
import { listModels, type PiModel } from './rpc';
import { LearnView, VIEW_TYPE } from './view';
import { LearningHub } from './hub';
import type { Kind } from './path';
import { loadLayout } from './layout';
import { StudyLens } from './lens';
import { OrganizationReview } from './organization';
import { QuickReviewModal } from './quick-review';


export interface PiLearnSettings {
  piCommand: string;
  launcher: Launcher;
  wslDistro: string;
  /** `provider/model` for teach sittings; empty keeps pi's default model. */
  teachModel: string;
  /** `provider/model` for practice sittings; empty keeps pi's default model. */
  practiceModel: string;
  curateModel: string;
  ingestModel: string;
  synthesizeModel: string;
  /** Thinking level for teach sittings; empty keeps pi's default. */
  teachThinking: string;
  /** Thinking level for practice sittings; empty keeps pi's default. */
  practiceThinking: string;
  curateThinking: string;
  ingestThinking: string;
  synthesizeThinking: string;
  /** Open the note pi writes in the main pane. */
  followEdits: boolean;
}

const DEFAULTS: PiLearnSettings = {
  piCommand: 'pi',
  launcher: 'native',
  wslDistro: '',
  teachModel: '',
  practiceModel: '',
  curateModel: '',
  ingestModel: '',
  synthesizeModel: '',
  teachThinking: '',
  practiceThinking: '',
  curateThinking: '',
  ingestThinking: '',
  synthesizeThinking: '',
  followEdits: true,
};

export default class PiLearnPlugin extends Plugin {
  settings: PiLearnSettings = { ...DEFAULTS };
  cachedModels: PiModel[] = [];
  cachedDefaultModel: string | null = null;
  private lens: StudyLens | null = null;

  async onload() {
    this.settings = { ...DEFAULTS, ...(await this.loadData()) };
    await loadLayout(this.app);
    this.registerView(VIEW_TYPE, (leaf) => new LearnView(leaf, this));
    this.lens = new StudyLens(this.app, this);
    this.lens.register();
    this.addRibbonIcon('graduation-cap', 'Open Pi Learn', () => void this.open());
    this.addCommand({ id: 'open', name: 'Open Pi Learn', callback: () => void this.open() });
    this.addCommand({ id: 'quick-review', name: 'Quick review due claims (offline)', callback: () => this.openQuickReview() });
    this.addCommand({ id: 'teach-current', name: 'Teach current note', callback: () => void this.openAndRun((v) => v.startMode('teach')) });
    this.addCommand({ id: 'practice-current', name: 'Practice current note', callback: () => void this.openAndRun((v) => v.startMode('practice')) });
    this.addCommand({ id: 'curate-current', name: 'Curate current note', callback: () => void this.openAndRun((v) => v.startMode('curate')) });
    this.addCommand({ id: 'ingest-current', name: 'Ingest source note', callback: () => void this.openAndRun((v) => v.startMode('ingest')) });
    this.addCommand({ id: 'synthesize-current', name: 'Synthesize related notes', callback: () => void this.openAndRun((v) => v.startMode('synthesize')) });
    this.addCommand({ id: 'finish-sitting', name: 'Finish sitting', callback: () => void this.openAndRun((v) => v.requestFinish()) });
    this.addCommand({ id: 'open-history', name: 'Open session history', callback: () => void this.openAndRun((v) => v.openHistory()) });
    this.addCommand({
      id: 'ask-selection',
      name: 'Ask Pi Learn about selection',
      editorCallback: (editor: Editor, ctx: MarkdownView | MarkdownFileInfo) => void this.sendSelection(editor, ctx.file ?? null),
    });
    this.registerEvent(
      this.app.workspace.on('editor-menu', (menu: Menu, editor: Editor, info) => {
        const selected = editor.getSelection().trim();
        if (!selected) return;
        menu.addItem((item) => {
          item
            .setTitle('Ask Pi Learn about selection')
            .setIcon('graduation-cap')
            .onClick(() => void this.sendSelection(editor, info.file ?? null));
        });
      }),
    );
    this.addCommand({ id: 'review-organization', name: 'Check vault structure', callback: () => {
      void loadLayout(this.app).then(() => new OrganizationReview(this.app).open()).catch((error) => {
        console.error('Could not load vault layout', error);
        new OrganizationReview(this.app, `Could not load vault layout: ${error.message}`).open();
      });
    } });
    this.registerMarkdownCodeBlockProcessor('learning-hub', (_source, el, ctx) => {
      ctx.addChild(new LearningHub(el, this, ctx.sourcePath));
    });
    this.addSettingTab(new PiLearnSettingTab(this.app, this));
  }

  onunload() {
    this.lens?.unload();
    this.lens = null;
  }

  openQuickReview() {
    new QuickReviewModal(this.app, this).open();
  }

  async prepare(file: TFile | null, kind: Kind) {
    const view = await this.open();
    if (view) await view.prepare(file, kind);
  }

  private async openAndRun(fn: (view: LearnView) => Promise<void> | void) {
    const view = await this.open();
    if (view) await fn(view);
  }

  private async sendSelection(editor: Editor, file: TFile | null) {
    const selected = editor.getSelection().trim();
    if (!selected) return;
    const view = await this.open();
    if (!view) return;
    const ref = file ? `From [[${file.path.replace(/\.md$/, '')}]]:\n` : '';
    const quoted = selected.split('\n').map((line) => `> ${line}`).join('\n');
    view.prefillComposer(`${ref}${quoted}\n\n`);
  }

  async open(): Promise<LearnView | null> {
    const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (existing) {
      this.app.workspace.revealLeaf(existing);
      return existing.view as LearnView;
    }
    const leaf = Platform?.isMobile ? this.app.workspace.getLeaf('tab') : this.app.workspace.getRightLeaf(false);
    if (!leaf) return null;
    await leaf.setViewState({ type: VIEW_TYPE, active: true });
    this.app.workspace.revealLeaf(leaf);
    return leaf.view as LearnView;
  }

  async save() {
    await this.saveData(this.settings);
  }
}

class PiLearnSettingTab extends PluginSettingTab {
  constructor(app: App, private readonly plugin: PiLearnPlugin) {
    super(app, plugin);
  }

  display() {
    const { containerEl } = this;
    const s = this.plugin.settings;
    const isMobile = Boolean(Platform?.isMobile);
    containerEl.empty();

    if (isMobile) {
      containerEl.createDiv({
        cls: 'setting-item-description',
        text: 'Pi sittings run in Obsidian on the desktop. On this device, use Quick review.',
      });
    }

    if (!isMobile) {
      new Setting(containerEl)
        .setName('pi command')
        .setDesc('The pi executable: a name on PATH or an absolute path. Takes effect on the next sitting.')
        .addText((t) =>
          t.setValue(s.piCommand).onChange(async (v) => {
            s.piCommand = v;
            this.plugin.cachedModels = [];
            await this.plugin.save();
          }),
        );

      if (Platform?.isWin) {
        new Setting(containerEl)
          .setName('Run pi in')
          .setDesc('Windows: start pi natively, or inside WSL with the vault path translated by wslpath.')
          .addDropdown((d) =>
            d
              .addOption('native', 'Windows')
              .addOption('wsl', 'WSL')
              .setValue(s.launcher)
              .onChange(async (v) => {
                s.launcher = v as Launcher;
                await this.plugin.save();
              }),
          );
        new Setting(containerEl)
          .setName('WSL distribution')
          .setDesc('Empty uses the default distribution.')
          .addText((t) =>
            t.setValue(s.wslDistro).onChange(async (v) => {
              s.wslDistro = v;
              await this.plugin.save();
            }),
          );
      }
    }

    const modelsHost = containerEl.createDiv();
    void this.models(modelsHost, false);

    new Setting(containerEl)
      .setName('Follow edits')
      .setDesc('Open the note pi is writing in the main pane.')
      .addToggle((t) =>
        t.setValue(s.followEdits).onChange(async (v) => {
          s.followEdits = v;
          await this.plugin.save();
        }),
      );
  }

  /** Model and thinking pickers per sitting kind, reusing cached models when available. */
  private async models(el: HTMLElement, forceRefresh: boolean) {
    const s = this.plugin.settings;
    const isMobile = Boolean(Platform?.isMobile);
    el.empty();
    el.createEl('h3', { text: 'Models' });
    const status = el.createDiv({ cls: 'setting-item-description', text: 'Loading models from pi…' });
    let models: PiModel[] = forceRefresh ? [] : this.plugin.cachedModels;
    let current: string | null = this.plugin.cachedDefaultModel;

    if (models.length === 0) {
      try {
        if (isMobile) {
          status.setText('Models load in Obsidian on the desktop.');
        } else {
          const adapter = this.app.vault.adapter as unknown as { getBasePath?: () => string };
          const vault = typeof adapter.getBasePath === 'function' ? adapter.getBasePath() : '';
          ({ models, current } = await listModels(buildLaunch(s, vault, process.platform, process.env)));
          this.plugin.cachedModels = models;
          this.plugin.cachedDefaultModel = current;
          status.setText(`${models.length} models from pi. pi's default is ${current ?? 'not set'}.`);
        }
      } catch (err) {
        status.setText(`Could not list models: ${(err as Error).message}. Check the connection settings above.`);
      }
    } else {
      status.setText(`${models.length} models cached from pi. Default is ${current ?? 'not set'}.`);
    }

    const kinds = [
      { label: 'Teach', model: 'teachModel', thinking: 'teachThinking' },
      { label: 'Practice', model: 'practiceModel', thinking: 'practiceThinking' },
      { label: 'Curate', model: 'curateModel', thinking: 'curateThinking' },
      { label: 'Ingest', model: 'ingestModel', thinking: 'ingestThinking' },
      { label: 'Synthesize', model: 'synthesizeModel', thinking: 'synthesizeThinking' },
    ] as const;
    for (const k of kinds) {
      new Setting(el)
        .setName(`${k.label} model`)
        .setDesc(`Used when a ${k.label.toLowerCase()} sitting starts. Also switchable in the Pi Learn footer.`)
        .addButton((b) => {
          const label = () => b.setButtonText(s[k.model] || `pi default${current ? ` (${current})` : ''}`);
          label();
          b.setDisabled(models.length === 0).onClick(() =>
            new ModelPicker(this.app, models, async (key) => {
              s[k.model] = key;
              await this.plugin.save();
              label();
            }, true).open(),
          );
        })
        .addDropdown((d) => {
          d.addOption('', 'thinking: pi default');
          for (const level of THINKING_LEVELS) d.addOption(level, `thinking: ${level}`);
          d.setValue(s[k.thinking]).onChange(async (v) => {
            s[k.thinking] = v;
            await this.plugin.save();
          });
        });
    }

    new Setting(el)
      .setName('Refresh model list')
      .setDesc('Re-query pi for available models.')
      .addButton((b) =>
        b.setButtonText('Refresh').onClick(() => void this.models(el, true)),
      );
  }
}
