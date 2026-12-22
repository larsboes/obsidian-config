import { App, ItemView, Modal, Platform, TFile, TFolder, WorkspaceLeaf } from "obsidian";
import { VaultPicker } from "./picker";
import { ScanReviewModal } from "./scan-review-modal";
import { Assembly, MAX_PAGES, selectedPages, type PageRef, type Tray } from "./assembly";
import { allowedPath } from "./file-policy";
import { Thumbnails } from "./thumbnails";
import { isPDF, linkedPDFs, linkPage, loadSource, MAX_BYTES, outputPath, saveAndLink, type Source } from "./vault-io";

export const VIEW_TYPE = "pdf-workbench";
const PAGE_DRAG = "application/x-pdf-workbench-page";
type Drag = { pages: PageRef[] } | { tray: number; index: number };

export class WorkbenchView extends ItemView {
  private owner: TFile | null = null;
  private sources = new Map<string, Source>();
  private source: Source | undefined;
  private selection = new Set<number>();
  private anchor: number | null = null;
  private readonly draft = new Assembly();
  private output: number | undefined;
  private folder: TFolder | null = null;
  private readonly token = crypto.randomUUID();
  private drag: Drag | null = null;
  private thumbs!: Thumbnails;
  private ownerBar!: HTMLElement;
  private sourcesPane!: HTMLElement;
  private outputsPane!: HTMLElement;
  private status!: HTMLElement;
  private linkButton?: HTMLButtonElement;
  private previewButton?: HTMLButtonElement;
  private addButton?: HTMLButtonElement;
  private busy = false;
  private closed = false;
  private preview: PagePreview | null = null;
  private scanReview: ScanReviewModal | null = null;

  constructor(leaf: WorkspaceLeaf, private readonly pluginFolder?: string) { super(leaf); }
  getViewType(): string { return VIEW_TYPE; }
  getDisplayText(): string { return "PDF Workbench"; }
  getIcon(): string { return "files"; }

  protected async onOpen(): Promise<void> {
    this.contentEl.replaceChildren();
    this.contentEl.classList.add("pww");
    this.thumbs = new Thumbnails(this.contentEl.ownerDocument);
    this.ownerBar = element(this.contentEl, "div", undefined, "pww-owner");
    this.status = element(this.contentEl, "div", "Open this workbench from an owning note.", "pww-status");
    this.status.setAttribute("role", "status");
    const columns = element(this.contentEl, "div", undefined, "pww-columns");
    this.sourcesPane = element(columns, "section", undefined, "pww-pane");
    this.outputsPane = element(columns, "section", undefined, "pww-pane");
    if (this.owner) this.render();
  }

  protected async onClose(): Promise<void> {
    this.closed = true;
    this.preview?.close();
    this.scanReview?.close();
    this.sources.clear();
    await this.thumbs?.close();
    this.contentEl.replaceChildren();
  }

  start(note: TFile): void {
    this.owner = note;
    if (this.status) this.render();
  }

  private render(): void {
    const owner = this.owner!;
    this.ownerBar.replaceChildren();
    element(this.ownerBar, "strong", "Save links to");
    const target = button(this.ownerBar, owner.basename, () => { void this.app.workspace.getLeaf("tab").openFile(owner); });
    target.title = owner.path;
    target.setAttribute("aria-label", `Open destination note: ${owner.path}`);
    this.message("Choose a source PDF to assemble pages or cite them without making a copy.");
    this.renderSources();
    this.renderOutputs();
  }

  private renderSources(): void {
    this.thumbs.unwatch(this.sourcesPane);
    this.sourcesPane.replaceChildren();
    const top = element(this.sourcesPane, "div", undefined, "pww-bar");
    element(top, "h3", "Sources");
    button(top, "Add PDF…", () => this.pickPDF());
    const linked = linkedPDFs(this.app, this.owner!).filter(file => !this.sources.has(file.path));
    if (linked.length) {
      const list = element(this.sourcesPane, "div", undefined, "pww-bar pww-wrap");
      element(list, "span", "Linked in this note:", "pww-muted");
      for (const file of linked.slice(0, 8)) {
        button(list, file.basename, () => this.openPDF(file)).title = file.path;
      }
    }
    if (!this.source) {
      element(this.sourcesPane, "p", "Choose a linked PDF or add one from the vault.", "pww-muted");
      return;
    }
    const tabs = element(this.sourcesPane, "div", undefined, "pww-bar pww-wrap");
    for (const source of this.sources.values()) {
      const tab = button(tabs, source.file.basename, () => this.selectPDF(source));
      tab.title = source.path;
      tab.setAttribute("aria-pressed", String(source === this.source));
    }
    const actions = element(this.sourcesPane, "div", undefined, "pww-bar pww-wrap");
    this.addButton = button(actions, "Add selected to output", () => {
      if (this.busy) return;
      const pages = this.selectionRefs();
      if (pages.length) this.apply({ pages }, this.output);
    });
    this.linkButton = button(actions, "Link selected page", () => {
      const page = this.selectionRefs()[0];
      if (this.owner && this.source && page) {
        const owner = this.owner, source = this.source;
        void this.work("Adding page link…", async () => {
          await linkPage(this.app, owner, source, page.number);
          return `Linked ${source.file.basename}, page ${page.number}, in ${owner.path}.`;
        });
      }
    });
    this.previewButton = button(actions, "Preview page", () => this.showPreview(this.selectionRefs(), "Source page"));
    if (Platform?.isMacOS && this.pluginFolder) button(actions, "Review mixed scan…", () => this.reviewScan());
    element(this.sourcesPane, "p", "Click a page; hold Shift for a range or Cmd/Ctrl to toggle. Drag the selection to an output.", "pww-muted");
    const grid = element(this.sourcesPane, "div", undefined, "pww-grid");
    const source = this.source;
    for (let number = 1; number <= source.pageCount; number++) {
      const ref = { source: source.path, number };
      const tile = this.pageTile(grid, ref, `Page ${number}`, event => {
        this.selection = selectedPages(this.selection, number, this.anchor, event.shiftKey, event.metaKey || event.ctrlKey);
        if (!event.shiftKey) this.anchor = number;
        this.updateSelection();
      });
      tile.dataset.sourcePage = String(number);
      this.draggable(tile, () => {
        if (!this.selection.has(number)) {
          this.selection = new Set([number]);
          this.anchor = number;
          this.updateSelection();
        }
        return { pages: this.selectionRefs() };
      });
    }
    this.updateSelection();
  }

  private reviewScan(): void {
    const { owner, source, pluginFolder } = this;
    if (this.busy || !owner || !source || !pluginFolder) return;
    const comparisons = [...new Set([...this.sources.values()].map(item => item.file).concat(linkedPDFs(this.app, owner)))]
      .filter(file => file !== source.file).slice(0, 8);
    this.scanReview?.close();
    this.scanReview = new ScanReviewModal(this.app, pluginFolder, source.file, owner, comparisons, source);
    this.scanReview.open();
  }

  private updateSelection(): void {
    for (const tile of this.sourcesPane.querySelectorAll<HTMLElement>("[data-source-page]")) {
      tile.setAttribute("aria-pressed", String(this.selection.has(Number(tile.dataset.sourcePage))));
    }
    if (this.addButton) this.addButton.disabled = this.busy || this.selection.size === 0;
    if (this.linkButton) this.linkButton.disabled = this.busy || this.selection.size !== 1;
    if (this.previewButton) this.previewButton.disabled = this.selection.size !== 1;
  }

  private selectionRefs(): PageRef[] {
    const source = this.source?.path;
    return source ? [...this.selection].sort((a, b) => a - b).map(number => ({ source, number })) : [];
  }

  private selectPDF(source: Source): void {
    this.source = source;
    this.anchor = null;
    this.selection.clear();
    this.renderSources();
  }

  private pickPDF(): void {
    if (this.busy) return;
    new VaultPicker(this.app, "Choose a vault PDF", this.app.vault.getFiles().filter(isPDF), file => file.path,
      file => this.openPDF(file)).open();
  }

  private openPDF(file: TFile): void {
    const existing = this.sources.get(file.path);
    if (existing) { this.selectPDF(existing); return; }
    void this.work(`Opening ${file.basename}…`, async () => {
      const open = [...this.sources.values()];
      if (open.length >= 8) throw new Error("Open up to eight source PDFs in a workbench.");
      const available = MAX_BYTES - open.reduce((sum, item) => sum + item.bytes.byteLength, 0);
      const remaining = MAX_PAGES - open.reduce((sum, item) => sum + item.pageCount, 0);
      if (remaining < 1) throw new Error(`This workbench already holds ${MAX_PAGES} source pages.`);
      const loaded = await loadSource(this.app, file, available);
      const pageCount = await this.thumbs.load(loaded.path, loaded.bytes, remaining);
      if (this.closed) return "";
      const source = { ...loaded, pageCount };
      this.sources.set(source.path, source);
      this.selectPDF(source);
      return `${file.basename}: ${pageCount} pages.`;
    });
  }

  private renderOutputs(): void {
    this.thumbs.unwatch(this.outputsPane);
    this.outputsPane.replaceChildren();
    const top = element(this.outputsPane, "div", undefined, "pww-bar");
    element(top, "h3", "Outputs");
    button(top, "Undo", () => {
      this.draft.undo();
      this.renderOutputs();
    }).disabled = this.busy || !this.draft.canUndo;
    const tabs = element(this.outputsPane, "div", undefined, "pww-bar pww-wrap");
    const create = button(tabs, "+ New PDF", () => this.apply({ pages: [] }));
    create.disabled = this.busy;
    this.dropZone(create, drag => "pages" in drag, drag => this.apply(drag));
    const selected = this.draft.trays.find(tray => tray.id === this.output) ?? this.draft.trays[0];
    this.output = selected?.id;
    let activeTab: HTMLButtonElement | undefined;
    for (const tray of this.draft.trays) {
      const tab = button(tabs, tray.name || "Untitled", () => { this.output = tray.id; this.renderOutputs(); });
      tab.setAttribute("aria-pressed", String(tray === selected));
      this.dropZone(tab, drag => "pages" in drag || drag.tray === tray.id, drag => this.apply(drag, tray.id));
      if (tray === selected) activeTab = tab;
    }
    if (!selected) {
      const empty = element(this.outputsPane, "div", "Drop selected pages here to make a new PDF.", "pww-empty");
      this.dropZone(empty, drag => "pages" in drag, drag => this.apply(drag));
      return;
    }
    this.renderTray(selected, activeTab!);
  }

  private renderTray(tray: Tray, tab: HTMLButtonElement): void {
    const naming = element(this.outputsPane, "div", undefined, "pww-bar pww-wrap");
    const name = element(naming, "input");
    name.type = "text";
    name.value = tray.name;
    name.setAttribute("aria-label", "Output PDF name");
    const folder = button(naming, "Choose folder…", () => this.pickFolder());
    button(naming, "Close tray", () => { this.draft.close(tray.id); this.renderOutputs(); }).disabled = this.busy;
    const tools = element(this.outputsPane, "div", undefined, "pww-bar pww-wrap");
    const save = button(tools, "Save PDF & link to note", () => this.save(tray));
    save.classList.add("mod-cta");
    button(tools, "Preview output", () => this.showPreview(tray.pages, tray.name)).disabled = !tray.pages.length;
    const target = element(this.outputsPane, "div", undefined, "pww-muted pww-path");
    const update = () => {
      save.disabled = true;
      folder.disabled = this.busy;
      name.disabled = this.busy;
      if (this.folder) {
        folder.textContent = `Folder: ${this.folder.isRoot() ? "/" : this.folder.path}`;
        try {
          target.textContent = outputPath(this.folder, name.value);
          save.disabled = this.busy || !tray.pages.length;
        } catch { target.textContent = "Enter a valid output filename."; }
      } else target.textContent = "Choose an existing folder under the document's owner.";
    };
    name.addEventListener("input", () => { tray.name = name.value; tab.textContent = tray.name || "Untitled"; update(); });
    update();
    const grid = element(this.outputsPane, "div", undefined, tray.pages.length ? "pww-grid pww-tray" : "pww-empty");
    if (!tray.pages.length) grid.textContent = "Drop pages from any open source here.";
    const canDrop = (drag: Drag) => "pages" in drag || drag.tray === tray.id;
    this.dropZone(grid, canDrop, drag => this.apply(drag, tray.id));
    tray.pages.forEach((page, index) => {
      const group = element(grid, "div", undefined, "pww-output-page");
      const original = this.sources.get(page.source)?.file.basename ?? page.source;
      this.pageTile(group, page, `${index + 1}. ${original} · p. ${page.number}`, () => this.showPreview(tray.pages, tray.name, index));
      this.draggable(group, () => ({ tray: tray.id, index }));
      this.dropZone(group, canDrop, drag => this.apply(drag, tray.id, index));
      const controls = element(group, "div", undefined, "pww-bar pww-page-controls");
      const shift = (delta: number) => {
        this.draft.move(tray.id, index, index + delta);
        this.renderOutputs();
      };
      iconButton(controls, "←", `Move output page ${index + 1} earlier`, () => shift(-1)).disabled = this.busy || index === 0;
      iconButton(controls, "→", `Move output page ${index + 1} later`, () => shift(2)).disabled = this.busy || index === tray.pages.length - 1;
      iconButton(controls, "×", `Remove output page ${index + 1}`, () => {
        this.draft.remove(tray.id, index);
        this.renderOutputs();
      }).disabled = this.busy;
    });
  }

  private pickFolder(): void {
    if (this.busy) return;
    const folders = this.app.vault.getAllLoadedFiles().filter((item): item is TFolder => item instanceof TFolder && allowedPath(item.path));
    const root = this.app.vault.getRoot();
    if (!folders.includes(root)) folders.unshift(root);
    new VaultPicker(this.app, "Choose an existing folder", folders, folder => folder.isRoot() ? "/" : folder.path, picked => {
      this.folder = picked;
      this.renderOutputs();
    }).open();
  }

  private save(tray: Tray): void {
    if (!this.owner || !this.folder) return;
    const owner = this.owner, folder = this.folder, name = tray.name, pages = [...tray.pages];
    void this.work("Assembling and saving PDF…", async () => {
      const file = await saveAndLink(this.app, owner, folder, name, pages, this.sources);
      return `Saved ${file.path} and linked it in ${owner.path}.`;
    });
  }

  private pageTile(parent: HTMLElement, ref: PageRef, label: string, action: (event: MouseEvent) => void): HTMLButtonElement {
    const tile = button(parent, "", action);
    tile.classList.add("pww-page");
    tile.title = label;
    const image = element(tile, "img");
    image.alt = "";
    image.draggable = false;
    this.thumbs.watch(image, ref);
    element(tile, "span", label);
    return tile;
  }

  private showPreview(pages: PageRef[], title: string, index = 0): void {
    if (!pages.length) return;
    this.preview?.close();
    this.preview = new PagePreview(this.app, this.thumbs, [...pages], title, index);
    this.preview.open();
  }

  private draggable(node: HTMLElement, payload: () => Drag): void {
    node.draggable = true;
    node.addEventListener("dragstart", event => {
      if (this.busy || !event.dataTransfer) { event.preventDefault(); return; }
      this.drag = payload();
      event.dataTransfer.setData(PAGE_DRAG, this.token);
      event.dataTransfer.effectAllowed = "pages" in this.drag ? "copy" : "move";
    });
    node.addEventListener("dragend", () => {
      this.drag = null;
      for (const item of this.outputsPane.querySelectorAll(".pww-drop")) item.classList.remove("pww-drop");
    });
  }

  private dropZone(node: HTMLElement, accepts: (drag: Drag) => boolean, complete: (drag: Drag) => void): void {
    node.addEventListener("dragover", event => {
      if (!this.drag || this.busy || !accepts(this.drag) || !event.dataTransfer?.types.includes(PAGE_DRAG)) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "pages" in this.drag ? "copy" : "move";
      node.classList.add("pww-drop");
    });
    node.addEventListener("dragleave", () => node.classList.remove("pww-drop"));
    node.addEventListener("drop", event => {
      node.classList.remove("pww-drop");
      const payload = this.drag;
      if (!payload || this.busy || !accepts(payload) || event.dataTransfer?.getData(PAGE_DRAG) !== this.token) return;
      event.preventDefault();
      event.stopPropagation();
      this.drag = null;
      complete(payload);
    });
  }

  private apply(drag: Drag, target?: number, before?: number): void {
    if (this.busy) return;
    try {
      if ("pages" in drag) {
        if (target === undefined) target = this.draft.create(drag.pages).id;
        else this.draft.add(target, drag.pages, before);
      } else if (target === drag.tray) {
        const count = this.draft.trays.find(tray => tray.id === target)?.pages.length ?? 0;
        this.draft.move(target, drag.index, before ?? count);
      }
      this.output = target;
      this.renderOutputs();
    } catch (error) { this.message(errorText(error), true); }
  }

  private async work(label: string, run: () => Promise<string>): Promise<void> {
    if (this.busy || this.closed) return;
    this.busy = true;
    this.message(label);
    this.updateSelection();
    this.renderOutputs();
    try {
      const result = await run();
      if (!this.closed) this.message(result);
    } catch (error) {
      if (!this.closed) this.message(errorText(error), true);
    } finally {
      this.busy = false;
      if (!this.closed) { this.updateSelection(); this.renderOutputs(); }
    }
  }

  private message(message: string, error = false): void {
    this.status.textContent = message;
    this.status.classList.toggle("pww-error", error);
  }
}

class PagePreview extends Modal {
  private revision = 0;
  constructor(app: App, private readonly thumbs: Thumbnails, private readonly pages: PageRef[],
              title: string, private index: number) { super(app); this.setTitle(title || "PDF page preview"); }
  onOpen(): void { this.contentEl.classList.add("pww-modal"); this.render(); }
  onClose(): void { this.revision++; this.contentEl.replaceChildren(); }
  private render(): void {
    const active = ++this.revision;
    this.contentEl.replaceChildren();
    const bar = element(this.contentEl, "div", undefined, "pww-bar");
    button(bar, "Previous", () => { this.index--; this.render(); }).disabled = this.index === 0;
    element(bar, "span", `${this.index + 1} / ${this.pages.length}`);
    button(bar, "Next", () => { this.index++; this.render(); }).disabled = this.index === this.pages.length - 1;
    const ref = this.pages[this.index];
    element(this.contentEl, "p", `${ref.source} · page ${ref.number}`, "pww-muted");
    const canvas = element(this.contentEl, "canvas", undefined, "pww-preview");
    void this.thumbs.preview(ref, canvas).catch(() => {
      if (active === this.revision) canvas.replaceWith(this.contentEl.ownerDocument.createTextNode("Preview unavailable."));
    });
  }
}

function element<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text?: string, cls?: string): HTMLElementTagNameMap[K] {
  const child = parent.ownerDocument.createElement(tag);
  if (text !== undefined) child.textContent = text;
  if (cls) child.className = cls;
  parent.appendChild(child);
  return child;
}

function button(parent: HTMLElement, label: string, click: (event: MouseEvent) => void): HTMLButtonElement {
  const item = element(parent, "button", label);
  item.type = "button";
  item.addEventListener("click", click);
  return item;
}

function iconButton(parent: HTMLElement, text: string, label: string, click: () => void): HTMLButtonElement {
  const item = button(parent, text, click);
  item.setAttribute("aria-label", label);
  item.title = label;
  return item;
}

function errorText(error: unknown): string { return error instanceof Error ? error.message : String(error); }
