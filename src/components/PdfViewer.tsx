import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { TextLayer, type PDFDocumentProxy, type PDFPageProxy, type RenderTask } from 'pdfjs-dist';
import { loadPdf } from './pdf-runtime';
import { useNearViewport } from './use-near-viewport';
import type { SelectionRequest, SelectionResult, Language, SentenceMatch, PdfSource } from '../shared/types';
import { TexContent } from './TexContent';
import { pickPdfSentence, type TextBox } from './pdf-selection';
import './pdf-text-layer.css';

type Comment = (request: SelectionRequest, point: { x: number; y: number }) => void;
type Select = (request: SelectionRequest) => Promise<SelectionResult | undefined>;
interface Flip { key: string; paragraphId: string; page: number; targetLanguage: Language; sentences: SentenceMatch[]; boxes: TextBox[] }
const noFlips: Flip[] = [];

const Page = memo(function Page({ document, number, scale, initialSize, language, resetKey, clickToFlip, commentOnClick, onComment, onSelect, flips, toggleFlip, restoreFlip }: {
  document: PDFDocumentProxy; number: number; scale: number; initialSize: { width: number; height: number }; language: Language;
  resetKey: number; clickToFlip: boolean; commentOnClick: boolean; onComment: Comment; onSelect: Select;
  flips: Flip[]; toggleFlip: (entry: Flip) => void; restoreFlip: (key: string) => void;
}) {
  const { host, near: visible } = useNearViewport<HTMLDivElement>('700px');
  const canvas = useRef<HTMLCanvasElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const shifted = useRef(false);
  const [dimensions, setDimensions] = useState(initialSize);
  const size = { width: dimensions.width * scale, height: dimensions.height * scale };
  const [error, setError] = useState('');
  const requestVersion = useRef(0);
  useEffect(() => { requestVersion.current++; }, [resetKey]);
  useEffect(() => {
    if (!visible) return;
    let disposed = false; let task: RenderTask | undefined; let text: TextLayer | undefined; let loadedPage: PDFPageProxy | undefined;
    const surface = canvas.current!, target = layer.current!;
    document.getPage(number).then(async page => {
      if (disposed) return;
      loadedPage = page;
      const viewport = page.getViewport({ scale });
      const original = page.getViewport({ scale: 1 });
      setDimensions(previous => previous.width === original.width && previous.height === original.height ? previous : { width: original.width, height: original.height });
      const ratio = Math.min(devicePixelRatio, 2);
      surface.width = Math.floor(viewport.width * ratio); surface.height = Math.floor(viewport.height * ratio);
      task = page.render({ canvas: surface, canvasContext: surface.getContext('2d')!, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] });
      target.replaceChildren();
      target.style.setProperty('--scale-factor', String(scale));
      target.style.setProperty('--total-scale-factor', String(scale));
      text = new TextLayer({ textContentSource: page.streamTextContent(), container: target, viewport });
      await Promise.all([task.promise, text.render()]);
    }).catch(err => { if (!disposed && err.name !== 'RenderingCancelledException' && err.name !== 'AbortException') setError(err.message); });
    return () => {
      disposed = true; task?.cancel(); text?.cancel();
      surface.width = 0; surface.height = 0; target.replaceChildren();
      void (task?.promise ?? Promise.resolve()).catch(() => {}).finally(() => loadedPage?.cleanup());
    };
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
    const flipping = modifier || clickToFlip;
    if (!flipping && !commentOnClick) return;
    const picked = pickPdfSentence(layer.current!, host.current!, event.clientX, event.clientY, scale);
    if (!picked?.boxes.length) return;
    const version = ++requestVersion.current;
    const result = await onSelect({ language, quote: picked.quote, page: number, x: picked.boxes[0].x, y: picked.boxes[0].y, interaction: flipping ? 'flip' : undefined });
    if (!flipping || version !== requestVersion.current || !result?.target || !result.sentences.length) return;
    const key = `${number}:${result.source.id}:${result.sentences.flatMap(match => match.sourceIndices).join(',')}`;
    toggleFlip({ key, paragraphId: result.source.id, page: number, targetLanguage: result.target.language, sentences: result.sentences, boxes: picked.boxes });
  }

  return <div ref={host} className="pdf-page" data-page={number} style={size}
    onMouseDown={event => { shifted.current = event.shiftKey; if (event.shiftKey) window.getSelection()?.removeAllRanges(); }} onMouseUp={event => void flip(event)}>
    {visible && <><canvas ref={canvas} width={0} height={0} style={size} /><div ref={layer} className="textLayer" /></>}
    {visible && flips.map(entry => {
      const first = entry.boxes[0];
      const width = Math.min(Math.max(330, first.width * scale), size.width - 32);
      const left = Math.min(Math.max(16, first.x * scale - 10), size.width - width - 16);
      const restore = () => { requestVersion.current++; shifted.current = false; restoreFlip(entry.key); window.getSelection()?.removeAllRanges(); };
      return <div key={entry.key} className="pdf-sentence-flip-group">
        {entry.boxes.map((box, i) => <div key={i} className="pdf-sentence-mark" style={{ left: box.x * scale, top: box.y * scale, width: box.width * scale, height: box.height * scale }} />)}
        <div className="pdf-sentence-flip" data-flipped="true" style={{ left, top: Math.max(4, Math.min(first.y * scale - 10, size.height - 230)), width }}
          onMouseDown={event => { event.stopPropagation(); shifted.current = false; }}
          onMouseUp={event => { event.stopPropagation(); if (event.shiftKey || (clickToFlip && window.getSelection()?.isCollapsed !== false)) restore(); }} title="Shift＋クリックで元の文に戻す">
          <div className="pdf-flip-heading"><span>{language.toUpperCase()} → {entry.targetLanguage.toUpperCase()}</span><small>{entry.sentences.some(s => s.estimated) ? '文対応は推定' : '対訳'}</small><button aria-label="元の文に戻す" onClick={restore}><X size={13} /></button></div>
          <div className="pdf-flip-text"><TexContent language={entry.targetLanguage} raw={entry.sentences.map(match => match.targetRaw).join(' ')} /></div>
        </div>
      </div>;
    })}
    {error && <div className="pdf-error">{error}</div>}
    <span className="page-index">{number}</span>
  </div>;
});

export const PdfViewer = memo(function PdfViewer({ data, language, scale, resetKey, clickToFlip, commentOnClick, onComment, onSelect, onError }: { data: PdfSource; language: Language; scale: number; resetKey: number; clickToFlip: boolean; commentOnClick: boolean; onComment: Comment; onSelect: Select; onError: (error: string) => void }) {
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [initialSize, setInitialSize] = useState({ width: 595, height: 842 });
  const [flips, setFlips] = useState<Flip[]>([]);
  useEffect(() => { setFlips([]); }, [resetKey, data]);
  const toggleFlip = useCallback((entry: Flip) => {
    setFlips(previous => {
      const sameParagraph = previous.filter(current => current.paragraphId === entry.paragraphId);
      return sameParagraph.some(current => current.key === entry.key) ? sameParagraph.filter(current => current.key !== entry.key) : [...sameParagraph, entry];
    });
  }, []);
  const restoreFlip = useCallback((key: string) => setFlips(previous => previous.filter(entry => entry.key !== key)), []);
  const pageFlips = useMemo(() => {
    const pages = new Map<number, Flip[]>();
    for (const entry of flips) { const entries = pages.get(entry.page) ?? []; entries.push(entry); pages.set(entry.page, entries); }
    return pages;
  }, [flips]);
  useEffect(() => {
    setDocument(null);
    let disposed = false;
    const task = loadPdf(data, error => { if (!disposed) onError(error.message); });
    task.promise.then(async document => {
      const first = await document.getPage(1);
      if (disposed) return;
      const viewport = first.getViewport({ scale: 1 });
      setInitialSize({ width: viewport.width, height: viewport.height }); setDocument(document);
    }).catch(err => { if (!disposed) onError(err.message); });
    return () => { disposed = true; void task.destroy().catch(() => {}); };
  }, [data]);
  if (!document) return <div className="loading">PDF を読み込んでいます…</div>;
  return <div className="pdf-stack">{Array.from({ length: document.numPages }, (_, i) => <Page key={i} document={document} number={i + 1} initialSize={initialSize} language={language} scale={scale} resetKey={resetKey} clickToFlip={clickToFlip} commentOnClick={commentOnClick} onComment={onComment} onSelect={onSelect} flips={pageFlips.get(i + 1) ?? noFlips} toggleFlip={toggleFlip} restoreFlip={restoreFlip} />)}</div>;
});
