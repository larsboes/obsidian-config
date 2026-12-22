import assert from "node:assert/strict";
import { PDFDocument } from "@cantoo/pdf-lib";
import { chromium } from "playwright";
import { samplePDF } from "./fixtures";

const asset = (path: string) => Bun.file(new URL(path, import.meta.url));
const packet = await samplePDF([200, 240, 280], "Packet page");
const receipt = await samplePDF([320], "Receipt");
const server = Bun.serve({
  hostname: "127.0.0.1", port: 0,
  fetch(request) {
    const headers = { "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; worker-src blob:; img-src 'self' blob:; font-src 'self' blob:; style-src 'self' 'unsafe-inline'" };
    switch (new URL(request.url).pathname) {
      case "/": return new Response(asset("./host.html"), { headers: { ...headers, "Content-Type": "text/html" } });
      case "/styles.css": return new Response(asset("../styles.css"));
      case "/main.js": return new Response(asset("../dist/main.js"));
      case "/packet.pdf": return new Response(packet, { headers: { "Content-Type": "application/pdf" } });
      case "/receipt.pdf": return new Response(receipt, { headers: { "Content-Type": "application/pdf" } });
      default: return new Response(null, { status: 404 });
    }
  },
});

try {
  const browser = await chromium.launch({ chromiumSandbox: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1100, height: 850 } });
    const unexpected: string[] = [];
    await context.route("**/*", route => {
      if (new URL(route.request().url()).origin === server.url.origin) return route.continue();
      unexpected.push(route.request().url());
      return route.abort();
    });
    const page = await context.newPage();
    const runtimeErrors: string[] = [];
    page.on("pageerror", error => runtimeErrors.push(error.message));
    page.setDefaultTimeout(8000);
    await page.goto(server.url.toString());
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const source = (n: number) => page.locator(`[data-source-page='${n}']`);
    const cards = () => page.locator(".pww-output-page");

    // Start from a note, and never offer its gated test link as a source.
    await button("Packet").click();
    await page.waitForFunction(() => document.querySelector<HTMLImageElement>("[data-source-page='1'] img")?.naturalWidth);
    assert.equal(await button("Gated").count(), 0);
    await source(2).click();
    await source(3).click({ modifiers: ["Shift"] });
    await source(2).dragTo(button("+ New PDF"));
    assert.equal(await cards().count(), 2);
    await page.getByLabel("Output PDF name").fill("Travel evidence");

    await button("Receipt").click();
    await source(1).dragTo(button("Travel evidence"));
    assert.match(await cards().nth(2).innerText(), /Receipt · p\. 1/u);
    await cards().nth(2).dragTo(cards().first());
    assert.match(await cards().first().innerText(), /Receipt · p\. 1/u);
    await button("Undo").click();
    assert.match(await cards().first().innerText(), /Packet · p\. 2/u);

    await button("Preview output").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText("1 / 3", { exact: true }).waitFor();
    await page.waitForFunction(() => (document.querySelector<HTMLCanvasElement>(".mock-modal canvas")?.width ?? 0) > 300);
    await button("Close modal").click();
    await button("Link selected page").click();
    await page.getByRole("status").getByText(/Linked Receipt, page 1/u).waitFor();

    await button("Choose folder…").click();
    assert.equal(await button("Areas/Identity").count(), 0);
    await button("Projects/Trial/Documents/2026").click();
    await button("Save PDF & link to note").click();
    await page.getByRole("status").getByText(/Saved .*Travel evidence\.pdf/u).waitFor();
    const fixture = await page.evaluate(() => (window as any).fixture as { note: string; outputs: Record<string, number[]>; reads: string[] });
    const exportPath = "Projects/Trial/Documents/2026/Travel evidence.pdf";
    assert.equal(Object.keys(fixture.outputs).length, 1);
    const binary = await PDFDocument.load(Uint8Array.from(fixture.outputs[exportPath]));
    assert.deepEqual(binary.getPages().map(page => page.getWidth()), [240, 280, 320]);
    assert.match(fixture.note, /# Demo note\nUnsaved text in the editor\./u);
    assert.ok(fixture.note.includes(`[[${exportPath}]] — from [[Projects/Trial/Documents/Packet.pdf#page=2|Packet, pp. 2–3]]; [[Projects/Trial/Documents/Receipt.pdf#page=1|Receipt, p. 1]].`));
    assert.deepEqual(fixture.reads, ["Projects/Trial/Documents/Packet.pdf", "Projects/Trial/Documents/Receipt.pdf"]);

    // Save is no-clobber, and a changed source invalidates an open draft.
    await button("Save PDF & link to note").click();
    await page.getByRole("status").getByText(/A file already exists/u).waitFor();
    await page.evaluate(() => (window as any).fixture.changeSource());
    await page.getByLabel("Output PDF name").fill("Do not save");
    await button("Save PDF & link to note").click();
    await page.getByRole("status").getByText(/The source changed/u).waitFor();
    assert.equal(await page.evaluate(() => Object.keys((window as any).fixture.outputs).length), 1);

    await page.evaluate(() => (window as any).fixture.closeEditor());
    await source(1).dragTo(button("+ New PDF"));
    await page.getByLabel("Output PDF name").fill("Receipt extract");
    await button("Save PDF & link to note").click();
    await page.getByRole("status").getByText(/Saved .*Receipt extract\.pdf/u).waitFor();
    const savedNote: string = await page.evaluate(() => (window as any).fixture.note);
    assert.ok(savedNote.includes("[[Projects/Trial/Documents/2026/Receipt extract.pdf]] — from "));
    assert.ok(savedNote.includes(fixture.note.trimEnd()));

    assert.deepEqual(runtimeErrors, []);

    await page.goto(new URL("/?review=direct", server.url).toString());
    await page.getByLabel("New review note name").fill("Reviewed sample");
    await page.getByText("Analysis options", { exact: true }).click();
    await button("Add comparison PDF…").click();
    await button("Projects/Trial/Documents/Receipt.pdf").click();
    const analyze = button("Analyze this scan");
    assert.equal(await analyze.isEnabled(), false);
    await page.getByLabel("I checked that this scan does not cross an access boundary").check();
    await analyze.click();
    await page.locator(".pwr-previews canvas").nth(1).waitFor();
    await page.waitForFunction(() => [...document.querySelectorAll<HTMLCanvasElement>(".pwr-previews canvas")].every(c => c.width > 300));
    await button("Link 1 exact match").click();

    await button("Edit groups").click();
    await page.getByLabel("Select source pages 2 for grouping").check();
    await page.getByLabel("Select source pages 3 for grouping").check();
    await button("Group 2 selections").click();
    await button("Split into pages").click();
    await button("Done editing groups").click();
    await button("Extract PDF").click();
    await page.getByRole("textbox", { name: "Extract filename" }).fill("Review extract");
    await button("Review changes").click();
    assert.ok(await page.getByLabel("Archive the intact original", { exact: false }).isChecked());
    assert.ok(await page.getByLabel("Make new PDFs searchable").isChecked());
    assert.equal(await page.evaluate(() => Object.keys((window as any).fixture.notes).length), 0);
    await button("Back to page groups").click();
    assert.equal(await page.getByRole("textbox", { name: "Extract filename" }).inputValue(), "Review extract");
    await button("Review changes").click();
    await button("Apply reviewed choices").click();
    await page.getByRole("dialog").getByRole("status").getByText(/archived the unchanged source/u).waitFor();
    const review = await page.evaluate(() => (window as any).fixture as {
      notes: Record<string, string>; archived: string; outputs: Record<string, number[]>; ocrCalls: number; request: { candidates: string[] };
    });
    assert.equal(review.archived, "Archive/Packet.pdf");
    assert.equal(review.ocrCalls, 1);
    const note = review.notes["Inbox/Reviewed sample.md"];
    assert.ok(note.includes("[[Projects/Trial/Documents/Receipt.pdf#page=1|Receipt, p. 1]] — [[Packet.pdf#page=1|source p. 1]]"));
    assert.ok(note.includes("- Needs review — [[Packet.pdf#page=3|source p. 3]]."));
    assert.equal(Object.keys(review.outputs).length, 1);
    const reviewed = await PDFDocument.load(Uint8Array.from(review.outputs["Inbox/Documents/Unsorted/Review extract.pdf"]));
    assert.deepEqual(reviewed.getPages().map(page => page.getWidth()), [240]);
    assert.equal(review.request.candidates.some(path => path.startsWith("Areas/Identity")), false);
    await page.goto(new URL("/?review=overlap", server.url).toString());
    const compare = button("Compare");
    const scope = page.getByLabel("I checked the access scope of the source and comparison folder");
    assert.equal(await compare.isEnabled(), false);
    const folder = page.getByRole("textbox", { name: "Comparison folder", exact: true });
    await folder.fill("Areas/Identity");
    await scope.check();
    await compare.click();
    await page.getByRole("status").getByText(/specific admitted folder/u).waitFor();
    assert.equal(await page.evaluate(() => (window as any).fixture.request), undefined);
    await folder.fill("Projects/Trial/Documents");
    assert.equal(await compare.isEnabled(), false);
    await scope.check();
    await compare.click();
    await page.getByText("Verified matches in this folder: 1", { exact: true }).waitFor();
    await page.getByText("No verified match among checked PDFs: 2", { exact: true }).waitFor();
    await page.getByText("Unverified source pages: 3", { exact: true }).waitFor();
    await page.getByText("Source page 1", { exact: true }).click();
    await button("Open page").nth(1).click();
    await button("Copy page link").nth(1).click();
    const overlap = await page.evaluate(() => (window as any).fixture);
    assert.deepEqual(overlap.request.candidates, ["Projects/Trial/Documents/Receipt.pdf"]);
    assert.equal(overlap.opened, "Projects/Trial/Documents/Receipt.pdf#page=1");
    assert.equal(overlap.copied, "[[Projects/Trial/Documents/Receipt.pdf#page=1]]");
    assert.deepEqual(overlap.reads, []);
    assert.deepEqual(overlap.notes, {});
    assert.deepEqual(overlap.outputs, {});
    assert.deepEqual(runtimeErrors, []);
    assert.deepEqual(unexpected, []);
    console.log("Passed bundled Chromium smoke: assembly, mixed-scan review, and read-only folder page overlap.");
  } finally { await browser.close(); }
} finally { server.stop(true); }
