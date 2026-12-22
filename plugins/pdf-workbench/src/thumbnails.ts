import { AnnotationMode, getDocument, PDFWorker } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";
import workerSource from "pdfjs-dist/legacy/build/pdf.worker.min.mjs" with { type: "text" };
import type { PageRef } from "./assembly";

export class Thumbnails {
  private endpoint: Worker | null = null;
  private worker: PDFWorker | null = null;
  private workerURL = "";
  private tasks = new Map<string, PDFDocumentLoadingTask>();
  private cache = new Map<string, Promise<string>>();
  private urls = new Set<string>();
  private observers: IntersectionObserver;
  private jobs = new WeakMap<Element, () => void>();
  private closed = false;

  constructor(private readonly doc: Document) {
    this.observers = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) {
        this.observers.unobserve(entry.target);
        this.jobs.get(entry.target)?.();
      }
    }, { rootMargin: "150px" });
  }

  async load(path: string, bytes: ArrayBuffer, maxPages: number): Promise<number> {
    if (this.closed) throw new Error("This workbench is closed.");
    if (!this.worker) {
      this.workerURL = URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" }));
      this.endpoint = new Worker(this.workerURL, { type: "module", name: "pdf-workbench-renderer" });
      this.worker = PDFWorker.create({ port: this.endpoint });
    }
    // PDF.js transfers its input buffer to the worker. Keep the export snapshot intact.
    const task = getDocument({ data: bytes.slice(0), worker: this.worker, useWasm: false,
      useWorkerFetch: false, enableXfa: false, useSystemFonts: true, maxImageSize: 36_000_000 });
    this.tasks.set(path, task);
    const lifetime = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const failure = new Promise<never>((_, reject) => {
      this.endpoint?.addEventListener("error", () => reject(new Error("The PDF renderer failed. Reopen the workbench.")),
        { once: true, signal: lifetime.signal });
      timeout = setTimeout(() => reject(new Error("Opening this PDF took too long.")), 20_000);
    });
    try {
      const pdf = await Promise.race([task.promise, failure]);
      if (pdf.numPages < 1 || pdf.numPages > maxPages) throw new Error("This file would exceed the workbench's page limit.");
      return pdf.numPages;
    } catch (error) {
      this.tasks.delete(path);
      void task.destroy().catch(() => {});
      throw error;
    } finally {
      lifetime.abort();
      clearTimeout(timeout);
    }
  }

  watch(image: HTMLImageElement, ref: PageRef): void {
    this.jobs.set(image, () => void this.thumbnail(ref).then(url => {
      image.src = url;
    }).catch(() => {
      if (image.isConnected) image.replaceWith(this.doc.createTextNode("Preview unavailable"));
    }));
    this.observers.observe(image);
  }

  unwatch(root: HTMLElement): void {
    for (const image of root.querySelectorAll("img")) this.observers.unobserve(image);
  }

  async preview(ref: PageRef, canvas: HTMLCanvasElement): Promise<void> {
    await this.draw(ref, canvas, 1050, 1250);
  }

  private thumbnail(ref: PageRef): Promise<string> {
    const key = JSON.stringify([ref.source, ref.number]);
    let result = this.cache.get(key);
    if (!result) {
      result = (async () => {
        const canvas = this.doc.createElement("canvas");
        await this.draw(ref, canvas, 190, 235);
        const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
        if (!blob || this.closed) throw new Error("Preview unavailable.");
        const url = URL.createObjectURL(blob);
        this.urls.add(url);
        return url;
      })();
      this.cache.set(key, result);
    }
    return result;
  }

  private async draw(ref: PageRef, canvas: HTMLCanvasElement, width: number, height: number): Promise<void> {
    const task = this.tasks.get(ref.source);
    if (!task || this.closed) throw new Error("Source no longer open.");
    const pdf: PDFDocumentProxy = await task.promise;
    const page = await pdf.getPage(ref.number);
    const natural = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(width / natural.width, height / natural.height) });
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport, annotationMode: AnnotationMode.DISABLE }).promise;
  }

  async close(): Promise<void> {
    this.closed = true;
    this.observers.disconnect();
    for (const url of this.urls) URL.revokeObjectURL(url);
    this.urls.clear();
    this.cache.clear();
    try {
      await Promise.allSettled(Array.from(this.tasks.values(), task => task.destroy()));
    } finally {
      this.tasks.clear();
      this.worker?.destroy();
      this.endpoint?.terminate();
      if (this.workerURL) URL.revokeObjectURL(this.workerURL);
    }
  }
}
