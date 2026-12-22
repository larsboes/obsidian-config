import { PDFDocument, type PDFPage } from "@cantoo/pdf-lib";
import { MAX_PAGES, type PageRef } from "./assembly";

export async function composePDF(sources: ReadonlyMap<string, ArrayBuffer>, pages: readonly PageRef[]): Promise<ArrayBuffer> {
  if (!pages.length || pages.length > MAX_PAGES) throw new Error("Choose at least one page within the output limit.");
  const output = await PDFDocument.create();
  const bySource = new Map<string, number[]>();
  for (const { source, number } of pages) {
    if (!Number.isSafeInteger(number) || number < 1) throw new Error("Invalid source page number.");
    const numbers = bySource.get(source) ?? [];
    numbers.push(number - 1);
    bySource.set(source, numbers);
  }
  const copied = new Map<string, PDFPage[]>();
  for (const [path, indices] of bySource) {
    const data = sources.get(path);
    if (!data) throw new Error(`A source PDF is missing: ${path}`);
    const original = await PDFDocument.load(data, { updateMetadata: false });
    if (indices.some(index => index >= original.getPageCount())) throw new Error(`A page no longer exists in ${path}.`);
    copied.set(path, (await output.copyPages(original, indices)).reverse());
  }
  for (const page of pages) output.addPage(copied.get(page.source)!.pop()!);
  return Uint8Array.from(await output.save()).buffer;
}
