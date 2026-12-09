import { useEffect, useRef, useState } from 'react';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { FigureAsset, Language } from '../shared/types';
import { usePreview } from './PreviewContext';

function PdfFigure({ data, pageNumber, label }: { data: Uint8Array; pageNumber: number; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const host = useRef<HTMLSpanElement>(null);
  const [width, setWidth] = useState(500);
  const [error, setError] = useState('');
  useEffect(() => {
    const observer = new ResizeObserver(entries => { if (entries[0].contentRect.width) setWidth(entries[0].contentRect.width); });
    observer.observe(host.current!); return () => observer.disconnect();
  }, []);
  useEffect(() => {
    let disposed = false;
    let task: import('pdfjs-dist').PDFDocumentLoadingTask | undefined;
    let render: import('pdfjs-dist').RenderTask | undefined;
    import('pdfjs-dist').then(async pdfjs => {
      if (disposed) return;
      pdfjs.GlobalWorkerOptions.workerSrc = worker;
      task = pdfjs.getDocument({ data: new Uint8Array(data), cMapUrl: new URL('pdf-assets/cmaps/', location.href).href, cMapPacked: true, standardFontDataUrl: new URL('pdf-assets/standard_fonts/', location.href).href, wasmUrl: new URL('pdf-assets/wasm/', location.href).href });
      const document = await task.promise;
      const page = await document.getPage(Math.min(pageNumber, document.numPages)); if (disposed) return;
      const original = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: width / original.width });
      const ratio = Math.min(devicePixelRatio, 2), surface = canvas.current!;
      surface.width = Math.ceil(viewport.width * ratio); surface.height = Math.ceil(viewport.height * ratio);
      render = page.render({ canvas: surface, canvasContext: surface.getContext('2d')!, viewport, transform: [ratio, 0, 0, ratio, 0, 0] });
      await render.promise;
    }).catch(error => { if (!disposed && error.name !== 'RenderingCancelledException') setError(error.message); });
    return () => { disposed = true; render?.cancel(); void task?.destroy(); };
  }, [data, pageNumber, width]);
  return <span ref={host} className="pdf-figure">{error ? <span className="figure-error">{error}</span> : <canvas ref={canvas} role="img" aria-label={label} />}</span>;
}

export function Figure({ path, options, language }: { path: string; options: string; language: Language }) {
  const { project, assets } = usePreview();
  const [asset, setAsset] = useState<FigureAsset | null>(null);
  const [url, setURL] = useState('');
  const [error, setError] = useState('');
  const relativeWidth = /\bwidth\s*=\s*([\d.]+)?\\(?:textwidth|linewidth|columnwidth)/.exec(options);
  const fraction = relativeWidth ? Number(relativeWidth[1] || 1) : 1;
  const pageNumber = Math.max(1, Number(/\bpage\s*=\s*(\d+)/.exec(options)?.[1] ?? 1));
  useEffect(() => {
    let canceled = false, objectURL = '';
    setAsset(null); setURL(''); setError('');
    if (!project || !window.transplate) return;
    const key = `${language}:${path}`;
    let pending = assets.get(key);
    if (!pending) { pending = window.transplate.figure({ root: project.root, language, path }); assets.set(key, pending); }
    pending.then(value => {
      if (canceled) return;
      setAsset(value);
      if (value.mime !== 'application/pdf') { objectURL = URL.createObjectURL(new Blob([new Uint8Array(value.data).buffer], { type: value.mime })); setURL(objectURL); }
    }).catch(error => { if (!canceled) setError(error.message.replace(/^Error invoking remote method '[^']+': Error: /, '')); });
    return () => { canceled = true; if (objectURL) URL.revokeObjectURL(objectURL); };
  }, [project?.root, language, path, assets]);
  return <span className="embedded-figure" data-figure={path} style={{ width: `${Math.min(1, Math.max(.1, fraction)) * 100}%` }}>
    {error ? <span className="figure-error">{error}</span> : !asset ? <span className="figure-loading">図を読み込んでいます…</span> : asset.mime === 'application/pdf' ? <PdfFigure data={asset.data} pageNumber={pageNumber} label={path} /> : <img src={url} alt={path} draggable={false} />}
  </span>;
}
