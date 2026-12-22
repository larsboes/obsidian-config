export type PageRef = Readonly<{ source: string; number: number }>;
export type Tray = { id: number; name: string; pages: PageRef[] };
export type PageRun = { source: string; first: number; last: number };
export const MAX_PAGES = 250;

export class Assembly {
  trays: Tray[] = [];
  private history: Tray[][] = [];
  private nextID = 1;

  get canUndo(): boolean { return this.history.length > 0; }

  create(pages: PageRef[] = []): Tray {
    if (pages.length > MAX_PAGES) throw new Error(`Keep each output to ${MAX_PAGES} pages or fewer.`);
    this.checkpoint();
    const id = this.nextID++;
    const tray = { id, name: `New PDF ${id}`, pages: [...pages] };
    this.trays.push(tray);
    return tray;
  }

  add(id: number, pages: PageRef[], before?: number): void {
    const tray = this.get(id);
    if (pages.length === 0) return;
    if (tray.pages.length + pages.length > MAX_PAGES) throw new Error(`Keep each output to ${MAX_PAGES} pages or fewer.`);
    this.checkpoint();
    tray.pages.splice(before ?? tray.pages.length, 0, ...pages);
  }

  move(id: number, from: number, insertion: number): void {
    const tray = this.get(id);
    if (from < 0 || from >= tray.pages.length || insertion < 0 || insertion > tray.pages.length) return;
    if (insertion === from || insertion === from + 1) return;
    this.checkpoint();
    const [page] = tray.pages.splice(from, 1);
    tray.pages.splice(insertion > from ? insertion - 1 : insertion, 0, page);
  }

  remove(id: number, index: number): void {
    const tray = this.get(id);
    if (index < 0 || index >= tray.pages.length) return;
    this.checkpoint();
    tray.pages.splice(index, 1);
  }

  close(id: number): void {
    this.checkpoint();
    this.trays = this.trays.filter(tray => tray.id !== id);
  }

  undo(): void {
    const previous = this.history.pop();
    if (!previous) return;
    // Undo page changes without undoing a more recent edit to the name field.
    const names = new Map(this.trays.map(tray => [tray.id, tray.name]));
    this.trays = previous.map(tray => ({ ...tray, name: names.get(tray.id) ?? tray.name }));
  }

  private get(id: number): Tray {
    const tray = this.trays.find(item => item.id === id);
    if (!tray) throw new Error("That output tray is no longer open.");
    return tray;
  }

  private checkpoint(): void {
    this.history.push(this.trays.map(tray => ({ ...tray, pages: [...tray.pages] })));
    if (this.history.length > 40) this.history.shift();
  }
}

export function pageRuns(pages: readonly PageRef[]): PageRun[] {
  const runs: PageRun[] = [];
  for (const page of pages) {
    const previous = runs.at(-1);
    if (previous?.source === page.source && previous.last + 1 === page.number) previous.last = page.number;
    else runs.push({ source: page.source, first: page.number, last: page.number });
  }
  return runs;
}

export function selectedPages(selected: ReadonlySet<number>, page: number, anchor: number | null, extend: boolean, toggle: boolean): Set<number> {
  if (extend && anchor !== null) {
    const first = Math.min(anchor, page);
    const last = Math.max(anchor, page);
    return new Set(Array.from({ length: last - first + 1 }, (_, index) => first + index));
  }
  if (toggle) {
    const next = new Set(selected);
    if (!next.delete(page)) next.add(page);
    return next;
  }
  return new Set([page]);
}
