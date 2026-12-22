import { App, FileSystemAdapter, Modal, Notice, Setting, TFile, TFolder } from "obsidian";
import { allowedPath } from "./file-policy";
import { canonicalPageLink, readOverlapPlan, sourceCoverage, type Occurrence, type OverlapPlan } from "./page-overlap";
import { nativeHelper, pageLabel } from "./scan-review";
import { isPDF, verifySource } from "./vault-io";

const mark = (file: TFile) => ({ file, path: file.path, mtime: file.stat.mtime, size: file.stat.size });
const labels = {
  identicalBytes: "Identical file bytes",
  sameOrderedPages: "Same ordered reading pages · different file bytes",
  partialOverlap: "Partial page overlap",
};

export class PageOverlapModal extends Modal {
  private progress?: AbortController;
  private folder: string;
  private readonly sourceMark: ReturnType<typeof mark>;

  constructor(app: App, private readonly pluginFolder: string, source: TFile) {
    super(app);
    this.sourceMark = mark(source);
    this.folder = source.parent?.path === "/" ? "" : source.parent?.path ?? "";
  }

  onOpen(): void {
    this.setTitle("Compare PDF pages in a folder");
    this.contentEl.createEl("p", { text: `Source: ${this.sourceMark.path}` });
    const settings = new Setting(this.contentEl).setName("Comparison folder")
      .setDesc("Enter an admitted vault-relative folder. Only PDFs directly in that folder are checked.");
    const results = this.contentEl.createDiv();
    const admission = this.contentEl.createEl("label");
    const confirm = admission.createEl("input", { type: "checkbox" });
    admission.append(" I checked the access scope of the source and comparison folder");
    const start = this.contentEl.createEl("button", { text: "Compare", attr: { type: "button" } });
    start.disabled = true;
    confirm.addEventListener("change", () => { start.disabled = !confirm.checked; });
    settings.addText(input => {
      input.inputEl.setAttribute("aria-label", "Comparison folder");
      input.setValue(this.folder).setPlaceholder("Archive/Examples").onChange(value => {
        this.folder = value;
        confirm.checked = false;
        start.disabled = true;
        this.progress?.abort();
        results.empty();
      });
    });
    start.addEventListener("click", () => { if (confirm.checked) void this.compare(results); });
    this.contentEl.append(results);
  }

  onClose(): void {
    this.progress?.abort();
    this.contentEl.empty();
  }

  private async compare(results: HTMLElement): Promise<void> {
    this.progress?.abort();
    const job = new AbortController();
    this.progress = job;
    results.empty();
    const status = results.createEl("p", { text: "Checking local PDFs…", attr: { role: "status" } });
    try {
      verifySource(this.app, this.sourceMark);
      if (!(this.app.vault.adapter instanceof FileSystemAdapter)) throw new Error("Requires the local macOS vault.");
      const path = this.folder.trim().replace(/\/$/u, "");
      if (!path || !allowedPath(path)) throw new Error("Choose a specific admitted folder, not the vault root.");
      const folder = this.app.vault.getAbstractFileByPath(path);
      if (!(folder instanceof TFolder)) throw new Error("That comparison folder was not found.");
      const candidates = new Map(folder.children.filter(isPDF).filter(file => file !== this.sourceMark.file)
        .sort((a, b) => a.path.localeCompare(b.path)).map(file => [file.path, mark(file)]));
      const request = JSON.stringify({ root: this.app.vault.adapter.getBasePath(), source: this.sourceMark.path,
        candidates: [...candidates.keys()] });
      const output = await nativeHelper(this.app, this.pluginFolder, request, job.signal, "pages");
      if (job.signal.aborted) return;
      if (typeof output !== "string") throw new Error("The helper did not return page evidence.");
      const plan = readOverlapPlan(output, new Set(candidates.keys()));
      verifySource(this.app, this.sourceMark);
      for (const doc of plan.documents) verifySource(this.app, candidates.get(doc.path)!);
      status.textContent = `${plan.sourcePages} source pages · ${plan.checked} PDFs checked · ${plan.skipped} skipped · ${path}`;
      this.render(results, plan, candidates);
    } catch (error) {
      if (!job.signal.aborted) status.textContent = error instanceof Error ? error.message : String(error);
    }
  }

  private render(results: HTMLElement, plan: OverlapPlan, candidates: Map<string, ReturnType<typeof mark>>): void {
    const coverage = sourceCoverage(plan);
    for (const [label, pages] of [["Verified matches in this folder", coverage.shared],
      ["No verified match among checked PDFs", coverage.unmatched], ["Unverified source pages", coverage.unverified]] as const) {
      results.createEl("p", { text: `${label}: ${pages.length ? pageLabel(pages) : "none"}` });
    }
    if (plan.skipped) results.createEl("p", { text: "Skipped files were not compared. No-match results are not vault-wide evidence." });
    const documents = results.createEl("ul");
    for (const doc of plan.documents) {
      const missing = doc.unsharedPages.length ? ` · No verified source match for pages ${pageLabel(doc.unsharedPages)}` : "";
      documents.createEl("li", { text: `${doc.path} · ${doc.pages} pages · ${labels[doc.relation]}${missing}` });
    }
    for (const group of plan.pages) {
      const section = results.createEl("details");
      section.createEl("summary", { text: `Source ${group.sourcePages.length === 1 ? "page" : "pages"} ${pageLabel(group.sourcePages)}` });
      for (const page of group.sourcePages) this.pageActions(section, { path: this.sourceMark.path, page }, this.sourceMark);
      for (const match of group.matches) this.pageActions(section, match, candidates.get(match.path)!);
    }
    results.createEl("p", { text: "Choose one page link for reading. Matching pages do not authorize changing or deleting an original." });
  }

  private pageActions(section: HTMLElement, occurrence: Occurrence, snapshot: ReturnType<typeof mark>): void {
    const { path, page } = occurrence;
    const row = new Setting(section).setName(`${path} · p. ${page}`);
    const act = async (action: () => Promise<unknown>) => {
      try { verifySource(this.app, snapshot); await action(); }
      catch (error) { new Notice(error instanceof Error ? error.message : String(error)); }
    };
    row.addButton(button => button.setButtonText("Open page").onClick(() => {
      void act(() => this.app.workspace.openLinkText(`${path}#page=${page}`, this.sourceMark.path, true));
    }));
    row.addButton(button => button.setButtonText("Copy page link").onClick(() => {
      void act(async () => {
        await navigator.clipboard.writeText(canonicalPageLink(path, page));
        new Notice("Page link copied. No vault files changed.");
      });
    }));
  }
}
