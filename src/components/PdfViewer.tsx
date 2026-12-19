import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { TextLayer, type PDFDocumentProxy, type PDFPageProxy, type RenderTask } from 'pdfjs-dist';
import { loadPdf } from './pdf-runtime';
import { useNearViewport } from './use-near-viewport';
import type { SelectionRequest, SelectionResult, Language, SentenceMatch, PdfSource, PdfKeyboardCommand } from '../shared/types';
import { TexContent } from './TexContent';
import { pickPdfSentence, findPdfQuote, findPdfCommentBoxes, quoteScore, type TextBox } from './pdf-selection';
import { mouseFlips, revealSentence, selectionContainsPoint, type InteractionSettings } from '../shared/interaction';
import './pdf-text-layer.css';

type Comment = (request: SelectionRequest, point: { x: number; y: number }) => void;
type Select = (request: SelectionRequest) => Promise<SelectionResult | undefined>;
interface Mark { key: string; page: number; boxes: TextBox[]; request: SelectionRequest }
interface Flip extends Mark { paragraphId: string; targetLanguage: Language; sentences: SentenceMatch[] }
const noFlips: Flip[] = [];
const noBoxes: TextBox[] = [];

const Page = memo(function Page({ document, number, scale, initialSize, language, resetKey, mouseMode, onComment, onSelect, commentQuotes, flips, toggleFlip, restoreFlip, mark, onMark }: {
  document: PDFDocumentProxy; number: number; scale: number; initialSize: { width: number; height: number }; language: Language;
  resetKey: number; mouseMode: InteractionSettings['mouse']; onComment: Comment; onSelect: Select;
  commentQuotes?: ReadonlySet<string>;
  flips: Flip[]; toggleFlip: (entry: Flip) => void; restoreFlip: (key: string) => void;
  mark?: Mark; onMark: (mark: Mark) => void;
}) {
  const { host, near: visible } = useNearViewport<HTMLDivElement>('700px');
  const canvas = useRef<HTMLCanvasElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const layerReady = useRef(false);
  const latestQuotes = useRef(commentQuotes);
  latestQuotes.current = commentQuotes;
  const [commentBoxes, setCommentBoxes] = useState(noBoxes);
  const updateCommentBoxes = useCallback((quotes?: ReadonlySet<string>) => {
    setCommentBoxes(layerReady.current && layer.current && host.current && quotes?.size
      ? findPdfCommentBoxes(layer.current, host.current, quotes, scale) : noBoxes);
  }, [host, scale]);
  const shifted = useRef(false);
  const [dimensions, setDimensions] = useState(initialSize);
  const size = { width: dimensions.width * scale, height: dimensions.height * scale };
  const [error, setError] = useState('');
  const requestVersion = useRef(0);
  useEffect(() => { requestVersion.current++; }, [resetKey]);
  useEffect(() => updateCommentBoxes(commentQuotes), [commentQuotes, updateCommentBoxes]);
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
      if (!disposed) { layerReady.current = true; updateCommentBoxes(latestQuotes.current); }
    }).catch(err => { if (!disposed && err.name !== 'RenderingCancelledException' && err.name !== 'AbortException') setError(err.message); });
    return () => {
      disposed = true; layerReady.current = false; task?.cancel(); text?.cancel();
      setCommentBoxes(noBoxes);
      surface.width = 0; surface.height = 0; target.replaceChildren();
      void (task?.promise ?? Promise.resolve()).catch(() => {}).finally(() => loadedPage?.cleanup());
    };
  }, [document, number, scale, visible, updateCommentBoxes]);

  async function select(event: React.MouseEvent<HTMLDivElement>, right = false) {
    if (!right && event.button !== 0) return;
    const modifier = shifted.current || event.shiftKey;
    shifted.current = false;
    const selection = window.getSelection();
    if (right && !selectionContainsPoint(selection, event.clientX, event.clientY)) selection?.removeAllRanges();
    const dragging = !!selection?.rangeCount && !selection.isCollapsed;
    if (dragging && !modifier && !right) {
      const range = selection!.getRangeAt(0);
      const stack = host.current?.closest('.pdf-stack');
      if (layer.current?.contains(range.startContainer) && layer.current.contains(range.endContainer)) {
        const rect = range.getBoundingClientRect();
        onComment({ language, quote: selection!.toString(), page: number }, { x: rect.left, y: rect.bottom });
        return;
      }
      if (stack?.contains(range.startContainer) && stack.contains(range.endContainer)) return;
      selection!.removeAllRanges();
    }
    const flipping = mouseFlips(mouseMode, right, modifier);
    const picked = pickPdfSentence(layer.current!, host.current!, event.clientX, event.clientY, scale);
    if (!picked?.boxes.length) return;
    if (right) event.preventDefault();
    const version = ++requestVersion.current;
    const result = await onSelect({ language, quote: picked.quote, page: number, x: picked.boxes[0].x, y: picked.boxes[0].y, interaction: flipping ? 'flip' : undefined });
    if (version !== requestVersion.current || !result) return;
    const request = { language, paragraphId: result.source.id, quote: result.quote, sentenceIndices: result.selectedIndices };
    const key = `${number}:${result.source.id}:${result.selectedIndices?.join(',') ?? result.sentences.flatMap(match => match.sourceIndices).join(',')}`;
    onMark({ key, page: number, boxes: picked.boxes, request });
    if (flipping && result.target && result.sentences.length) toggleFlip({ key, paragraphId: result.source.id, page: number, targetLanguage: result.target.language, sentences: result.sentences, boxes: picked.boxes, request });
  }

  return <div ref={host} className="pdf-page" data-page={number} style={size}
    onMouseDown={event => { shifted.current = event.shiftKey; if (event.shiftKey) window.getSelection()?.removeAllRanges(); }} onMouseUp={event => void select(event)} onContextMenu={event => { if (mouseMode !== 'shift-flip') void select(event, true); }}>
    {visible && <><canvas ref={canvas} width={0} height={0} style={size} /><div ref={layer} className="textLayer" /></>}
    {visible && commentBoxes.map((box, i) => <div key={i} className="pdf-comment-mark" style={{ left: box.x * scale, top: box.y * scale, width: box.width * scale, height: box.height * scale }} />)}
    {visible && mark?.boxes.map((box, i) => <div key={`selected:${i}`} className="pdf-selection-mark" style={{ left: box.x * scale, top: box.y * scale, width: box.width * scale, height: box.height * scale }} />)}
    {visible && flips.map(entry => {
      const first = entry.boxes[0];
      const width = Math.min(Math.max(330, first.width * scale), size.width - 32);
      const left = Math.min(Math.max(16, first.x * scale - 10), size.width - width - 16);
      const restore = () => { requestVersion.current++; shifted.current = false; restoreFlip(entry.key); window.getSelection()?.removeAllRanges(); };
      const overlaySelect = async (event: React.MouseEvent<HTMLDivElement>, right = false) => {
        event.stopPropagation();
        if ((event.target as Element).closest('button') || !right && event.button !== 0) return;
        if (right) event.preventDefault();
        const result = await onSelect(entry.request);
        if (result) { onMark(entry); if (mouseFlips(mouseMode, right, event.shiftKey)) restore(); }
      };
      return <div key={entry.key} className="pdf-sentence-flip-group">
        {entry.boxes.map((box, i) => <div key={i} className="pdf-sentence-mark" style={{ left: box.x * scale, top: box.y * scale, width: box.width * scale, height: box.height * scale }} />)}
        <div className="pdf-sentence-flip" data-flipped="true" style={{ left, top: Math.max(4, Math.min(first.y * scale - 10, size.height - 230)), width }}
          onMouseDown={event => { event.stopPropagation(); shifted.current = false; }}
          onMouseUp={event => void overlaySelect(event)} onContextMenu={event => { if (mouseMode !== 'shift-flip') void overlaySelect(event, true); }} title="クリックで選択・反転">
          <div className="pdf-flip-heading"><span>{language.toUpperCase()} → {entry.targetLanguage.toUpperCase()}</span><small>{entry.sentences.some(s => s.estimated) ? '文対応は推定' : '対訳'}</small><button aria-label="元の文に戻す" onClick={restore}><X size={13} /></button></div>
          <div className="pdf-flip-text manuscript-prose" lang={entry.targetLanguage}><TexContent language={entry.targetLanguage} raw={entry.sentences.map(match => match.targetRaw).join(' ')} /></div>
        </div>
      </div>;
    })}
    {error && <div className="pdf-error">{error}</div>}
    <span className="page-index">{number}</span>
  </div>;
});

export const PdfViewer = memo(function PdfViewer({ data, language, scale, resetKey, mouseMode, commentQuotes, keyboardCommand, onComment, onSelect, onError }: {
  data: PdfSource; language: Language; scale: number; resetKey: number; mouseMode: InteractionSettings['mouse'];
  commentQuotes?: ReadonlySet<string>; keyboardCommand?: PdfKeyboardCommand; onComment: Comment; onSelect: Select; onError: (error: string) => void;
}) {
  const stack = useRef<HTMLDivElement>(null);
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [initialSize, setInitialSize] = useState({ width: 595, height: 842 });
  const [flips, setFlips] = useState<Flip[]>([]);
  const [mark, setMark] = useState<Mark>();
  const markRef = useRef<Mark | undefined>(undefined); markRef.current = mark;
  const handledCommand = useRef<number | undefined>(undefined);
  const textCache = useMemo(() => new Map<number, string>(), [document]);
  useEffect(() => { setFlips([]); setMark(undefined); }, [resetKey, data]);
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
    if (!document || !keyboardCommand || handledCommand.current === keyboardCommand.id) return;
    let disposed = false;
    void (async () => {
      try {
        const start = markRef.current?.page ?? 1;
        setMark(undefined);
        const order = [start, ...Array.from({ length: document.numPages }, (_, i) => i + 1).filter(page => page !== start).sort((a, b) => {
          const delta = keyboardCommand.direction < 0 ? -1 : 1;
          const distance = (page: number) => (page - start) * delta >= 0 ? Math.abs(page - start) : document.numPages + Math.abs(page - start);
          return distance(a) - distance(b);
        })].slice(0, 32);
        let chosen = 0, best = .82;
        for (const number of order) {
          if (disposed) return;
          let text = textCache.get(number);
          if (text === undefined) {
            const page = await document.getPage(number), content = await page.getTextContent();
            text = content.items.map(item => 'str' in item ? item.str : '').join(' ').slice(0, 200_000);
            textCache.set(number, text); while (textCache.size > 8) textCache.delete(textCache.keys().next().value!);
            if (!stack.current?.querySelector<HTMLCanvasElement>(`[data-page="${number}"] canvas`)?.width) page.cleanup();
          }
          const score = quoteScore(text, keyboardCommand.quote);
          if (score >= best) { best = score; chosen = number; }
          if (score === 1) break;
        }
        if (disposed) return;
        const node = stack.current?.querySelector<HTMLElement>(`[data-page="${chosen}"]`), area = stack.current?.closest<HTMLElement>('.document-scroll');
        if (!node || !area) throw new Error('PDF 内で文の位置を特定できませんでした。本文ビューで確認してください。');
        const bounds = node.getBoundingClientRect(), viewport = area.getBoundingClientRect();
        if (bounds.bottom < viewport.top || bounds.top > viewport.bottom) node.scrollIntoView({ block: 'start', behavior: 'instant' });
        let picked: ReturnType<typeof findPdfQuote>;
        const end = performance.now() + 5000;
        while (!disposed && performance.now() < end) {
          const layer = node.querySelector<HTMLElement>('.textLayer');
          if (layer) picked = findPdfQuote(layer, node, keyboardCommand.quote, scale);
          if (picked) break;
          await new Promise(resolve => setTimeout(resolve, 30));
        }
        if (disposed) return;
        if (!picked) throw new Error('PDF 内で文の位置を特定できませんでした。本文ビューで確認してください。');
        const result = keyboardCommand.selection;
        const key = `${chosen}:${result.source.id}:${result.selectedIndices?.join(',') ?? ''}`;
        const request = { language, paragraphId: result.source.id, quote: result.quote, sentenceIndices: result.selectedIndices };
        setMark({ key, page: chosen, boxes: picked.boxes, request });
        const pageTop = node.getBoundingClientRect().top;
        const top = Math.min(...picked.boxes.map(box => box.y));
        const bottom = Math.max(...picked.boxes.map(box => box.y + box.height));
        revealSentence(area, pageTop + top * scale, pageTop + bottom * scale);
        if (keyboardCommand.flip && result.target && result.sentences.length) toggleFlip({ key, paragraphId: result.source.id, page: chosen, targetLanguage: result.target.language, sentences: result.sentences, boxes: picked.boxes, request });
        handledCommand.current = keyboardCommand.id;
      } catch (error) { if (!disposed) onError((error as Error).message); }
    })();
    return () => { disposed = true; };
  }, [document, keyboardCommand, textCache, scale, language, toggleFlip, onError]);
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
  return <div ref={stack} className="pdf-stack">{Array.from({ length: document.numPages }, (_, i) => <Page key={i} document={document} number={i + 1} initialSize={initialSize} language={language} scale={scale} resetKey={resetKey} mouseMode={mouseMode} onComment={onComment} onSelect={onSelect} commentQuotes={commentQuotes} flips={pageFlips.get(i + 1) ?? noFlips} toggleFlip={toggleFlip} restoreFlip={restoreFlip} mark={mark?.page === i + 1 ? mark : undefined} onMark={setMark} />)}</div>;
});
