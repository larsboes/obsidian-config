import { App, Modal, Notice } from 'obsidian';
import { organizationIssues } from './placement';

export { organizationIssues } from './placement';
export type { PlacementIssue } from './placement';

/** Previews individual moves and applies them through Obsidian's link-aware file manager. */
export class OrganizationReview extends Modal {
  constructor(app: App, private readonly error = '') { super(app); }

  onOpen() {
    this.titleEl.setText('Check vault structure');
    this.contentEl.empty();
    if (this.error) { this.contentEl.createEl('p', { text: this.error }); return; }
    this.contentEl.createEl('p', { text: 'Review each move before applying it. Content, mastery and source verification stay unchanged. Semantic duplicates and merges require review of the notes.' });
    const issues = organizationIssues(this.app);
    if (!issues.length) this.contentEl.createEl('p', { text: 'No placement, metadata or unresolved-link issues found.' });
    for (const issue of issues) {
      const row = this.contentEl.createDiv();
      row.createEl('p', { text: `${issue.file.path} — ${issue.message}` });
      const open = row.createEl('button', { text: 'Open note' });
      open.onclick = () => { void this.app.workspace.openLinkText(issue.file.path, ''); };
      if (!issue.destination) continue;
      const destination = issue.destination;
      const apply = row.createEl('button', { text: 'Apply move' });
      apply.onclick = async () => {
        apply.disabled = true;
        try {
          if (this.app.vault.getAbstractFileByPath(destination)) throw new Error(`Destination exists: ${destination}`);
          const folder = destination.slice(0, destination.lastIndexOf('/'));
          if (!this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
          await this.app.fileManager.renameFile(issue.file, destination);
          this.onOpen();
        } catch (error) { new Notice(`Move failed: ${(error as Error).message}`); apply.disabled = false; }
      };
    }
  }
}
