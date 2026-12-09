import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { getDocument, GlobalWorkerOptions, TextLayer, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { SelectionRequest, SelectionResult, Language } from '../shared/types';
import { TexContent } from './TexContent';
import { pickPdfSentence, type TextBox } from './pdf-selection';
import './pdf-text-layer.css';

GlobalWorkerOptions.workerSrc = worker;
type Comment = (request: SelectionRequest, point: { x: number; y: number }) => void;
type Select = (request: SelectionRequest) => Promise<SelectionResult | undefined>;
interface Flip { key: string; result: SelectionResult; boxes: TextBox[] }

function Page({ document, number, scale, language, resetKey, clickToFlip, onComment, onSelect }: { document: PDFDocumentProxy; number: number; scale: number; language: Language; resetKey: number; clickToFlip: boolean; onComment: Comment; onSelect: Select }) {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const shifted = useRef(false);
  const [visible, setVisible] = useState(false);
  const [size, setSize] = useState({ width: 595 * scale, height: 842 * scale });
  const [error, setError] = useState('');
  const [flips, setFlips] = useState<Flip[]>([]);
  const requestVersion = useRef(0);
  useEffect(() => { requestVersion.current++; setFlips([]); }, [resetKey]);
  useEffect(() => {
    const observer = new IntersectionObserver(entries => setVisible(entries.some(e => e.isIntersecting)), { rootMargin: '700px' });
    observer.observe(host.current!); return () => observer.disconnect();
  }, []);
  useEffect(() => {
    let disposed = false; let task: RenderTask | undefined; let text: TextLayer | undefined;
    document.getPage(number).then(async page => {
      if (disposed) return;
      const viewport = page.getViewport({ scale });
      setSize({ width: viewport.width, height: viewport.height });
      if (!visible) return;
      const ratio = Math.min(devicePixelRatio, 2);
      const surface = canvas.current!;
      surface.width = Math.floor(viewport.width * ratio); surface.height = Math.floor(viewport.height * ratio);
      task = page.render({ canvas: surface, canvasContext: surface.getContext('2d')!, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] });
      const target = layer.current!; target.replaceChildren();
      target.style.setProperty('--scale-factor', String(scale));
      target.style.setProperty('--total-scale-factor', String(scale));
      text = new TextLayer({ textContentSource: page.streamTextContent(), container: target, viewport });
      await Promise.all([task.promise, text.render()]);
    }).catch(err => { if (!disposed && err.name !== 'RenderingCancelledException' && err.name !== 'AbortException') setError(err.message); });
    return () => { disposed = true; task?.cancel(); text?.cancel(); };
  }, [document, number, scale, visible]);

  async function flip(event: React.MouseEvent<HTMLDivElement>) {
    const modifier = shifted.current || event.shiftKey;
    shifted.current = false;
    const selection = window.getSelection();
    const dragging = !!selection?.rangeCount && !selection.isCollapsed;
    if (dragging && !modifier) {
      const range = selection!.getRangeAt(0);
      if (!layer.current?.contains(range.startContainer) || !layer.current.contains(range.endContainer)) return;
      const rect = range.getBoundingClientRect();
      onComment({ language, quote: selection!.toString(), page: number }, { x: rect.left, y: rect.bottom });
      return;
    }
    if (!modifier && !clickToFlip) return;
    const picked = pickPdfSentence(layer.current!, host.current!, event.clientX, event.clientY, scale);
    if (!picked?.boxes.length) return;
    const version = ++requestVersion.current;
    const result = await onSelect({ language, quote: picked.quote, page: number, x: picked.boxes[0].x, y: picked.boxes[0].y, interaction: 'flip' });
    if (version !== requestVersion.current || !result?.target || !result.sentences.length) return;
    const key = `${result.source.id}:${result.sentences.flatMap(match => match.sourceIndices).join(',')}`;
    setFlips(previous => previous.some(f => f.key === key) ? previous.filter(f => f.key !== key) : [...previous, { key, result, boxes: picked.boxes }]);
  }

  return <div ref={host} className="pdf-page" data-page={number} style={size}
    onMouseDown={event => { shifted.current = event.shiftKey; if (event.shiftKey) window.getSelection()?.removeAllRanges(); }} onMouseUp={event => void flip(event)}>
    <canvas ref={canvas} style={size} />
    <div ref={layer} className="textLayer" />
    {flips.map(entry => {
      const first = entry.boxes[0];
      const width = Math.min(Math.max(330, first.width * scale), size.width - 32);
      const left = Math.min(Math.max(16, first.x * scale - 10), size.width - width - 16);
      const restore = () => { requestVersion.current++; shifted.current = false; setFlips(previous => previous.filter(f => f.key !== entry.key)); window.getSelection()?.removeAllRanges(); };
      return <div key={entry.key} className="pdf-sentence-flip-group">
        {entry.boxes.map((box, i) => <div key={i} className="pdf-sentence-mark" style={{ left: box.x * scale, top: box.y * scale, width: box.width * scale, height: box.height * scale }} />)}
        <div className="pdf-sentence-flip" data-flipped="true" style={{ left, top: Math.max(4, Math.min(first.y * scale - 10, size.height - 230)), width }}
          onMouseDown={event => { event.stopPropagation(); shifted.current = false; }}
          onMouseUp={event => { event.stopPropagation(); if (event.shiftKey || (clickToFlip && window.getSelection()?.isCollapsed !== false)) restore(); }} title="Shift＋クリックで元の文に戻す">
          <div className="pdf-flip-heading"><span>{language.toUpperCase()} → {entry.result.target!.language.toUpperCase()}</span><small>{entry.result.sentences.some(s => s.estimated) ? '文対応は推定' : '対訳'}</small><button aria-label="元の文に戻す" onClick={restore}><X size={13} /></button></div>
          <div className="pdf-flip-text"><TexContent language={entry.result.target!.language} raw={entry.result.sentences.map(match => match.targetRaw).join(' ')} /></div>
        </div>
      </div>;
    })}
    {error && <div className="pdf-error">{error}</div>}
    <span className="page-index">{number}</span>
  </div>;
}

export function PdfViewer({ data, language, scale, resetKey, clickToFlip, onComment, onSelect, onError }: { data: Uint8Array; language: Language; scale: number; resetKey: number; clickToFlip: boolean; onComment: Comment; onSelect: Select; onError: (error: string) => void }) {
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  useEffect(() => {
    setDocument(null);
    const task = getDocument({ data: new Uint8Array(data), cMapUrl: new URL('pdf-assets/cmaps/', location.href).href, cMapPacked: true, standardFontDataUrl: new URL('pdf-assets/standard_fonts/', location.href).href, wasmUrl: new URL('pdf-assets/wasm/', location.href).href });
    task.promise.then(setDocument).catch(err => onError(err.message));
    return () => { void task.destroy(); };
  }, [data]);
  if (!document) return <div className="loading">PDF を読み込んでいます…</div>;
  return <div className="pdf-stack">{Array.from({ length: document.numPages }, (_, i) => <Page key={i} document={document} number={i + 1} language={language} scale={scale} resetKey={resetKey} clickToFlip={clickToFlip} onComment={onComment} onSelect={onSelect} />)}</div>;
}
