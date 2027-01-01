import { App, Component, MarkdownRenderer, Modal, Notice, Platform, TFile } from 'obsidian';
import type PiLearnPlugin from './main';
import { isKnowledgePath, vaultLayout } from './layout';
import { rankDueClaims, type DueClaim } from './hub';

function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Offline-first spaced-retrieval drill for due claims in Knowledge/.
 * Works on Obsidian Mobile without Pi. On the desktop it offers a handoff to a Pi
 * Practice sitting.
 */
export class QuickReviewModal extends Modal {
  private queue: DueClaim[] = [];
  private index = 0;
  private reviewed = 0;
  private revealed = false;
  private renderComponent: Component | null = null;

  constructor(app: App, private readonly plugin: PiLearnPlugin) {
    super(app);
  }

  async onOpen() {
    this.modalEl.addClass('pi-learn-quick-review-modal');
    this.titleEl.setText('Quick review');
    this.contentEl.empty();
    this.contentEl.createDiv({ cls: 'pi-learn-qr-loading', text: 'Loading due claims…' });

    const layout = vaultLayout(this.app);
    const claims = this.app.vault
      .getMarkdownFiles()
      .filter((f) => isKnowledgePath(layout, f.path) && this.app.metadataCache.getFileCache(f)?.frontmatter?.type === 'claim')
      .sort((a, b) => a.path.localeCompare(b.path));

    const logFile = this.app.vault.getAbstractFileByPath(layout.log);
    const logLines = logFile instanceof TFile
      ? (await this.app.vault.cachedRead(logFile)).split('\n').filter((line) => /^- \d{4}-\d{2}-\d{2} ·/.test(line))
      : [];

    this.queue = rankDueClaims(claims, (f) => this.app.metadataCache.getFileCache(f)?.frontmatter, logLines);
    this.index = 0;
    this.reviewed = 0;
    await this.renderCard();
  }

  onClose() {
    this.renderComponent?.unload();
    this.renderComponent = null;
    this.contentEl.empty();
  }

  private async renderCard() {
    this.renderComponent?.unload();
    this.renderComponent = null;
    this.contentEl.empty();
    this.revealed = false;

    if (!this.queue.length) {
      this.contentEl.createDiv({
        cls: 'pi-learn-qr-empty',
        text: 'No claim notes found in Knowledge/. Claims with `type: claim` appear here for quick offline recall.',
      });
      return;
    }

    if (this.index >= this.queue.length) {
      const done = this.contentEl.createDiv({ cls: 'pi-learn-qr-done' });
      done.createDiv({ cls: 'pi-learn-qr-done-title', text: 'Queue complete' });
      done.createDiv({
        cls: 'pi-learn-qr-done-sub',
        text: `Reviewed ${this.reviewed} of ${this.queue.length} claim${this.queue.length === 1 ? '' : 's'}.`,
      });
      const closeBtn = done.createEl('button', { cls: 'pi-learn-btn mod-cta', text: 'Done', attr: { type: 'button' } });
      closeBtn.onclick = () => this.close();
      return;
    }

    const item = this.queue[this.index];
    const top = this.contentEl.createDiv({ cls: 'pi-learn-qr-top' });
    top.createSpan({ cls: `pi-learn-lens-pill ${item.tone}`, text: item.reason });
    top.createSpan({ cls: 'pi-learn-qr-counter', text: `${this.index + 1} / ${this.queue.length}` });

    this.contentEl.createDiv({ cls: 'pi-learn-qr-title', text: item.file.basename });
    this.contentEl.createDiv({
      cls: 'pi-learn-qr-prompt',
      text: 'State the claim, its mechanism, and when it breaks — out loud or in your head — before revealing.',
    });

    const bodySlot = this.contentEl.createDiv({ cls: 'pi-learn-qr-body' });
    bodySlot.hide();

    const actions = this.contentEl.createDiv({ cls: 'pi-learn-qr-actions' });
    const revealBtn = actions.createEl('button', { cls: 'pi-learn-btn mod-cta', text: 'Reveal note', attr: { type: 'button' } });
    const skipBtn = actions.createEl('button', { cls: 'pi-learn-btn', text: 'Skip', attr: { type: 'button' } });
    const piBtn = actions.createEl('button', { cls: 'pi-learn-btn', text: 'Practice with Pi', attr: { type: 'button' } });

    skipBtn.onclick = () => {
      this.index++;
      void this.renderCard();
    };
    piBtn.onclick = () => {
      const file = item.file;
      this.close();
      void this.plugin.prepare(file, 'practice');
    };

    revealBtn.onclick = async () => {
      if (this.revealed) return;
      this.revealed = true;
      const raw = await this.app.vault.cachedRead(item.file);
      const stripped = raw.replace(/^---\n[\s\S]*?\n---\n?/, '').trim();
      bodySlot.empty();
      this.renderComponent = new Component();
      this.renderComponent.load();
      await MarkdownRenderer.render(this.app, stripped || '_Empty note._', bodySlot, item.file.path, this.renderComponent);
      bodySlot.show();

      actions.empty();
      const doneBtn = actions.createEl('button', { cls: 'pi-learn-btn mod-cta', text: 'Reviewed', attr: { type: 'button' } });
      doneBtn.onclick = () => void this.recordReview(item.file);
      if (!Platform.isMobile) {
        const practiceBtn = actions.createEl('button', { cls: 'pi-learn-btn', text: 'Practice with Pi', attr: { type: 'button' } });
        practiceBtn.onclick = () => {
          const file = item.file;
          this.close();
          void this.plugin.prepare(file, 'practice');
        };
      }
    };
  }

  private async recordReview(file: TFile) {
    const today = todayIso();
    try {
      // Only the practice date. Claim status and `contested` stay with Pi sittings until a rule
      // for self-rated reviews exists (release review, 2026-12-08).
      await this.app.fileManager.processFrontMatter(file, (fm) => {
        fm.last_practiced = today;
      });
      this.reviewed++;
    } catch (err) {
      new Notice(`Pi Learn: could not update ${file.basename}: ${(err as Error).message}`, 5000);
    }
    this.index++;
    await this.renderCard();
  }
}
