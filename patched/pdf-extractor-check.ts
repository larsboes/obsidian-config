// Exercise the compiled plugin with a private temporary cache, not a vault.
import { afterAll, expect, mock, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const root = realpathSync(mkdtempSync(join(tmpdir(), "pdf-cache-")));
afterAll(() => rmSync(root, { force: true, recursive: true }));
class FileSystemAdapter {
  getBasePath() { return root; }
}
mock.module("obsidian", () => ({ FileSystemAdapter, Plugin: class {} }));
mock.module("node:os", () => ({ homedir: () => root }));
const Plugin = require("./main.js").default;
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

test("only current, allowed and intact cached PDF pages are searchable", async () => {
  const cache = join(root, "Library/Caches/jobs");
  const folder = join(cache, "a".repeat(64));
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  mkdirSync(join(root, "Scans"));
  const file = { path: "Scans/Test.PDF" };
  const path = join(root, file.path);
  writeFileSync(path, "input");
  symlinkSync("Test.PDF", join(root, "Scans/Link.pdf"));
  const stat = statSync(path, { bigint: true });
  const doc = JSON.stringify({ source: pathToFileURL(path).href, pages: [
    { number: 1, blocks: [] },
    { number: 2, blocks: [{ text: "Invoice" }, { rows: [["Paid", "12"]] }] },
  ] });
  const marker = {
    version: 1, path: hash(path), expires: Date.now() / 1000 + 300,
    stamp: [stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].map(String), reading: hash(doc),
  };
  const reading = join(folder, "reading.json");
  const locator = join(folder, "search.json");
  writeFileSync(reading, doc, { mode: 0o600 });
  const reader = new Plugin();
  reader.app = {
    vault: { adapter: new FileSystemAdapter(), getAbstractFileByPath: () => file },
    metadataCache: { isUserIgnored: (p: string) => p.startsWith("Scans/Ignore/") },
  };
  expect(reader.api.canFileBeExtracted(file.path)).toBe(false);
  reader.loadData = async () => ({ folders: ["Scans"], cache: "jobs" });
  writeFileSync(locator, JSON.stringify({ ...marker, expires: 0 }), { mode: 0o600 });
  await reader.onload();
  expect(await reader.api.extractText(file)).toBe("");
  for (const p of ["Scans2/Test.pdf", "Scans/Ignore/Test.pdf", "Scans/../Test.pdf", "Scans/Test.jpg"]) {
    expect(reader.api.canFileBeExtracted(p)).toBe(false);
  }
  writeFileSync(locator, JSON.stringify(marker));
  await reader.onload();
  expect(await reader.api.extractText({ path: "Scans/Link.pdf" })).toBe("");
  for (let n = 0; n < 2; n++) expect(await reader.api.extractText(file)).toBe("# Page 2^page=2\nInvoice\nPaid 12");
  expect(reader.totals.hits).toBe(2);
  writeFileSync(reading, "{}");
  expect(await reader.api.extractText(file)).toBe("");
  expect(reader.totals.invalid).toBe(1);
  writeFileSync(reading, doc);
  writeFileSync(path, "changed");
  expect(await reader.api.isInCache(file)).toBe(false);
  expect(await reader.api.extractText(file)).toBe("");
  reader.onunload();
  expect(reader.api.canFileBeExtracted(file.path)).toBe(false);
});
