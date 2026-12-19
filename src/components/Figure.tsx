import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FigureAsset, Language } from '../shared/types';
import { usePreview } from './PreviewContext';
import { loadPdf } from './pdf-runtime';
import { useNearViewport } from './use-near-viewport';
import { canvasSurface, imageSurface, type FigureSurface } from './figure-surface';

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
    const initial = Math.round(target.getBoundingClientRect().width);
    if (initial > 0) setWidth(initial);
    const observer = new ResizeObserver(entries => {
      const width = Math.round(entries[0].contentRect.width);
      if (width > 0) setWidth(width);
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
    if (cached?.width === width && cached.pixelRatio === pixelRatio) return;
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
    const task = loadPdf(asset.data);
    const canvas = document.createElement('canvas'); canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', label);
    let render: import('pdfjs-dist').RenderTask | undefined;
    let page: import('pdfjs-dist').PDFPageProxy | undefined;
    void (async () => {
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
        page?.cleanup(); await task.destroy().catch(() => {});
      }
    })();
    return () => { disposed = true; render?.cancel(); void task.destroy().catch(() => {}); };
  }, [asset, pageNumber, label, cacheKey, width, onRatio]);
  return <span className={asset.mime === 'application/pdf' ? 'pdf-figure' : 'image-figure'}><span ref={host} className="figure-surface" style={{ aspectRatio: ready ? undefined : ratio }} />{error && <span className="figure-error">{error}</span>}</span>;
}

export const Figure = memo(function Figure({ path, options, language }: { path: string; options: string; language: Language }) {
  const { project, assets } = usePreview();
  const { host, near } = useNearViewport<HTMLSpanElement>('1800px');
  const [loaded, setLoaded] = useState<{ owner: typeof assets; key: string; asset?: FigureAsset; error?: string } | null>(null);
  const [ratio, setRatio] = useState(4 / 3);
  const relativeWidth = /\bwidth\s*=\s*([\d.]+)?\\(?:textwidth|linewidth|columnwidth)/.exec(options);
  const fraction = relativeWidth ? Number(relativeWidth[1] || 1) : 1;
  const pageNumber = Math.max(1, Number(/\bpage\s*=\s*(\d+)/.exec(options)?.[1] ?? 1));
  const key = `${language}:${path}`;
  const result = loaded?.owner === assets && loaded.key === key ? loaded : undefined;
  const asset = near ? result?.asset ?? assets.peek(key) : undefined;
  useEffect(() => {
    let canceled = false;
    if (!near || !project || !window.transplate) { setLoaded(null); return; }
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
