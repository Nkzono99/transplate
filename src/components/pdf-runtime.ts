import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFWorker } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

type Engine = typeof import('pdfjs-dist');
type Pool = { ready: Promise<{ engine: Engine; worker: PDFWorker }>; references: number; timer?: ReturnType<typeof setTimeout> };
let pool: Pool | undefined;

/** Share the PDF parser across visible figures; keep it warm briefly while scrolling. */
export function loadPdf(data: Uint8Array): { promise: Promise<PDFDocumentProxy>; destroy(): Promise<void> } {
  if (!pool) {
    const ready = import('pdfjs-dist').then(async engine => {
      engine.GlobalWorkerOptions.workerSrc = workerUrl;
      const worker = new engine.PDFWorker();
      await worker.promise;
      return { engine, worker };
    });
    pool = { ready, references: 0 };
  }
  const owner = pool; owner.references++;
  clearTimeout(owner.timer);
  let disposed = false;
  let task: PDFDocumentLoadingTask | undefined;
  const promise = owner.ready.then(({ engine, worker }) => {
    if (disposed) throw new DOMException('PDF loading canceled', 'AbortError');
    task = engine.getDocument({ worker, data: new Uint8Array(data), cMapUrl: new URL('pdf-assets/cmaps/', location.href).href, cMapPacked: true, standardFontDataUrl: new URL('pdf-assets/standard_fonts/', location.href).href, wasmUrl: new URL('pdf-assets/wasm/', location.href).href });
    return task.promise;
  });
  return { promise, async destroy() {
    if (disposed) return;
    disposed = true;
    try { await task?.destroy(); }
    finally {
      if (--owner.references === 0) owner.timer = setTimeout(() => {
        if (owner.references || pool !== owner) return;
        pool = undefined;
        void owner.ready.then(({ worker }) => worker.destroy(), () => {});
      }, 10_000);
    }
  } };
}
