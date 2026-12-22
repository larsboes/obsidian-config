import { App, FileSystemAdapter, TFile } from "obsidian";
import { allowedPath, outputName } from "./file-policy";
import { folders } from "./folders";
import { isPDF, type Source, verifySource } from "./vault-io";

export type Match = { path: string; pages: number[]; exact: boolean };
export type Group = { pages: number[]; evidence: string; match?: Match };
export type Plan = { pages: number; checked: number; skipped: number; copies: string[]; groups: Group[]; model: string };
export type Choice = { group: Group; action: "review" | "link" | "extract"; name?: string };
export type Check = () => void;
export type ReviewTarget = { path: string; file: TFile } | { path: string; title: string };
export type ReviewResult = { message: string; note: TFile; outputs: TFile[]; archive?: TFile };

// Resolve Node only on the native paths. Manual assembly is browser-testable.
declare const require: (name: "node:child_process") => {
  execFile(binary: string, args: string[], options: {
    timeout: number; maxBuffer: number; encoding: "utf8" | "buffer"; signal?: AbortSignal;
  }, done: (error: (Error & { code?: string | number }) | null, stdout: string | Uint8Array, stderr: string | Uint8Array) => void): {
    stdin: { on(event: "error", handler: (error: Error) => void): void; end(input: string | Uint8Array): void } | null;
  };
};

export function nativeHelper(app: App, pluginFolder: string, input: string | Uint8Array, signal?: AbortSignal,
                             mode: "scan" | "pages" = "scan"): Promise<string | Uint8Array> {
  if (!(app.vault.adapter instanceof FileSystemAdapter)) throw new Error("Scan review needs the local macOS vault adapter.");
  const binary = app.vault.adapter.getFullPath(`${pluginFolder}/vault-scan`);
  // An indirect load prevents browser-target bundling from stubbing the Node built-in.
  const load = require;
  const { execFile } = load("node:child_process");
  const ocr = typeof input !== "string";
  return new Promise((resolve, reject) => {
    const args = ocr ? ["--searchable"] : mode === "pages" ? ["--pages"] : [];
    const child = execFile(binary, args, {
      timeout: 180_000, maxBuffer: ocr ? 100 * 1024 * 1024 : 512 * 1024, encoding: ocr ? "buffer" : "utf8", signal,
    }, (error, stdout, stderr) => {
      if (!error) resolve(stdout);
      else if (error.code === "ENOENT") reject(new Error("The macOS scan helper is not installed. See Scan helper in the PDF Workbench README."));
      else {
        const detail = typeof stderr === "string" ? stderr : new TextDecoder().decode(stderr);
        reject(new Error(detail.trim().slice(0, 300) || "Local PDF processing stopped or timed out."));
      }
    });
    child.stdin?.on("error", reject);
    child.stdin?.end(input);
  });
}

export async function searchableExtract(app: App, pluginFolder: string, bytes: ArrayBuffer): Promise<ArrayBuffer> {
  const output = await nativeHelper(app, pluginFolder, new Uint8Array(bytes));
  if (typeof output === "string" || output.byteLength < 5) throw new Error("The helper did not return a PDF.");
  return Uint8Array.from(output).buffer;
}

function reviewCandidates(app: App, source: Source, comparison: readonly TFile[]): TFile[] {
  const sameFolder = source.path.slice(0, source.path.lastIndexOf("/") + 1);
  const rest = app.vault.getFiles().filter(isPDF).filter(file => file !== source.file
    && (!folders.search.length || folders.search.some(root => file.path.startsWith(`${root}/`))));
  const priority = (file: TFile) => file.path.startsWith(sameFolder) ? 0 : file.path.startsWith(`${folders.inbox}/`) ? 1 : 2;
  return [...new Set([...comparison, ...rest.sort((a, b) => priority(a) - priority(b) || a.path.localeCompare(b.path))])].slice(0, 3500);
}

function validatePlan(plan: Plan, pageCount: number, admitted: ReadonlySet<string>): void {
  const pages = plan.groups.flatMap(group => group.pages).sort((a, b) => a - b);
  if (plan.pages !== pageCount || pages.length !== pageCount || pages.some((n, i) => n !== i + 1)) {
    throw new Error("Analysis did not account for every source page.");
  }
  if (plan.groups.some(group => !group.pages.length || !group.evidence || (group.match && (
    !allowedPath(group.match.path) || !admitted.has(group.match.path) || group.match.pages.length !== group.pages.length
    || group.match.pages.some(page => !Number.isSafeInteger(page) || page < 1))))) {
    throw new Error("Analysis returned an invalid comparison.");
  }
}

export async function analyzeScan(app: App, pluginFolder: string, source: Source, comparison: readonly TFile[],
                                  useModel: boolean, signal: AbortSignal): Promise<{ plan: Plan; check: Check }> {
  verifySource(app, source);
  if (!(app.vault.adapter instanceof FileSystemAdapter)) throw new Error("Scan review needs the local macOS vault adapter.");
  const comparisonFiles = [...new Set(comparison)].filter(isPDF).filter(file => file !== source.file).slice(0, 8);
  const files = reviewCandidates(app, source, comparisonFiles);
  const admitted = new Map(files.map(file => [file.path, { file, path: file.path, mtime: file.stat.mtime, size: file.stat.size }]));
  const request = JSON.stringify({ root: app.vault.adapter.getBasePath(), source: source.path, candidates: files.map(f => f.path),
    compare: comparisonFiles.map(f => f.path), useModel });
  const result = await nativeHelper(app, pluginFolder, request, signal);
  if (typeof result !== "string") throw new Error("The helper did not return a scan review.");
  const plan = JSON.parse(result) as Plan;
  validatePlan(plan, source.pageCount, new Set(admitted.keys()));
  const check = () => {
    verifySource(app, source);
    for (const { match } of plan.groups) if (match) verifySource(app, admitted.get(match.path)!);
  };
  check();
  return { plan, check };
}

export function pageLabel(pages: readonly number[]): string {
  return pages.length > 1 && pages.every((n, i) => n === pages[0] + i) ? `${pages[0]}–${pages.at(-1)}` : pages.join(", ");
}

export function newReviewTarget(title: string): ReviewTarget {
  const stem = outputName(title.replace(/\.md$/iu, "")).slice(0, -4);
  return { title: stem, path: `${folders.reviewNotes}/${stem}.md` };
}

export function canArchive(source: string, note: string): boolean {
  return source.startsWith(`${folders.inbox}/`) && note.startsWith(`${folders.reviewNotes}/`);
}
