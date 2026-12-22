import { Notice, Platform, Plugin, TFile } from "obsidian";
import { folderOverrides, folders } from "./folders";
import { PageOverlapModal } from "./page-overlap-modal";
import { ScanReviewModal } from "./scan-review-modal";
import { isNote, isPDF } from "./vault-io";
import { VIEW_TYPE, WorkbenchView } from "./workbench";

export default class PDFWorkbenchPlugin extends Plugin {
  private review?: ScanReviewModal;
  private overlap?: PageOverlapModal;

  async onload(): Promise<void> {
    Object.assign(folders, folderOverrides(await this.loadData()));
    this.registerView(VIEW_TYPE, leaf => new WorkbenchView(leaf, this.manifest?.dir));
    this.addCommand({
      id: "assemble-from-note",
      name: "Assemble PDF from active note",
      checkCallback: checking => {
        const file = this.app.workspace.getActiveFile();
        if (!isNote(file)) return false;
        if (!checking) void this.openFromNote(file);
        return true;
      },
    });
    if (Platform?.isMacOS && this.manifest?.dir) this.addCommand({
      id: "review-pdf",
      name: "Review this PDF…",
      checkCallback: checking => {
        const file = this.app.workspace.getActiveFile();
        if (!isPDF(file)) return false;
        if (!checking) this.reviewPDF(file);
        return true;
      },
    });
    if (Platform?.isMacOS && this.manifest?.dir) this.addCommand({
      id: "compare-pdf-pages",
      name: "Compare PDF pages in a folder…",
      checkCallback: checking => {
        const file = this.app.workspace.getActiveFile();
        if (!isPDF(file)) return false;
        if (!checking) this.comparePDF(file);
        return true;
      },
    });
    this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => {
      if (isNote(file)) menu.addItem(item => {
        item.setTitle("Assemble PDF from this note").setIcon("files").onClick(() => void this.openFromNote(file));
      });
      if (Platform?.isMacOS && this.manifest?.dir && isPDF(file)) {
        menu.addItem(item => item.setTitle("Review this PDF…").setIcon("file-check").onClick(() => this.reviewPDF(file)));
        menu.addItem(item => item.setTitle("Compare PDF pages in a folder…").setIcon("files").onClick(() => this.comparePDF(file)));
      }
    }));
  }

  onunload(): void {
    this.review?.close();
    this.overlap?.close();
    this.app.workspace.detachLeavesOfType(VIEW_TYPE);
  }

  private comparePDF(file: TFile): void {
    if (!this.manifest.dir) return;
    this.overlap?.close();
    this.overlap = new PageOverlapModal(this.app, this.manifest.dir, file);
    this.overlap.open();
  }

  private reviewPDF(file: TFile): void {
    if (!this.manifest.dir || this.review?.isApplying) return;
    this.review?.close();
    this.review = new ScanReviewModal(this.app, this.manifest.dir, file);
    this.review.open();
  }

  private async openFromNote(note: TFile): Promise<void> {
    const leaf = this.app.workspace.getLeaf("split", "vertical");
    try {
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
      await leaf.loadIfDeferred();
      if (!(leaf.view instanceof WorkbenchView)) throw new Error("Could not open PDF Workbench.");
      leaf.view.start(note);
    } catch (error) {
      leaf.detach();
      new Notice(error instanceof Error ? error.message : String(error));
    }
  }
}
