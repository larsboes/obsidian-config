import { App, Modal, TFile } from "obsidian";
import { applyReview, ReviewWriteError, reviewOutputs, verifyArchiveTarget, verifyReviewTarget } from "./apply-review";
import { folders } from "./folders";
import { VaultPicker } from "./picker";
import { analyzeScan, canArchive, newReviewTarget, pageLabel, searchableExtract,
  type Check, type Choice, type Plan, type ReviewResult, type ReviewTarget } from "./scan-review";
import { Thumbnails } from "./thumbnails";
import { isNote, isPDF, linkedPDFs, loadSource, MAX_BYTES, type Source } from "./vault-io";

const REVIEW_PAGES = 150;
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const plural = (number: number, single: string, multiple = `${single}s`) => `${number} ${number === 1 ? single : multiple}`;

function action(root: HTMLElement, name: string, run: () => void, primary = false): HTMLButtonElement {
  const button = root.createEl("button", { text: name, cls: primary ? "mod-cta" : undefined });
  button.type = "button";
  button.onclick = run;
  return button;
}

function toggle(root: HTMLElement, label: string, on: boolean, change: (on: boolean) => void): HTMLInputElement {
  const wrapper = root.createEl("label", { cls: "pwr-check" });
  const input = wrapper.createEl("input", { type: "checkbox" });
  input.checked = on;
  input.onchange = () => change(input.checked);
  wrapper.createEl("span", { text: label });
  return input;
}

export class ScanReviewModal extends Modal {
  private target: ReviewTarget | undefined;
  private noteTitle: string;
  private source?: Source;
  private sourceViewer?: Thumbnails;
  private matchViewer?: { path: string; thumbs: Thumbnails; ready: Promise<number> };
  private comparisons = new Map<TFile, boolean>();
  private useModel = false;
  private allowed = false;
  private controller?: AbortController;
  private plan?: Plan;
  private check?: Check;
  private choices: Choice[] = [];
  private selected?: Choice;
  private currentPage = 1;
  private grouping = false;
  private grouped = new Set<Choice>();
  private archive?: boolean;
  private searchable = true;
  private applying = false;
  private dismissed = false;

  constructor(app: App, private readonly pluginFolder: string, private readonly file: TFile, owner?: TFile,
              comparison: readonly TFile[] = [], private readonly snapshot?: Source) {
    super(app);
    this.noteTitle = `${file.basename.replace(/[\\/:*?"<>|#^\[\]\x00-\x1f\x7f]/gu, " ").slice(0, 82).trim() || "Scan"} — Review`;
    if (owner) this.target = { file: owner, path: owner.path };
    this.addComparisons([...comparison, ...(owner ? linkedPDFs(app, owner) : [])]);
  }

  onOpen(): void {
    this.modalEl?.classList.add("pwr-shell");
    this.contentEl.classList.add("pwr");
    this.setTitle("Review a mixed scan");
    this.setup();
  }

  get isApplying(): boolean { return this.applying; }

  close(): void { if (!this.applying) super.close(); }

  onClose(): void {
    this.dismissed = true;
    this.controller?.abort();
    void this.sourceViewer?.close();
    void this.matchViewer?.thumbs.close();
    this.sourceViewer = undefined;
    this.matchViewer = undefined;
    this.source = undefined;
    this.plan = undefined;
    this.check = undefined;
    this.choices = [];
    this.selected = undefined;
    this.grouped.clear();
    this.contentEl.empty();
  }

  private addComparisons(files: readonly TFile[]): void {
    for (const file of files) if (file !== this.file && isPDF(file) && this.comparisons.size < 8 && !this.comparisons.has(file)) {
      this.comparisons.set(file, true);
    }
  }

  private frame(step: number, heading: string): HTMLElement {
    const el = this.contentEl;
    el.empty();
    const steps = el.createEl("ol", { cls: "pwr-steps", attr: { "aria-label": "Review steps" } });
    for (const [index, label] of ["Set up", "Review pages", "Confirm", "Done"].entries()) {
      steps.createEl("li", { text: `${index + 1}. ${label}`, attr: index === step ? { "aria-current": "step" } : {} });
    }
    const headingRow = el.createDiv({ cls: "pwr-heading-row" });
    headingRow.createEl("h2", { text: heading, cls: "pwr-heading" });
    if (step !== 3 && !this.applying) action(headingRow, "Cancel review", () => this.close());
    const file = el.createEl("p", { text: this.file.name, cls: "pwr-muted pwr-path" });
    file.title = this.file.path;
    return el;
  }

  private setup(message = ""): void {
    const el = this.frame(0, "Choose where to record the review");
    const card = el.createDiv({ cls: "pwr-card" });
    const targetBadge = card.createEl("div", { cls: "pwr-target" });
    const footer = el.createDiv({ cls: "pwr-footer" });
    const status = footer.createEl("p", { text: message, attr: { role: "status" } });
    const go = action(footer, "Analyze this scan", () => {
      try { void this.runAnalysis(resolveTarget()); }
      catch (error) { status.textContent = errorText(error); }
    }, true);
    const resolveTarget = () => this.target && "file" in this.target ? this.target : newReviewTarget(this.noteTitle);
    const update = () => {
      try {
        const target = resolveTarget();
        verifyReviewTarget(this.app, target);
        targetBadge.textContent = target.path;
        go.disabled = !this.allowed;
        status.textContent = message;
      } catch (error) {
        targetBadge.textContent = "Select an available review note";
        status.textContent = errorText(error);
        go.disabled = true;
      }
    };
    if (this.target && "file" in this.target) card.createEl("strong", { text: "Append to this note" });
    else {
      card.createEl("strong", { text: "New review note · created only when you apply" });
      const name = card.createEl("input", { type: "text", attr: { "aria-label": "New review note name" } });
      name.value = this.noteTitle;
      name.oninput = () => { this.noteTitle = name.value; update(); };
    }
    const targets = card.createDiv({ cls: "pwr-actions" });
    action(targets, "Choose existing note…", () => {
      new VaultPicker(this.app, "Choose a review note", this.app.vault.getMarkdownFiles().filter(isNote), file => file.path, file => {
        if (this.dismissed) return;
        this.target = { file, path: file.path };
        this.addComparisons(linkedPDFs(this.app, file));
        this.setup();
      }).open();
    });
    if (this.target) action(targets, "Use a new review note", () => { this.target = undefined; this.setup(); });

    const options = el.createEl("details", { cls: "pwr-card pwr-options" });
    options.createEl("summary", { text: `Analysis options${this.comparisons.size ? ` · ${plural(this.comparisons.size, "comparison PDF")}` : ""}` });
    options.createEl("p", { text: "Runs on this Mac. Searches eligible local PDFs for matching scan images, then reads unmatched pages with Apple Vision. Add known PDFs to compare different scans of the same record." });
    for (const [file, on] of this.comparisons) {
      const input = toggle(options, `Compare ${file.basename} for a rescan`, on, selected => this.comparisons.set(file, selected));
      input.title = file.path;
    }
    if (this.comparisons.size < 8) action(options, "Add comparison PDF…", () => {
      new VaultPicker(this.app, "Choose a comparison PDF", this.app.vault.getFiles().filter(isPDF)
        .filter(f => f !== this.file && !this.comparisons.has(f)), f => f.path, f => {
        if (this.dismissed) return;
        this.addComparisons([f]);
        this.setup();
        this.contentEl.querySelector<HTMLDetailsElement>("details")!.open = true;
      }).open();
    });
    toggle(options, "Try Apple’s on-device model on ambiguous pages", this.useModel, on => { this.useModel = on; });
    toggle(el, "I checked that this scan does not cross an access boundary", this.allowed, on => { this.allowed = on; update(); });
    el.append(footer);
    update();
  }

  private async runAnalysis(target: ReviewTarget): Promise<void> {
    if (!this.allowed) return;
    const el = this.frame(0, "Analyzing locally…");
    const progress = el.createEl("p", { text: "Matching scan images and reading unmatched pages. No files are changed.", attr: { role: "status" } });
    const controller = new AbortController();
    this.controller = controller;
    const started = Date.now();
    const timer = setInterval(() => { progress.textContent = `Matching scans and reading unmatched pages · ${Math.floor((Date.now() - started) / 1000)} s`; }, 1000);
    action(el, "Cancel analysis", () => {
      controller.abort();
      if (!this.source) { void this.sourceViewer?.close(); this.sourceViewer = undefined; }
      this.setup("Analysis canceled. No files were changed.");
    });
    try {
      if (!this.sourceViewer) {
        const viewer = new Thumbnails(el.ownerDocument);
        this.sourceViewer = viewer;
        try {
          const loaded = this.snapshot ?? await loadSource(this.app, this.file, MAX_BYTES);
          if (controller.signal.aborted) throw new Error("Analysis canceled.");
          const pageCount = await viewer.load(loaded.path, loaded.bytes, REVIEW_PAGES);
          if (controller.signal.aborted) throw new Error("Analysis canceled.");
          this.source = { ...loaded, pageCount };
        } catch (error) {
          if (this.sourceViewer === viewer) this.sourceViewer = undefined;
          await viewer.close();
          throw error;
        }
      }
      if (!this.source || controller.signal.aborted) return;
      const { plan, check } = await analyzeScan(this.app, this.pluginFolder, this.source,
        [...this.comparisons].filter(([, enabled]) => enabled).map(([file]) => file), this.useModel, controller.signal);
      if (controller.signal.aborted) return;
      this.target = target;
      this.plan = plan;
      this.check = check;
      this.choices = plan.groups.map(group => ({ group, action: "review" }));
      this.grouping = false;
      this.grouped.clear();
      this.select(this.choices[0]);
      this.reviewPages();
    } catch (error) {
      if (!controller.signal.aborted) this.setup(errorText(error));
    } finally {
      clearInterval(timer);
      if (this.controller === controller) this.controller = undefined;
    }
  }

  private select(choice: Choice): void { this.selected = choice; this.currentPage = choice.group.pages[0]; }

  private reviewPages(): void {
    const plan = this.plan!;
    const selected = this.selected!;
    const scroll = this.contentEl.querySelector(".pwr-queue")?.scrollTop ?? 0;
    const el = this.frame(1, "Review page groups");
    el.createEl("p", { text: `Review note: ${this.target!.path}`, cls: "pwr-target" });
    const controls = el.createDiv({ cls: "pwr-actions" });
    const exact = this.choices.filter(c => c.group.match?.exact && c.action === "review");
    const useExact = action(controls, `Link ${plural(exact.length, "exact match", "exact matches")}`, () => {
      for (const choice of exact) choice.action = "link";
      this.reviewPages();
    });
    useExact.disabled = !exact.length;
    action(controls, this.grouping ? "Done editing groups" : "Edit groups", () => {
      this.grouping = !this.grouping;
      this.grouped.clear();
      this.reviewPages();
    });
    if (this.grouping) {
      const merge = action(controls, `Group ${plural(this.grouped.size, "selection")}`, () => {
        this.replaceChoices([...this.grouped], [{ pages: [...this.grouped].flatMap(c => c.group.pages).sort((a, b) => a - b), evidence: "Grouped by reviewer" }]);
        this.grouped.clear();
        this.reviewPages();
      }, true);
      merge.disabled = this.grouped.size < 2;
    }
    if (plan.copies.length) {
      const duplicate = el.createEl("details", { cls: "pwr-card" });
      duplicate.createEl("summary", { text: `${plural(plan.copies.length, "other PDF")} with the same complete scan · left unchanged` });
      for (const copy of plan.copies) duplicate.createEl("p", { text: copy, cls: "pwr-path" });
    }
    const split = el.createDiv({ cls: "pwr-layout" });
    const queue = split.createEl("nav", { cls: "pwr-queue", attr: { "aria-label": "Page groups" } });
    const details = split.createEl("section", { cls: "pwr-details", attr: { "aria-label": "Selected page group" } });
    for (const choice of this.choices) {
      const label = pageLabel(choice.group.pages);
      const item = queue.createDiv({ cls: "pwr-queue-item", attr: { "data-pages": label } });
      if (this.grouping && !choice.group.match) {
        toggle(item, `Select source pages ${label} for grouping`, this.grouped.has(choice), on => {
          if (on) this.grouped.add(choice); else this.grouped.delete(choice);
          this.reviewPages();
        });
      }
      const open = action(item, `Source pages ${label}`, () => {
        this.select(choice);
        this.reviewPages();
        this.contentEl.querySelector<HTMLElement>('.pwr-queue button[aria-pressed="true"]')?.focus({ preventScroll: true });
      });
      open.setAttribute("aria-pressed", String(choice === selected));
      const state = choice.action === "link" ? "Link existing" : choice.action === "extract" ? "Extract" :
        choice.group.match?.exact ? "Exact match" : choice.group.match ? "Possible rescan" : "Needs review";
      item.createEl("small", { text: state });
    }
    queue.scrollTop = scroll;
    this.showGroup(details, selected);
    const footer = el.createDiv({ cls: "pwr-footer" });
    footer.createEl("p", { cls: "pwr-summary", text: this.summary() });
    const buttons = footer.createDiv({ cls: "pwr-actions" });
    action(buttons, "Analysis settings", () => this.setup("Analyzing again replaces the current choices. Nothing has been written."));
    action(buttons, "Review changes", () => this.confirm(), true);
    const diagnostics = el.createEl("details", { cls: "pwr-muted" });
    diagnostics.createEl("summary", { text: "Analysis details" });
    diagnostics.createEl("p", { text: `${plan.pages} source pages · ${plan.checked} PDFs checked · ${plan.skipped} skipped · Model: ${plan.model}` });
  }

  private showGroup(el: HTMLElement, choice: Choice): void {
    const { group } = choice;
    const heading = el.createDiv({ cls: "pwr-group-heading" });
    heading.createEl("h3", { text: `Source pages ${pageLabel(group.pages)}` });
    heading.createEl("p", { text: group.evidence, cls: "pwr-muted" });
    if (group.match) heading.createEl("p", { text: `${group.match.path} · pp. ${pageLabel(group.match.pages)}`, cls: "pwr-path", attr: { "data-match": group.match.path } });
    const actions = el.createDiv({ cls: "pwr-actions" });
    const choose = (value: Choice["action"], label: string) => {
      const button = action(actions, label, () => {
        choice.action = value;
        if (value === "extract" && !choice.name) choice.name = `${this.file.basename.slice(0, 65)} - Pages ${pageLabel(group.pages)}`;
        this.reviewPages();
        if (value === "extract") this.contentEl.querySelector<HTMLInputElement>('[aria-label="Extract filename"]')?.focus();
      });
      button.setAttribute("aria-pressed", String(choice.action === value));
    };
    choose("review", "Keep in review");
    if (group.match) {
      choose("link", "Link existing");
      action(actions, "Reject match", () => this.replaceChoices([choice], [{ pages: group.pages, evidence: "Match rejected by reviewer" }]));
    } else choose("extract", "Extract PDF");
    if (group.pages.length > 1 && !group.match) action(actions, "Split into pages", () => this.replaceChoices([choice], group.pages.map(page => ({ pages: [page], evidence: "Separated by reviewer" }))));
    if (choice.action === "extract") {
      const input = el.createEl("input", { type: "text", attr: { "aria-label": "Extract filename" } });
      input.value = choice.name ?? "";
      input.oninput = () => { choice.name = input.value; };
    }
    const pager = el.createDiv({ cls: "pwr-actions" });
    for (const page of group.pages) {
      const item = action(pager, `Page ${page}`, () => {
        this.currentPage = page;
        for (const other of pager.querySelectorAll("button")) other.setAttribute("aria-pressed", String(other === item));
        this.previewPages(previews, choice);
      });
      item.setAttribute("aria-pressed", String(page === this.currentPage));
    }
    const previews = el.createDiv({ cls: "pwr-previews" });
    this.previewPages(previews, choice);
  }

  private replaceChoices(old: Choice[], groups: Choice["group"][]): void {
    const added = groups.map(group => ({ group, action: "review" as const }));
    this.choices = [...this.choices.filter(choice => !old.includes(choice)), ...added].sort((a, b) => a.group.pages[0] - b.group.pages[0]);
    this.grouped.clear();
    this.select(added[0]);
    this.reviewPages();
  }

  private previewPages(el: HTMLElement, choice: Choice): void {
    el.empty();
    const page = this.currentPage;
    const match = choice.group.match;
    const render = (label: string, draw: (canvas: HTMLCanvasElement) => Promise<void>) => {
      const column = el.createEl("figure", { cls: "pwr-preview" });
      column.createEl("figcaption", { text: label });
      const canvas = column.createEl("canvas");
      canvas.setAttribute("aria-label", label);
      const status = column.createEl("p", { text: "Loading preview…", cls: "pwr-muted" });
      void draw(canvas).then(() => status.remove()).catch(error => {
        canvas.remove();
        status.textContent = errorText(error);
      });
    };
    render(`Source · page ${page}`, canvas => this.sourceViewer!.preview({ source: this.source!.path, number: page }, canvas));
    if (!match) return;
    const pageNumber = match.pages[choice.group.pages.indexOf(page)];
    render(`Existing · page ${pageNumber}`, async canvas => {
      this.check?.();
      if (this.matchViewer?.path !== match.path) {
        void this.matchViewer?.thumbs.close();
        const file = this.app.vault.getFileByPath(match.path);
        if (!isPDF(file)) throw new Error("The matched PDF is no longer available.");
        const thumbs = new Thumbnails(el.ownerDocument);
        const ready = loadSource(this.app, file, MAX_BYTES).then(loaded => thumbs.load(loaded.path, loaded.bytes, 250));
        this.matchViewer = { path: match.path, thumbs, ready };
      }
      const viewer = this.matchViewer;
      await viewer.ready;
      if (canvas.isConnected) await viewer.thumbs.preview({ source: match.path, number: pageNumber }, canvas);
    });
  }

  private counts() {
    return { linked: this.choices.filter(c => c.action === "link").length,
      extracts: this.choices.filter(c => c.action === "extract").length,
      pending: this.choices.filter(c => c.action === "review").reduce((sum, c) => sum + c.group.pages.length, 0) };
  }

  private summary(): string {
    const { linked, extracts, pending } = this.counts();
    return `${plural(linked, "group to link", "groups to link")} · ${plural(extracts, "new PDF")} · ${plural(pending, "page in review", "pages in review")}`;
  }

  private confirm(message = ""): void {
    const el = this.frame(2, "Confirm what will change");
    const target = this.target!;
    el.createEl("p", { text: this.summary() });
    el.createEl("p", { text: `${"file" in target ? "Append to" : "Create"} ${target.path}`, cls: "pwr-target" });
    const status = el.createEl("p", { text: message, attr: { role: "status" } });
    let valid = false;
    let recordPath: string | undefined;
    const { linked, extracts, pending } = this.counts();
    try {
      this.check!();
      verifyReviewTarget(this.app, target);
      const files = reviewOutputs(this.app, this.choices);
      if (linked) {
        const links = el.createEl("details", { cls: "pwr-card" });
        links.createEl("summary", { text: `${plural(linked, "existing record")} to link` });
        const list = links.createEl("ul", { cls: "pwr-path" });
        for (const choice of this.choices) if (choice.action === "link" && choice.group.match) {
          const { group } = choice;
          list.createEl("li", { text: `Source ${pageLabel(group.pages)} → ${group.match!.path} · ${pageLabel(group.match!.pages)}` });
        }
      }
      if (files.size) {
        const list = el.createEl("ul", { cls: "pwr-path" });
        for (const path of files.values()) list.createEl("li", { text: path });
        toggle(el, "Make new PDFs searchable", this.searchable, on => { this.searchable = on; });
        el.createEl("p", { text: `Copies go to ${folders.staging}. If local OCR cannot verify the copy, nothing is written.`, cls: "pwr-muted" });
      }
      if ((linked || extracts) && canArchive(this.source!.path, target.path)) {
        try { recordPath = verifyArchiveTarget(this.app, target.path, this.source!); }
        catch (error) { el.createEl("p", { text: `Original stays in place: ${errorText(error)}`, cls: "pwr-muted" }); }
      }
      valid = true;
    } catch (error) { status.textContent = errorText(error); }
    if (recordPath) {
      const archivePath = recordPath;
      toggle(el, "Archive the intact original after verifying the review", this.archive ?? true, on => { this.archive = on; });
      el.createEl("p", { text: archivePath, cls: "pwr-path pwr-muted" });
    } else el.createEl("p", { text: "The original stays in place.", cls: "pwr-muted" });
    if (pending) el.createEl("p", { text: "Undecided pages stay linked for follow-up; they are not copied.", cls: "pwr-muted" });
    const footer = el.createDiv({ cls: "pwr-footer pwr-actions" });
    action(footer, "Back to page groups", () => this.reviewPages());
    const apply = action(footer, "Apply reviewed choices", () => { void this.apply(target, Boolean(recordPath && (this.archive ?? true))); }, true);
    apply.disabled = !valid;
  }

  private async apply(target: ReviewTarget, archive: boolean): Promise<void> {
    if (this.applying) return;
    this.applying = true;
    const el = this.frame(2, "Applying your review…");
    const status = el.createEl("p", { text: "Checking source and destinations…", attr: { role: "status" } });
    try {
      const result = await applyReview(this.app, target, this.source!, this.choices, this.check!, archive,
        this.searchable ? bytes => searchableExtract(this.app, this.pluginFolder, bytes) : undefined,
        message => { status.textContent = message; });
      if (!this.dismissed) this.done(result);
    } catch (error) {
      if (!this.dismissed) {
        status.textContent = errorText(error);
        // A failed write may leave recoverable files. Only go back automatically when there were none.
        if (error instanceof ReviewWriteError) action(el, "Close review", () => this.close());
        else action(el, "Back to confirmation", () => this.confirm(status.textContent ?? ""));
      }
    } finally { this.applying = false; }
  }

  private done(result: ReviewResult): void {
    const el = this.frame(3, "Review saved");
    el.createEl("p", { text: result.message, attr: { role: "status" } });
    const actions = el.createDiv({ cls: "pwr-actions" });
    const open = (file: TFile) => { this.close(); void this.app.workspace.getLeaf("tab").openFile(file); };
    action(actions, "Open review note", () => open(result.note), true);
    if (result.archive) action(actions, "Open archived original", () => open(result.archive!));
    for (const output of result.outputs) action(el, `Open ${output.name}`, () => open(output));
    action(actions, "Done", () => this.close());
  }
}
