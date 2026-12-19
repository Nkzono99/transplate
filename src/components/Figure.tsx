import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FigureAsset, Language } from '../shared/types';
import { usePreview } from './PreviewContext';
import { loadPdf } from './pdf-runtime';
import { useNearViewport } from './use-near-viewport';
import { canvasSurface, imageSurface, type FigureSurface } from './figure-surface';

/** Limit concurrent PDF figure renders and prioritize figures closest to the viewport center during fast scrolls. */
interface PdfRenderJob {
  element: () => Element | null;
  run: () => Promise<void>;
  canceled: boolean;
}
const pdfQueue: PdfRenderJob[] = [];
let activePdfRenders = 0;
const maxConcurrentPdfRenders = 2;

function distanceFromViewport(element: Element | null) {
  if (!element) return Number.POSITIVE_INFINITY;
  const rect = element.getBoundingClientRect();
  const root = element.closest('.document-scroll');
  const center = root ? (root.getBoundingClientRect().top + root.getBoundingClientRect().bottom) / 2 : window.innerHeight / 2;
  return Math.abs((rect.top + rect.bottom) / 2 - center);
}

function pumpPdfQueue() {
  while (activePdfRenders < maxConcurrentPdfRenders && pdfQueue.length) {
    let bestIndex = -1, bestDistance = Number.POSITIVE_INFINITY;
    for (let i = pdfQueue.length - 1; i >= 0; i--) {
      if (pdfQueue[i].canceled) { pdfQueue.splice(i, 1); continue; }
      const d = distanceFromViewport(pdfQueue[i].element());
      if (d < bestDistance) { bestDistance = d; bestIndex = i; }
    }
    if (bestIndex < 0) break;
    const job = pdfQueue.splice(bestIndex, 1)[0];
    if (job.canceled) continue;
    activePdfRenders++;
    void job.run().finally(() => { activePdfRenders--; pumpPdfQueue(); });
  }
}

function enqueuePdfRender(element: () => Element | null, run: () => Promise<void>) {
  const job: PdfRenderJob = { element, run, canceled: false };
  pdfQueue.push(job);
  pumpPdfQueue();
  return () => {
    job.canceled = true;
    const index = pdfQueue.indexOf(job);
    if (index >= 0) pdfQueue.splice(index, 1);
  };
}

/** Cached surfaces are transferred, never shared between two visible DOM hosts. */
function FigureView({ asset, pageNumber, label, cacheKey, ratio, onRatio }: {
  asset: FigureAsset; pageNumber: number; label: string; cacheKey: string; ratio: number; onRatio: (ratio: number) => void;
}) {
  const { surfaces } = usePreview();
  const host = useRef<HTMLSpanElement>(null);
  const current = useRef<FigureSurface | undefined>(undefined);
  const [width, setWidth] = useState(0), [ready, setReady] = useState(false), [error, setError] = useState('');
  useLayoutEffect(() => {
    const target = host.current!;
    const cached = surfaces.take(cacheKey);
    current.current = cached;
    setReady(!!cached); setError('');
    if (cached) { target.replaceChildren(cached.element); onRatio(cached.ratio); }
    const initial = Math.round(target.clientWidth || target.getBoundingClientRect().width);
    if (initial > 0) setWidth(prev => Math.abs(prev - initial) <= 1 ? prev : initial);
    const observer = new ResizeObserver(entries => {
      const next = Math.round(entries[0].contentRect.width);
      if (next > 0) setWidth(prev => Math.abs(prev - next) <= 1 ? prev : next);
    });
    observer.observe(target);
    return () => {
      observer.disconnect();
      const surface = current.current; current.current = undefined;
      if (surface) { surface.element.remove(); surfaces.put(cacheKey, surface); }
    };
  }, [surfaces, cacheKey, onRatio]);
  useEffect(() => {
    const isPdf = asset.mime === 'application/pdf';
    if (isPdf && !width) return;
    const pixelRatio = Math.min(devicePixelRatio, 2);
    const cached = current.current;
    if (cached && !isPdf) {
      const renderWidth = width || cached.width || 1;
      cached.bytes = Math.max(cached.bytes, Math.ceil(renderWidth * pixelRatio) * Math.ceil(renderWidth * pixelRatio / cached.ratio) * 4);
      return;
    }
    if (cached?.width && Math.abs(cached.width - width) <= 1 && cached.pixelRatio === pixelRatio) return;
    let disposed = false, committed = false;
    function commit(surface: FigureSurface) {
      if (disposed || !host.current) { surface.dispose(); return; }
      const previous = current.current;
      host.current.replaceChildren(surface.element); current.current = surface; committed = true;
      previous?.dispose(); onRatio(surface.ratio); setReady(true); setError('');
    }
    if (!isPdf) {
      const url = URL.createObjectURL(new Blob([new Uint8Array(asset.data.buffer as ArrayBuffer, asset.data.byteOffset, asset.data.byteLength)], { type: asset.mime }));
      const image = new Image(); image.alt = label; image.draggable = false; image.decoding = 'async';
      const dispose = () => { image.onload = image.onerror = null; image.removeAttribute('src'); URL.revokeObjectURL(url); };
      const finish = () => {
        if (disposed || committed) return;
        const ratio = image.naturalWidth && image.naturalHeight ? image.naturalWidth / image.naturalHeight : 4 / 3;
        const renderWidth = width || image.naturalWidth || 1;
        commit(imageSurface(image, url, Math.max(image.naturalWidth * image.naturalHeight, Math.ceil(renderWidth * pixelRatio) * Math.ceil(renderWidth * pixelRatio / ratio)) * 4));
      };
      image.onload = () => {
        image.onload = image.onerror = null;
        if (typeof image.decode === 'function') void image.decode().catch(() => {}).finally(finish);
        else finish();
      };
      image.onerror = () => { if (!disposed) setError('図を表示できませんでした。'); };
      image.src = url;
      return () => { disposed = true; if (!committed) dispose(); };
    }
    let render: import('pdfjs-dist').RenderTask | undefined;
    let task: ReturnType<typeof loadPdf> | undefined;
    let page: import('pdfjs-dist').PDFPageProxy | undefined;
    const cancelQueue = enqueuePdfRender(() => host.current, async () => {
      if (disposed) return;
      const canvas = document.createElement('canvas'); canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', label);
      task = loadPdf(asset.data);
      try {
        const document = await task.promise;
        if (disposed) return;
        page = await document.getPage(Math.min(pageNumber, document.numPages));
        if (disposed) return;
        const original = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: width / original.width });
        canvas.width = Math.ceil(viewport.width * pixelRatio); canvas.height = Math.ceil(viewport.height * pixelRatio);
        render = page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport, transform: [pixelRatio, 0, 0, pixelRatio, 0, 0] });
        await render.promise;
        commit(canvasSurface(canvas, original.width / original.height, width, pixelRatio));
      } catch (error) {
        if (!disposed && !['RenderingCancelledException', 'AbortException', 'AbortError'].includes((error as Error).name)) setError((error as Error).message);
      } finally {
        if (!committed) { canvas.width = 0; canvas.height = 0; }
        page?.cleanup(); await task?.destroy().catch(() => {});
      }
    });
    return () => { disposed = true; cancelQueue(); render?.cancel(); void task?.destroy().catch(() => {}); };
  }, [asset, pageNumber, label, cacheKey, width, onRatio]);
  return <span className={asset.mime === 'application/pdf' ? 'pdf-figure' : 'image-figure'}><span ref={host} className="figure-surface" style={{ aspectRatio: ready ? undefined : ratio }} />{error && <span className="figure-error">{error}</span>}</span>;
}

export const Figure = memo(function Figure({ path, options, language }: { path: string; options: string; language: Language }) {
  const { project, assets } = usePreview();
  // Enter early (1800px ahead) and keep mounted further out (2600px) so scrolling back does not flash or redraw.
  const { host, near } = useNearViewport<HTMLSpanElement>('1800px', '2600px');
  const [loaded, setLoaded] = useState<{ owner: typeof assets; key: string; asset?: FigureAsset; error?: string } | null>(null);
  const [ratio, setRatio] = useState(4 / 3);
  const relativeWidth = /\bwidth\s*=\s*([\d.]+)?\\(?:textwidth|linewidth|columnwidth)/.exec(options);
  const fraction = relativeWidth ? Number(relativeWidth[1] || 1) : 1;
  const pageNumber = Math.max(1, Number(/\bpage\s*=\s*(\d+)/.exec(options)?.[1] ?? 1));
  const key = `${language}:${path}`;
  const result = loaded?.owner === assets && loaded.key === key ? loaded : undefined;
  // On the web/iPad build, keep loaded raster/SVG <img> figures mounted so WebKit never discards and re-fades
  // their decoded layers on scroll back; PDF <canvas> figures (and desktop builds) detach outside leaveMargin
  // and reuse their cached SurfaceCache element to stay within the memory budget.
  const isWeb = window.transplate?.platform === 'web';
  const keepMounted = isWeb && !!result?.asset && result.asset.mime !== 'application/pdf';
  const asset = near || keepMounted ? result?.asset ?? assets.peek(key) : undefined;
  useEffect(() => {
    let canceled = false;
    if (!near || !project || !window.transplate) {
      setLoaded(prev => isWeb && prev?.owner === assets && prev.key === key && prev.asset && prev.asset.mime !== 'application/pdf' ? prev : null);
      return;
    }
    const cached = assets.peek(key);
    if (cached) { setLoaded(prev => prev?.owner === assets && prev.key === key && prev.asset === cached ? prev : { owner: assets, key, asset: cached }); return; }
    assets.get(key, () => window.transplate!.figure({ root: project.root, language, path })).then(asset => {
      if (!canceled) setLoaded({ owner: assets, key, asset });
    }).catch(error => { if (!canceled) setLoaded({ owner: assets, key, error: error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') }); });
    return () => { canceled = true; };
  }, [near, project?.root, language, path, key, assets]);
  return <span ref={host} className="embedded-figure" data-figure={path} style={{ width: `${Math.min(1, Math.max(.1, fraction)) * 100}%` }}>
    {result?.error ? <span className="figure-error">{result.error}</span> : !asset ? <span className="figure-loading" style={{ aspectRatio: ratio }}>図を読み込んでいます…</span> : <FigureView key={`${asset.mime}:${key}:${pageNumber}`} asset={asset} pageNumber={pageNumber} label={path} cacheKey={`${asset.mime}:${key}:${pageNumber}`} ratio={ratio} onRatio={setRatio} />}
  </span>;
});
