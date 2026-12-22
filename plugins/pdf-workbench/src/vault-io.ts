import { App, MarkdownView, parseLinktext, TFile, TFolder } from "obsidian";
import { pageRuns, type PageRef } from "./assembly";
import { composePDF } from "./compose";
import { allowedPath, appendLine, outputName } from "./file-policy";

export const MAX_BYTES = 80 * 1024 * 1024;
export type Source = {
  file: TFile;
  path: string;
  mtime: number;
  size: number;
  bytes: ArrayBuffer;
  pageCount: number;
};

export function isPDF(file: unknown): file is TFile {
  return file instanceof TFile && file.extension.toLowerCase() === "pdf" && allowedPath(file.path);
}

export function isNote(file: unknown): file is TFile {
  return file instanceof TFile && file.extension.toLowerCase() === "md" && allowedPath(file.path);
}

export function linkedPDFs(app: App, note: TFile): TFile[] {
  const cache = app.metadataCache.getFileCache(note);
  if (!cache) return [];
  const links = [...(cache.links ?? []), ...(cache.embeds ?? []), ...(cache.frontmatterLinks ?? [])];
  const files = new Map<string, TFile>();
  for (const item of links) {
    const path = parseLinktext(item.link).path;
    if (!path || path.startsWith("//") || /^[a-z][a-z\d+.-]*:/iu.test(path)) continue;
    const file = app.metadataCache.getFirstLinkpathDest(path, note.path);
    if (isPDF(file)) files.set(file.path, file);
  }
  return [...files.values()];
}

export function verifySource(app: App, source: Pick<Source, "file" | "path" | "mtime" | "size">): void {
  const file = app.vault.getFileByPath(source.path);
  if (file !== source.file || !isPDF(file) || file.stat.mtime !== source.mtime || file.stat.size !== source.size) {
    throw new Error(`The source changed: ${source.path}. Reopen the workbench to use its current pages.`);
  }
}

export async function loadSource(app: App, file: TFile, availableBytes: number): Promise<Omit<Source, "pageCount">> {
  if (!isPDF(file)) throw new Error("This PDF is outside the workbench's allowed scope.");
  const source = { file, path: file.path, mtime: file.stat.mtime, size: file.stat.size };
  if (source.size > availableBytes) throw new Error("The workbench holds up to 80 MB across all open PDFs.");
  const bytes = await app.vault.readBinary(file);
  if (bytes.byteLength > availableBytes) throw new Error("The workbench holds up to 80 MB across all open PDFs.");
  verifySource(app, source);
  return { ...source, bytes };
}

export function verifyNote(app: App, note: TFile): void {
  if (!isNote(note) || app.vault.getFileByPath(note.path) !== note) {
    throw new Error("The destination note is no longer available in this workbench.");
  }
}

export async function appendToNote(app: App, note: TFile, line: string): Promise<void> {
  verifyNote(app, note);
  // Use an open editor's current buffer rather than overwriting unsaved edits on disk.
  const view = app.workspace.getLeavesOfType("markdown").map(leaf => leaf.view)
    .find(leaf => leaf instanceof MarkdownView && leaf.file === note && leaf.getMode() === "source");
  if (view instanceof MarkdownView) {
    const editor = view.editor;
    const before = editor.getValue();
    const suffix = appendLine(before, line).slice(before.length);
    if (suffix) {
      const last = editor.lastLine();
      editor.replaceRange(suffix, { line: last, ch: editor.getLine(last).length });
    }
  } else {
    await app.vault.process(note, text => appendLine(text, line));
  }
}

function citation(app: App, note: TFile, source: TFile, first: number, last: number): string {
  const name = source.basename.replace(/[\r\n\[\]|]/gu, " ");
  const span = first === last ? `p. ${first}` : `pp. ${first}–${last}`;
  return app.fileManager.generateMarkdownLink(source, note.path, `#page=${first}`, `${name}, ${span}`);
}

export async function linkPage(app: App, note: TFile, source: Source, page: number): Promise<void> {
  verifySource(app, source);
  if (page < 1 || page > source.pageCount) throw new Error("The selected page no longer exists.");
  await appendToNote(app, note, `- ${citation(app, note, source.file, page, page)}`);
}

export function outputPath(folder: TFolder, name: string): string {
  const path = folder.isRoot() ? outputName(name) : `${folder.path}/${outputName(name)}`;
  if (!allowedPath(path)) throw new Error("Choose an allowed vault folder for the result.");
  return path;
}

export async function saveAndLink(app: App, note: TFile, folder: TFolder, name: string,
                                  pages: readonly PageRef[], sources: ReadonlyMap<string, Source>): Promise<TFile> {
  const path = outputPath(folder, name);
  const sourceBytes = new Map<string, ArrayBuffer>();
  const used = new Map<string, Source>();
  for (const { source } of pages) {
    if (used.has(source)) continue;
    const item = sources.get(source);
    if (!item) throw new Error("A source PDF is no longer open.");
    used.set(source, item);
    sourceBytes.set(source, item.bytes);
  }
  const check = () => {
    verifyNote(app, note);
    for (const source of used.values()) verifySource(app, source);
    const current = folder.isRoot() ? app.vault.getRoot() : app.vault.getFolderByPath(folder.path);
    if (current !== folder || outputPath(folder, name) !== path) throw new Error("The selected folder moved or no longer exists.");
    if (app.vault.getAbstractFileByPath(path)) throw new Error(`A file already exists at ${path}. Give the new PDF another name.`);
  };
  check();
  const bytes = await composePDF(sourceBytes, pages);
  check();
  const citations = pageRuns(pages).map(run => citation(app, note, used.get(run.source)!.file, run.first, run.last));
  const file = await app.vault.createBinary(path, bytes);
  try {
    for (const source of used.values()) verifySource(app, source);
    const link = app.fileManager.generateMarkdownLink(file, note.path);
    await appendToNote(app, note, `- ${link} — from ${citations.join("; ")}.`);
  } catch {
    throw new Error(`Saved ${path}, but could not add its link to ${note.path}. Link the existing copy; do not export it again.`);
  }
  return file;
}
