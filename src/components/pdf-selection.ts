import { splitSentences } from '../shared/sentences';

export interface TextBox { x: number; y: number; width: number; height: number }

/** Build a logical text range across PDF.js runs, including wrapped sentences. */
export function pickPdfSentence(layer: HTMLElement, page: HTMLElement, x: number, y: number, scale: number) {
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  const runs: { node: Text; start: number; end: number }[] = [];
  let text = '';
  let previous: DOMRect | undefined;
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (!node.length) continue;
    const range = document.createRange(); range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    if (previous) {
      const headingBreak = rect.top > previous.bottom && Math.abs(rect.height - previous.height) > Math.min(rect.height, previous.height) * .15;
      const paragraphBreak = headingBreak || rect.top - previous.bottom > Math.max(rect.height, previous.height) * 1.1 || rect.top < previous.top - previous.height;
      text += paragraphBreak ? '\n\n' : ' ';
    }
    runs.push({ node, start: text.length, end: text.length + node.length });
    text += node.textContent; previous = rect;
  }
  if (!runs.length) return;
  function offset(node: Node, position: number) {
    const exact = runs.find(run => run.node === node);
    if (exact) return exact.start + position;
    const point = document.createRange(); point.setStart(node, position); point.collapse(true);
    for (const run of runs) {
      const end = document.createRange(); end.setStart(run.node, run.node.length); end.collapse(true);
      if (point.compareBoundaryPoints(Range.START_TO_START, end) <= 0) return run.start;
    }
    return text.length;
  }
  const selected = window.getSelection();
  let range = selected?.rangeCount && !selected.isCollapsed ? selected.getRangeAt(0) : undefined;
  if (!range) range = document.caretRangeFromPoint(x, y) ?? undefined;
  if (!range || !layer.contains(range.startContainer) || !layer.contains(range.endContainer)) return;
  const from = offset(range.startContainer, range.startOffset), to = offset(range.endContainer, range.endOffset);
  const sentences = splitSentences(text).filter(sentence => from === to ? sentence.start <= from && sentence.end >= from : sentence.start < to && sentence.end > from);
  if (!sentences.length) return;
  const bounds = page.getBoundingClientRect();
  const boxes: TextBox[] = [];
  for (const sentence of sentences) {
    const first = runs.find(run => run.end > sentence.start), last = [...runs].reverse().find(run => run.start < sentence.end);
    if (!first || !last) continue;
    const exact = document.createRange();
    exact.setStart(first.node, Math.max(0, sentence.start - first.start));
    exact.setEnd(last.node, Math.min(last.node.length, sentence.end - last.start));
    for (const rect of exact.getClientRects()) if (rect.width > 0 && rect.height > 0) boxes.push({ x: (rect.x - bounds.x) / scale, y: (rect.y - bounds.y) / scale, width: rect.width / scale, height: rect.height / scale });
  }
  return { quote: sentences.map(sentence => sentence.raw).join(' '), boxes };
}
