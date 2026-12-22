import { App, TFile } from "obsidian";
import { pageRuns } from "./assembly";
import { composePDF } from "./compose";
import { outputName } from "./file-policy";
import { folders } from "./folders";
import { canArchive, newReviewTarget, type Check, type Choice, type ReviewResult, type ReviewTarget } from "./scan-review";
import { appendToNote, isPDF, type Source, verifyNote, verifySource } from "./vault-io";

const MAX_EXTRACTS = 12;

export class ReviewWriteError extends Error {}

function sameBytes(a: ArrayBuffer, b: ArrayBuffer): boolean {
  const bytes = new Uint8Array(b);
  return a.byteLength === b.byteLength && new Uint8Array(a).every((byte, i) => byte === bytes[i]);
}

export function reviewOutputs(app: App, choices: readonly Choice[]): Map<Choice, string> {
  const extracts = choices.filter(c => c.action === "extract");
  if (extracts.length > MAX_EXTRACTS) throw new Error(`Stage up to ${MAX_EXTRACTS} extracts per review.`);
  if (extracts.length && !app.vault.getFolderByPath(folders.staging)) throw new Error(`Missing staging folder: ${folders.staging}`);
  const outputPaths = new Map(extracts.map(choice => [choice, `${folders.staging}/${outputName(choice.name ?? "")}`]));
  const normalized = [...outputPaths.values()].map(path => path.normalize("NFC").toLowerCase());
  if (new Set(normalized).size !== normalized.length) throw new Error("Use different names for the extracts.");
  for (const path of outputPaths.values()) if (app.vault.getAbstractFileByPath(path)) throw new Error(`A file already exists at ${path}.`);
  return outputPaths;
}

export function verifyReviewTarget(app: App, target: ReviewTarget): void {
  if ("file" in target) {
    if (target.file.path !== target.path) throw new Error("The review note moved. Choose it again.");
    verifyNote(app, target.file);
  } else {
    if (newReviewTarget(target.title).path !== target.path || !app.vault.getFolderByPath(folders.reviewNotes)) {
      throw new Error(`New review notes must go in the existing folder ${folders.reviewNotes}.`);
    }
    if (app.vault.getAbstractFileByPath(target.path)) throw new Error("A note with that name already exists. Choose it or change the name.");
  }
}

export function verifyArchiveTarget(app: App, notePath: string, source: Source): string {
    const destination = `${folders.archive}/${source.file.name}`;
    const sourceStem = source.file.name;
    if (!canArchive(source.path, notePath)) throw new Error("Only an inbox scan reviewed from an inbox note can be archived here.");
    if (!app.vault.getFolderByPath(folders.archive)) throw new Error(`Missing archive folder: ${folders.archive}`);
    if (app.vault.getAbstractFileByPath(destination)) throw new Error(`The archive already contains ${source.file.name}.`);
    // The review's unambiguous short source links survive the move even when
    // Obsidian is configured not to rewrite links on rename.
    if (outputName(sourceStem) !== sourceStem || app.vault.getFiles().some(file => file !== source.file
      && isPDF(file) && file.name.normalize("NFC").toLowerCase() === sourceStem.normalize("NFC").toLowerCase())
      || app.metadataCache.getFirstLinkpathDest(sourceStem, notePath) !== source.file) {
      throw new Error("The source name cannot be linked unambiguously after a move. Review without archiving.");
    }
    return destination;
}

export async function applyReview(app: App, target: ReviewTarget, source: Source, choices: readonly Choice[],
                                  validate: Check, archive: boolean,
                                  ocr?: (bytes: ArrayBuffer) => Promise<ArrayBuffer>, progress?: (message: string) => void): Promise<ReviewResult> {
  const sorted = [...choices].sort((a, b) => a.group.pages[0] - b.group.pages[0]);
  const pages = sorted.flatMap(({ group }) => group.pages).sort((a, b) => a - b);
  if (pages.length !== source.pageCount || pages.some((page, i) => page !== i + 1)) {
    throw new Error("Account for every source page before applying.");
  }
  const outputPaths = reviewOutputs(app, sorted);
  const destination = archive ? verifyArchiveTarget(app, target.path, source) : null;
  if (archive && !sorted.some(choice => choice.action !== "review")) throw new Error("Apply at least one link or extract before archiving.");
  function preflight() {
    verifyReviewTarget(app, target);
    verifySource(app, source);
    validate();
    reviewOutputs(app, sorted);
    if (archive) verifyArchiveTarget(app, target.path, source);
  }
  preflight();
  const sourceBytes = new Map([[source.path, source.bytes]]);
  const bytesByChoice = new Map<Choice, ArrayBuffer>();
  let bytesPrepared = 0;
  for (const [choice, path] of outputPaths) {
    const raw = await composePDF(sourceBytes, choice.group.pages.map(number => ({ source: source.path, number })));
    if (ocr) progress?.(`Making ${path.split("/").at(-1)} searchable…`);
    try {
      const ready = ocr ? await ocr(raw) : raw;
      bytesPrepared += ready.byteLength;
      if (bytesPrepared > 100 * 1024 * 1024) throw new Error("A review can prepare up to 100 MB of extracts.");
      bytesByChoice.set(choice, ready);
    } catch (error) {
      throw new Error(`${error instanceof Error ? error.message : String(error)} Nothing was written. Go back to change the group or turn off searchable extracts.`);
    }
  }
  if (!sameBytes(source.bytes, await app.vault.readBinary(source.file))) throw new Error("Source bytes changed. Reopen and analyze it again.");
  preflight();

  const sourceStem = source.file.name;
  const added: TFile[] = [];
  let createdNote: TFile | undefined;
  let wroteReceipt = false;
  try {
    progress?.("Writing the review and verified copies…");
    const category = folders.reviewCategory ? `categories:\n  - "${folders.reviewCategory}"\n` : "";
    const note = "file" in target ? target.file : await app.vault.create(target.path,
      `---\ntype: document\nsummary: "Page review for a mixed scan."\n${category}---\n\n# ${target.title}\n`);
    if (!("file" in target)) createdNote = note;
    const lines: string[] = [];
    for (const choice of sorted) {
      const { group, action } = choice;
      const from = pageRuns(group.pages.map(number => ({ source: source.path, number }))).map(({ first, last }) => {
        const label = first === last ? `source p. ${first}` : `source pp. ${first}–${last}`;
        return archive ? `[[${sourceStem}#page=${first}|${label}]]`
          : app.fileManager.generateMarkdownLink(source.file, note.path, `#page=${first}`, label);
      }).join("; ");
      if (action === "review") { lines.push(`- Needs review — ${from}.`); continue; }
      if (action === "link") {
        const match = group.match;
        const target = match && app.vault.getFileByPath(match.path);
        if (!match || !isPDF(target)) throw new Error("The selected match is no longer available.");
        const title = target.basename.replace(/[\r\n\[\]|]/gu, " ");
        const links = pageRuns(match.pages.map(number => ({ source: match.path, number }))).map(({ first, last }) =>
          app.fileManager.generateMarkdownLink(target, note.path, `#page=${first}`, `${title}, ${first === last ? `p. ${first}` : `pp. ${first}–${last}`}`));
        lines.push(`- Existing: ${links.join("; ")} — ${from}.`);
        continue;
      }
      if (action !== "extract" || group.match) throw new Error("Review or link an existing match instead of copying it.");
      const path = outputPaths.get(choice)!;
      if (app.vault.getAbstractFileByPath(path)) throw new Error(`A file already exists at ${path}.`);
      const bytes = bytesByChoice.get(choice)!;
      const file = await app.vault.createBinary(path, bytes);
      added.push(file);
      if (app.vault.getFileByPath(path) !== file || !sameBytes(bytes, await app.vault.readBinary(file))) {
        throw new Error(`Could not verify ${path}.`);
      }
      lines.push(`- Staged: ${app.fileManager.generateMarkdownLink(file, note.path)} — ${from}.`);
    }
    verifySource(app, source);
    validate();
    const title = source.file.basename.replace(/[\r\n\[\]|]/gu, " ");
    const receipt = `## Scan review: ${title}\n\n${lines.join("\n")}`;
    await appendToNote(app, note, receipt);
    wroteReceipt = true;

    // An editor update is asynchronous; verify the saved receipt, not just the open editor.
    let written = false;
    for (let attempt = 0; attempt < 50; attempt++) {
      verifyNote(app, note);
      if ((await app.vault.read(note)).replace(/\r\n/g, "\n").includes(receipt)) { written = true; break; }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (!written) throw new Error("Could not verify the review note on disk; the source was not moved.");
    if (!destination) return { note, outputs: added, message: `Recorded ${sorted.length} choices. The original stayed in place.` };
    verifySource(app, source);
    validate();
    if (app.vault.getAbstractFileByPath(destination)) throw new Error("An archive file appeared at the destination; the source was not moved.");
    await app.fileManager.renameFile(source.file, destination);
    const archived = app.vault.getFileByPath(destination);
    if (archived !== source.file || app.vault.getFileByPath(source.path) || !sameBytes(source.bytes, await app.vault.readBinary(archived))) {
      throw new Error(`Verify the archived original at ${destination}. Do not rerun the outputs.`);
    }
    const until = Date.now() + 3000;
    while (app.metadataCache.getFirstLinkpathDest(sourceStem, note.path) !== archived && Date.now() < until) {
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    if (app.metadataCache.getFirstLinkpathDest(sourceStem, note.path) !== archived) {
      throw new Error(`Archived ${destination}, but Obsidian could not yet verify the source links. Check the review before proceeding.`);
    }
    return { note, outputs: added, archive: archived, message: `Recorded ${sorted.length} choices and archived the unchanged source.` };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const paths = [createdNote?.path, ...added.map(file => file.path)].filter(Boolean);
    if (paths.length || wroteReceipt) throw new ReviewWriteError(`${detail}${paths.length ? ` Already created: ${paths.join(", ")}.` : ""} Check the review before retrying.`);
    throw error;
  }
}
