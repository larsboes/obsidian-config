import { expect, test } from "bun:test";
import { PDFDocument } from "@cantoo/pdf-lib";
import { samplePDF } from "./fixtures";
import { Assembly, pageRuns, selectedPages } from "../src/assembly";
import { composePDF } from "../src/compose";
import { allowedPath, appendLine, outputName } from "../src/file-policy";

const packet = (n: number) => ({ source: "Packet.pdf", number: n });
const receipt = { source: "Receipt.pdf", number: 1 };

test("range selection, trays, reorder and undo retain source page identity", () => {
  let selection = selectedPages(new Set(), 2, null, false, false);
  selection = selectedPages(selection, 4, 2, true, false);
  selection = selectedPages(selection, 4, 2, false, true);
  expect([...selection]).toEqual([2, 3]);
  const draft = new Assembly();
  const first = draft.create([...selection].map(packet));
  const second = draft.create([packet(4)]);
  draft.add(first.id, [receipt]);
  draft.move(first.id, 2, 0);
  expect(first.pages).toEqual([receipt, packet(2), packet(3)]);
  expect(second.pages).toEqual([packet(4)]);
  draft.remove(first.id, 1);
  first.name = "Travel evidence";
  draft.undo();
  expect(draft.trays[0].pages).toEqual([receipt, packet(2), packet(3)]);
  expect(draft.trays[0].name).toBe("Travel evidence");
  draft.close(first.id);
  draft.undo();
  expect(draft.trays.map(tray => tray.name)).toEqual(["Travel evidence", "New PDF 2"]);
});

test("page ranges cite contiguous forward runs in output order", () => {
  expect(pageRuns([packet(2), packet(3), receipt, packet(1), packet(3), packet(3)])).toEqual([
    { source: "Packet.pdf", first: 2, last: 3 },
    { source: "Receipt.pdf", first: 1, last: 1 },
    { source: "Packet.pdf", first: 1, last: 1 },
    { source: "Packet.pdf", first: 3, last: 3 },
    { source: "Packet.pdf", first: 3, last: 3 },
  ]);
});

test("composes a new PDF in arbitrary page order without changing the originals", async () => {
  const first = await samplePDF([200, 240, 280], "Packet page");
  const second = await samplePDF([320], "Receipt");
  const copyOfFirst = first.slice(0), copyOfSecond = second.slice(0);
  const sources = new Map([["Packet.pdf", first], ["Receipt.pdf", second]]);
  const bytes = await composePDF(sources, [packet(2), receipt, packet(3), packet(2)]);
  const output = await PDFDocument.load(bytes);
  expect(output.getPages().map(page => page.getWidth())).toEqual([240, 320, 280, 240]);
  expect(output.getPages().map(page => page.getRotation().angle)).toEqual([0, 0, 90, 0]);
  expect(first).toEqual(copyOfFirst);
  expect(second).toEqual(copyOfSecond);
  await expect(composePDF(sources, [packet(4)])).rejects.toThrow("no longer exists");
  await expect(composePDF(sources, [packet(0)])).rejects.toThrow("Invalid source page number");
});

test("scope and filenames exclude restricted paths and accidental overwrites across folders", () => {
  for (const path of ["Areas/IDENTITY/Test.pdf", "Identity", "Notes/_Credentials/T.pdf", "Notes/Credentials/T.pdf",
    "Notes/Import/Identity/Test.pdf", "Projects/_private/file.pdf", "Areas/Travel/../Identity/test.pdf",
    "Projects/.git/test", "/Areas/Travel/Test.pdf", "Areas\\Travel\\Test.pdf"]) {
    expect(allowedPath(path)).toBe(false);
  }
  expect(allowedPath("Projects/Example/Documents/2026")).toBe(true);
  expect(allowedPath("Areas/Identity FAQ.md")).toBe(true);
  expect(outputName("  Evidence.pdf ")).toBe("Evidence.pdf");
  for (const name of ["", "../out", "note|alias", "a#4", "out\nnext", ".hidden"]) {
    expect(() => outputName(name)).toThrow();
  }
  const line = "- [[Evidence.pdf]]";
  const before = "# Heading\r\nUntouched edits\r\n";
  expect(appendLine(before, line)).toBe(`${before}\r\n${line}\r\n`);
  expect(appendLine(appendLine(before, line), line)).toBe(appendLine(before, line));
});
