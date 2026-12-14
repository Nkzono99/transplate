import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { findInTexts } from '../shared/find';

/** Text the reader does not see: MathML copies, controls, and the side of a flipped sentence that is hidden. */
const hidden = '.katex-mathml,.paragraph-action,[aria-hidden="true"],.sentence[data-flipped="true"]:not([data-layout="figure"])>.sentence-original,.sentence[data-layout="figure"]>.sentence-translation';

function textNodes(root: HTMLElement) {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: node => node.nodeValue && !node.parentElement?.closest(hidden) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT,
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
  return nodes;
}

/** Positions come from paragraph boxes: reading the text itself would lay out offscreen paragraphs. */
function markPositions(root: HTMLElement, ranges: Range[]) {
  const top = root.getBoundingClientRect().top - root.scrollTop, height = Math.max(1, root.scrollHeight);
  const boxes = new Map<Element, number>(), marks = new Set<number>();
  for (const range of ranges) {
    const element = range.startContainer.parentElement?.closest('.paragraph-group,.pdf-page,h1') ?? range.startContainer.parentElement;
    if (!element) continue;
    let y = boxes.get(element);
    if (y === undefined) { y = element.getBoundingClientRect().top - top; boxes.set(element, y); }
    marks.add(Math.round(Math.min(1, Math.max(0, y / height)) * 400) / 4);
  }
  return [...marks];
}

export function FindBar({ scroller, focusRequest, onClose }: { scroller: RefObject<HTMLElement | null>; focusRequest: number; onClose(): void }) {
  const input = useRef<HTMLInputElement>(null);
  const ranges = useRef<Range[]>([]);
  const [query, setQuery] = useState('');
  const [state, setState] = useState({ count: 0, current: -1, marks: [] as number[] });
  const [track, setTrack] = useState({ top: 0, height: 0 });
  const current = useRef(-1);

  const reveal = useCallback((index: number) => {
    const range = ranges.current[index], root = scroller.current;
    current.current = index;
    setState(previous => ({ ...previous, current: index }));
    if (!range || !root) { CSS.highlights.delete('find-current'); return; }
    CSS.highlights.set('find-current', new Highlight(range));
    range.startContainer.parentElement?.scrollIntoView({ block: 'center', behavior: 'instant' });
    const rect = range.getBoundingClientRect(), box = root.getBoundingClientRect();
    if (rect.height) root.scrollTop += rect.top + rect.height / 2 - (box.top + root.clientHeight / 2);
  }, [scroller]);

  const search = useCallback((fresh: boolean) => {
    const root = scroller.current;
    if (!root) return;
    const nodes = textNodes(root);
    const matches = findInTexts(nodes.map(node => node.nodeValue!), query);
    ranges.current = matches.map(match => {
      const range = new Range();
      range.setStart(nodes[match.start[0]], match.start[1]);
      range.setEnd(nodes[match.end[0]], match.end[1]);
      return range;
    });
    if (ranges.current.length) CSS.highlights.set('find-match', new Highlight(...ranges.current));
    else CSS.highlights.delete('find-match');
    const marks = markPositions(root, ranges.current);
    if (fresh) {
      // Like a browser, start from the first match on screen rather than the top of the manuscript.
      const top = root.getBoundingClientRect().top;
      const visible = ranges.current.findIndex(range => (range.startContainer.parentElement?.closest('.paragraph-group,.pdf-page') ?? range.startContainer.parentElement!).getBoundingClientRect().bottom > top);
      setState({ count: ranges.current.length, current: -1, marks });
      if (ranges.current.length) reveal(Math.max(0, visible));
      else { current.current = -1; CSS.highlights.delete('find-current'); }
    } else {
      const index = Math.min(current.current, ranges.current.length - 1);
      current.current = index;
      if (index >= 0) CSS.highlights.set('find-current', new Highlight(ranges.current[index]));
      else CSS.highlights.delete('find-current');
      setState({ count: ranges.current.length, current: index, marks });
    }
  }, [query, scroller, reveal]);

  useEffect(() => { search(true); }, [search]);
  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Language, mode and PDF text layers replace the text; keep the results in step without moving the view.
    const observer = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(() => search(false), 200); });
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    const remeasure = () => setState(previous => ({ ...previous, marks: markPositions(root, ranges.current) }));
    root.addEventListener('scrollend', remeasure);
    return () => { observer.disconnect(); clearTimeout(timer); root.removeEventListener('scrollend', remeasure); };
  }, [scroller, search]);
  useLayoutEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const place = () => setTrack({ top: root.offsetTop, height: root.clientHeight });
    place();
    const observer = new ResizeObserver(place); observer.observe(root);
    return () => observer.disconnect();
  }, [scroller]);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, [focusRequest]);
  useEffect(() => () => { CSS.highlights.delete('find-match'); CSS.highlights.delete('find-current'); }, []);

  const step = (delta: number) => { if (state.count) reveal((Math.max(current.current, delta > 0 ? -1 : 0) + delta + state.count) % state.count); };
  return <>
    <div className="find-bar" role="search" aria-label="原稿内を検索">
      <input ref={input} value={query} placeholder="原稿内を検索" aria-label="検索する文字" spellCheck={false}
        onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === 'Enter') { event.preventDefault(); step(event.shiftKey ? -1 : 1); }
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
        }} />
      <span className="find-count" aria-live="polite">{query.trim() ? `${state.count ? state.current + 1 : 0}/${state.count}` : ''}</span>
      <button className="icon-button" title="前へ (Shift+Enter)" aria-label="前の一致" disabled={!state.count} onClick={() => step(-1)}><ChevronUp size={15} /></button>
      <button className="icon-button" title="次へ (Enter)" aria-label="次の一致" disabled={!state.count} onClick={() => step(1)}><ChevronDown size={15} /></button>
      <button className="icon-button" title="閉じる (Esc)" aria-label="検索を閉じる" onClick={onClose}><X size={15} /></button>
    </div>
    {state.count > 0 && <div className="find-track" aria-hidden="true" style={{ top: track.top, height: track.height }}>
      {state.marks.map(mark => <span key={mark} style={{ top: `${mark}%` }} />)}
    </div>}
  </>;
}
