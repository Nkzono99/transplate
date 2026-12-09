import { memo, useEffect, useRef, useState } from 'react';
import type { FigureAsset, Language } from '../shared/types';
import { usePreview } from './PreviewContext';
import { loadPdf } from './pdf-runtime';
import { useNearViewport } from './use-near-viewport';

function PdfFigure({ data, pageNumber, label, onRatio }: { data: Uint8Array; pageNumber: number; label: string; onRatio: (ratio: number) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const host = useRef<HTMLSpanElement>(null);
  const [width, setWidth] = useState(0);
  const [document, setDocument] = useState<import('pdfjs-dist').PDFDocumentProxy | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const observer = new ResizeObserver(entries => { if (entries[0].contentRect.width) setWidth(Math.round(entries[0].contentRect.width)); });
    observer.observe(host.current!); return () => observer.disconnect();
  }, []);
  useEffect(() => {
    let disposed = false;
    const task = loadPdf(data);
    task.promise.then(document => { if (!disposed) setDocument(document); }, error => { if (!disposed) setError(error.message); });
    return () => { disposed = true; void task.destroy().catch(() => {}); };
  }, [data]);
  useEffect(() => {
    if (!document || !width) return;
    let disposed = false;
    let render: import('pdfjs-dist').RenderTask | undefined;
    let page: import('pdfjs-dist').PDFPageProxy | undefined;
    const surface = canvas.current!;
    document.getPage(Math.min(pageNumber, document.numPages)).then(async loaded => {
      if (disposed) return;
      page = loaded;
      const original = page.getViewport({ scale: 1 }); onRatio(original.width / original.height);
      const viewport = page.getViewport({ scale: width / original.width });
      const ratio = Math.min(devicePixelRatio, 2);
      surface.width = Math.ceil(viewport.width * ratio); surface.height = Math.ceil(viewport.height * ratio);
      render = page.render({ canvas: surface, canvasContext: surface.getContext('2d')!, viewport, transform: [ratio, 0, 0, ratio, 0, 0] });
      await render.promise;
    }).catch(error => { if (!disposed && error.name !== 'RenderingCancelledException' && error.name !== 'AbortError') setError(error.message); });
    return () => {
      disposed = true; render?.cancel();
      surface.width = 0; surface.height = 0;
      void (render?.promise ?? Promise.resolve()).catch(() => {}).finally(() => page?.cleanup());
    };
  }, [document, pageNumber, width, onRatio]);
  return <span ref={host} className="pdf-figure">{error ? <span className="figure-error">{error}</span> : <canvas width={0} height={0} ref={canvas} role="img" aria-label={label} />}</span>;
}

export const Figure = memo(function Figure({ path, options, language }: { path: string; options: string; language: Language }) {
  const { project, assets } = usePreview();
  const { host, near } = useNearViewport<HTMLSpanElement>();
  const [asset, setAsset] = useState<FigureAsset | null>(null);
  const [url, setURL] = useState('');
  const [error, setError] = useState('');
  const [ratio, setRatio] = useState(4 / 3);
  const relativeWidth = /\bwidth\s*=\s*([\d.]+)?\\(?:textwidth|linewidth|columnwidth)/.exec(options);
  const fraction = relativeWidth ? Number(relativeWidth[1] || 1) : 1;
  const pageNumber = Math.max(1, Number(/\bpage\s*=\s*(\d+)/.exec(options)?.[1] ?? 1));
  useEffect(() => {
    let canceled = false, objectURL = '';
    setAsset(null); setURL(''); setError('');
    if (!near || !project || !window.transplate) return;
    const key = `${language}:${path}`;
    assets.get(key, () => window.transplate!.figure({ root: project.root, language, path })).then(value => {
      if (canceled) return;
      setAsset(value);
      if (value.mime !== 'application/pdf') { objectURL = URL.createObjectURL(new Blob([new Uint8Array(value.data.buffer as ArrayBuffer, value.data.byteOffset, value.data.byteLength)], { type: value.mime })); setURL(objectURL); }
    }).catch(error => { if (!canceled) setError(error.message.replace(/^Error invoking remote method '[^']+': Error: /, '')); });
    return () => { canceled = true; if (objectURL) URL.revokeObjectURL(objectURL); };
  }, [near, project?.root, language, path, assets]);
  return <span ref={host} className="embedded-figure" data-figure={path} style={{ width: `${Math.min(1, Math.max(.1, fraction)) * 100}%` }}>
    {error ? <span className="figure-error">{error}</span> : !asset ? <span className="figure-loading" style={{ aspectRatio: ratio }}>図を読み込んでいます…</span> : asset.mime === 'application/pdf' ? <PdfFigure data={asset.data} pageNumber={pageNumber} label={path} onRatio={setRatio} /> : <img src={url} alt={path} draggable={false} onLoad={event => { const image = event.currentTarget; setRatio(image.naturalWidth / image.naturalHeight); }} />}
  </span>;
});
