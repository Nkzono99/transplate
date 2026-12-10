import { splitSentences } from '../shared/sentences';
import { normalize } from '../shared/manuscript-text';
export interface TextBox { x: number; y: number; width: number; height: number }
function textRuns(layer: HTMLElement) {
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  const runs: { node: Text; start: number; end: number }[] = [];
  let text = '', previous: DOMRect | undefined;
  while (walker.nextNode()) {
    const node = walker.currentNode as Text; if (!node.length) continue;
    const range = document.createRange(); range.selectNodeContents(node);
    const rect = range.getBoundingClientRect(); if (!rect.width || !rect.height) continue;
    if (previous) {
      const heading = rect.top > previous.bottom && Math.abs(rect.height - previous.height) > Math.min(rect.height, previous.height) * .15;
      text += heading || rect.top - previous.bottom > Math.max(rect.height, previous.height) * 1.1 || rect.top < previous.top - previous.height ? '\n\n' : ' ';
    }
    runs.push({ node, start: text.length, end: text.length + node.length }); text += node.textContent; previous = rect;
  }
  return { text, runs };
}
function boxesFor(runs: ReturnType<typeof textRuns>['runs'], page: HTMLElement, start: number, end: number, scale: number) {
  const first = runs.find(run => run.end > start), last = [...runs].reverse().find(run => run.start < end);
  if (!first || !last) return [];
  const range = document.createRange(); range.setStart(first.node, Math.max(0, start - first.start)); range.setEnd(last.node, Math.min(last.node.length, end - last.start));
  const bounds = page.getBoundingClientRect();
  return [...range.getClientRects()].filter(rect => rect.width > 0 && rect.height > 0).map(rect => ({ x: (rect.x - bounds.x) / scale, y: (rect.y - bounds.y) / scale, width: rect.width / scale, height: rect.height / scale }));
}
export function quoteScore(text: string, quote: string) {
  const hay = normalize(text), needle = normalize(quote); if (!needle) return 0;
  if (hay.includes(needle)) return 1;
  if (needle.length < 12) return 0;
  const grams = new Set(Array.from({ length: needle.length - 3 }, (_, i) => needle.slice(i, i + 4)));
  const size = grams.size;
  for (let i = 0; i < hay.length - 3 && grams.size; i++) grams.delete(hay.slice(i, i + 4));
  return (size - grams.size) / size;
}
export function findPdfQuote(layer: HTMLElement, page: HTMLElement, quote: string, scale: number) {
  const { text, runs } = textRuns(layer);
  const candidates = splitSentences(text).map(sentence => ({ sentence, score: quoteScore(sentence.raw, quote) })).sort((a, b) => b.score - a.score);
  const best = candidates[0]; if (!best || best.score < .82 || best.score < 1 && candidates[1]?.score > best.score - .12) return;
  const boxes = boxesFor(runs, page, best.sentence.start, best.sentence.end, scale);
  return boxes.length ? { quote: best.sentence.raw, boxes } : undefined;
}

export function findPdfCommentBoxes(layer: HTMLElement, page: HTMLElement, quotes: ReadonlySet<string>, scale: number) {
  const { text, runs } = textRuns(layer);
  return splitSentences(text).flatMap(sentence => quotes.has(normalize(sentence.raw))
    ? boxesFor(runs, page, sentence.start, sentence.end, scale) : []);
}
/** Locate the sentence under the pointer or the selected text, preserving wrapped lines. */
export function pickPdfSentence(layer: HTMLElement, page: HTMLElement, x: number, y: number, scale: number) {
  const { text, runs } = textRuns(layer); if (!runs.length) return;
  function offset(node: Node, position: number) {
    const exact = runs.find(run => run.node === node); if (exact) return exact.start + position;
    const point = document.createRange(); point.setStart(node, position); point.collapse(true);
    for (const run of runs) { const end = document.createRange(); end.setStart(run.node, run.node.length); end.collapse(true); if (point.compareBoundaryPoints(Range.START_TO_START, end) <= 0) return run.start; }
    return text.length;
  }
  const selected = window.getSelection();
  const range = selected?.rangeCount && !selected.isCollapsed ? selected.getRangeAt(0) : document.caretRangeFromPoint(x, y);
  if (!range || !layer.contains(range.startContainer) || !layer.contains(range.endContainer)) return;
  const from = offset(range.startContainer, range.startOffset), to = offset(range.endContainer, range.endOffset);
  const sentences = splitSentences(text).filter(sentence => from === to ? sentence.start <= from && sentence.end >= from : sentence.start < to && sentence.end > from);
  if (!sentences.length) return;
  return { quote: sentences.map(sentence => sentence.raw).join(' '), boxes: sentences.flatMap(sentence => boxesFor(runs, page, sentence.start, sentence.end, scale)) };
}
