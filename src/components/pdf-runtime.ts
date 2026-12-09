import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFWorker } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PdfSource } from '../shared/types';

type Engine = typeof import('pdfjs-dist');
type Pool = { ready: Promise<{ engine: Engine; worker: PDFWorker }>; references: number; timer?: ReturnType<typeof setTimeout> };
let pool: Pool | undefined;

/** Share the PDF parser across visible figures; keep it warm briefly while scrolling. */
export function loadPdf(data: PdfSource, onTransportError?: (error: Error) => void): { promise: Promise<PDFDocumentProxy>; destroy(): Promise<void> } {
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
  const abort = new AbortController();
  let task: PDFDocumentLoadingTask | undefined;
  const promise = owner.ready.then(async ({ engine, worker }) => {
    if (disposed) throw new DOMException('PDF loading canceled', 'AbortError');
    let source: { data: Uint8Array } | { range: InstanceType<Engine['PDFDataRangeTransport']>; disableAutoFetch: boolean; rangeChunkSize: number };
    let fail: (reason: unknown) => void;
    const failed = new Promise<never>((_resolve, reject) => { fail = reject; });
    if (typeof data === 'string') {
      const head = await fetch(data, { method: 'HEAD', signal: abort.signal });
      const length = Number(head.headers.get('Content-Length'));
      if (!head.ok || !Number.isSafeInteger(length) || length <= 0) throw new Error('PDF を開けません。再読込してください。');
      // PDF.js only enables its automatic range loader for HTTP(S). Bridge local
      // capabilities explicitly, without starting a server or fetching the whole file.
      const range = new engine.PDFDataRangeTransport(length, new Uint8Array(), true);
      range.requestDataRange = (begin, end) => {
        void fetch(data, { headers: { Range: `bytes=${begin}-${end - 1}` }, signal: abort.signal }).then(async response => {
          if (response.status !== 206) throw new Error('PDF が更新されたか、読み込めなくなりました。再読込してください。');
          const bytes = new Uint8Array(await response.arrayBuffer());
          if (bytes.length !== end - begin) throw new Error('PDF の読込が途中で終了しました。');
          if (!disposed && !abort.signal.aborted) range.onDataRange(begin, bytes);
        }).catch(error => {
          if (disposed || abort.signal.aborted) return;
          fail(error); onTransportError?.(error); abort.abort(); void task?.destroy().catch(() => {});
        });
      };
      range.abort = () => abort.abort();
      source = { range, disableAutoFetch: true, rangeChunkSize: 64 * 1024 };
    } else source = { data: new Uint8Array(data) };
    if (disposed) throw new DOMException('PDF loading canceled', 'AbortError');
    task = engine.getDocument({ worker, ...source, cMapUrl: new URL('pdf-assets/cmaps/', location.href).href, cMapPacked: true, standardFontDataUrl: new URL('pdf-assets/standard_fonts/', location.href).href, wasmUrl: new URL('pdf-assets/wasm/', location.href).href });
    return Promise.race([task.promise, failed]);
  });
  return { promise, async destroy() {
    if (disposed) return;
    disposed = true;
    abort.abort();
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
