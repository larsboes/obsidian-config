import { PDFDocument, StandardFonts, degrees } from "@cantoo/pdf-lib";

export async function samplePDF(widths: number[], name: string): Promise<ArrayBuffer> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  widths.forEach((width, index) => {
    const page = pdf.addPage([width, 260]);
    page.drawText(`${name} ${index + 1}`, { x: 26, y: 181, size: 26, font });
    if (index === 2) page.setRotation(degrees(90));
  });
  return Uint8Array.from(await pdf.save()).buffer;
}
