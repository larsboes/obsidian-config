// Run from build.sh after bundling the desktop extractor. Never load a real vault.
import { afterEach, expect, mock, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = realpathSync(mkdtempSync(join(tmpdir(), "pdf-reader-")));
class FileSystemAdapter {
  getBasePath() { return root; }
}
mock.module("obsidian", () => ({
  FileSystemAdapter,
  Plugin: class {},
  Notice: class {},
}));
const Plugin = require("./main.js").default;
afterEach(() => rmSync(root, { force: true, recursive: true }));

test("only admitted PDF pages reach the helper and its page markers survive", async () => {
  const folder = join(root, ".obsidian/plugins/text-extractor-lb");
  mkdirSync(folder, { recursive: true });
  mkdirSync(join(root, "Scans"));
  const file = { path: "Scans/Test.PDF" };
  writeFileSync(join(root, file.path), "input");
  symlinkSync("Test.PDF", join(root, "Scans/Link.pdf"));
  const document = { pages: [
    { number: 1, blocks: [] },
    { number: 2, blocks: [{ text: "Invoice", method: "embedded" },
      { rows: [["Paid", "12"]], method: "vision" }] },
  ] };
  writeFileSync(join(folder, "vault-read"), `#!/bin/sh
test "$1" = --json || exit 1
printf '%s' '${JSON.stringify({ document })}'
`, { mode: 0o700 });
  const reader = new Plugin();
  reader.app = {
    vault: { adapter: new FileSystemAdapter(), configDir: ".obsidian", getAbstractFileByPath: () => file },
    metadataCache: { isUserIgnored: (p: string) => p.startsWith("Scans/Ignore/") },
  };
  reader.manifest = { id: "text-extractor-lb" };
  expect(reader.api.canFileBeExtracted(file.path)).toBe(false);
  reader.loadData = async () => ({ folders: ["Scans"] });
  await reader.onload();
  for (const path of ["Scans2/Test.pdf", "Scans/Ignore/Test.pdf", "Scans/../Test.pdf", "Scans/Test.jpg"]) {
    expect(reader.api.canFileBeExtracted(path)).toBe(false);
  }
  expect(await reader.api.extractText({ path: "Scans/Link.pdf" })).toBe("");
  expect(await reader.api.extractText(file)).toBe("# Page 2^page=2\nInvoice\nPaid 12");
  expect(reader.totals).toMatchObject({ read: 1, failed: 0, pages: 2, vision: 1 });
  expect(await reader.api.isInCache(file)).toBe(false);
  reader.onunload();
  expect(await reader.api.extractText(file)).toBe("");
});
