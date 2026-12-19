import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { foldText, locateOffset, type TextMatch } from '../shared/find';

/** Text the reader does not see: MathML copies, controls, figure placeholders, and the hidden side of a flipped sentence. */
const hidden = '.katex-mathml,.paragraph-action,.embedded-figure,[aria-hidden="true"],.sentence[data-flipped="true"]:not([data-layout="figure"])>.sentence-original,.sentence[data-layout="figure"]>.sentence-translation';
const isTouchDevice = () => window.transplate?.platform === 'web' || matchMedia('(pointer: coarse)').matches;
const yieldToInput = () => new Promise<void>(resolve => setTimeout(resolve, 0));
const sliceBudgetMs = 6;

interface CachedTextIndex {
  nodes: Text[];
  starts: number[];
  haystack: string;
}

function customHighlights() {
  return typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined' ? CSS.highlights : undefined;
}

function clearHighlights() {
  const highlights = customHighlights();
  if (!highlights) return;
  highlights.delete('find-match');
  highlights.delete('find-current');
}

function matchToRange(nodes: Text[], match: TextMatch | undefined): Range | null {
  if (!match) return null;
  const startNode = nodes[match.start[0]], endNode = nodes[match.end[0]];
  if (!startNode?.isConnected || !endNode?.isConnected) return null;
  const startLen = startNode.nodeValue?.length ?? 0, endLen = endNode.nodeValue?.length ?? 0;
  if (match.start[1] > startLen || match.end[1] > endLen) return null;
  const range = new Range();
  range.setStart(startNode, match.start[1]);
  range.setEnd(endNode, match.end[1]);
  return range;
}

function updateHighlights(nodes: Text[], matches: TextMatch[], currentIndex: number, maxWindow: number) {
  const highlights = customHighlights();
  if (!highlights) return;
  if (!matches.length) { clearHighlights(); return; }
  const center = Math.max(0, currentIndex);
  const start = matches.length <= maxWindow ? 0 : Math.max(0, Math.min(matches.length - maxWindow, center - (maxWindow >> 1)));
  const end = Math.min(matches.length, start + maxWindow);
  const windowRanges: Range[] = [];
  for (let i = start; i < end; i++) {
    const range = matchToRange(nodes, matches[i]);
    if (range) windowRanges.push(range);
  }
  if (windowRanges.length) highlights.set('find-match', new Highlight(...windowRanges));
  else highlights.delete('find-match');
  const active = matchToRange(nodes, matches[currentIndex]);
  if (active) highlights.set('find-current', new Highlight(active));
  else highlights.delete('find-current');
}

async function buildIndexAsync(root: HTMLElement, isCanceled: () => boolean): Promise<CachedTextIndex | null> {
  const nodes: Text[] = [];
  const starts: number[] = [];
  const folded: string[] = [];
  let total = 0;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: node => {
      if (node.nodeType === Node.ELEMENT_NODE) {
        return (node as Element).matches(hidden) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
      }
      return node.nodeValue ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  let sliceStart = performance.now();
  let steps = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    const value = text.nodeValue!;
    nodes.push(text);
    starts.push(total);
    total += value.length;
    folded.push(foldText(value));
    if (++steps >= 250) {
      steps = 0;
      if (performance.now() - sliceStart >= sliceBudgetMs) {
        await yieldToInput();
        if (isCanceled()) return null;
        sliceStart = performance.now();
      }
    }
  }
  return { nodes, starts, haystack: folded.join('') };
}

async function findMatchesAsync(index: CachedTextIndex, query: string, isCanceled: () => boolean, limit = 5000): Promise<TextMatch[] | null> {
  const needle = foldText(query);
  if (!needle.trim()) return [];
  const { starts, haystack } = index;
  const matches: TextMatch[] = [];
  let sliceStart = performance.now();
  let steps = 0;
  for (let at = haystack.indexOf(needle); at >= 0 && matches.length < limit; at = haystack.indexOf(needle, at + needle.length)) {
    matches.push({ start: locateOffset(starts, at, false), end: locateOffset(starts, at + needle.length, true) });
    if (++steps >= 128) {
      steps = 0;
      if (performance.now() - sliceStart >= sliceBudgetMs) {
        await yieldToInput();
        if (isCanceled()) return null;
        sliceStart = performance.now();
      }
    }
  }
  return matches;
}

function matchBlock(nodes: Text[], match: TextMatch): Element | null {
  const parent = nodes[match.start[0]]?.parentElement;
  return parent?.closest('.paragraph-group,.pdf-page,h1') ?? parent ?? null;
}

/** O(log N) lookup of the first match whose block reaches into or below the viewport top. */
function findFirstVisibleMatch(root: HTMLElement, nodes: Text[], matches: TextMatch[]): number {
  if (!matches.length) return -1;
  const top = root.getBoundingClientRect().top;
  let low = 0, high = matches.length - 1, answer = 0;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const block = matchBlock(nodes, matches[mid]);
    const bottom = block ? block.getBoundingClientRect().bottom : top;
    if (bottom > top) { answer = mid; high = mid - 1; }
    else low = mid + 1;
  }
  return answer;
}

/** Positions come from paragraph boxes in small async chunks so typing and scrolling are never blocked. */
async function markPositionsAsync(root: HTMLElement, nodes: Text[], matches: TextMatch[], isCanceled: () => boolean): Promise<number[] | null> {
  if (!matches.length) return [];
  const top = root.getBoundingClientRect().top - root.scrollTop;
  const height = Math.max(1, root.scrollHeight);
  const seen = new Set<Element>();
  const elements: Element[] = [];
  for (const match of matches) {
    const element = matchBlock(nodes, match);
    if (element && !seen.has(element)) { seen.add(element); elements.push(element); }
  }
  const marks = new Set<number>();
  let sliceStart = performance.now();
  for (let i = 0; i < elements.length; i++) {
    const y = elements[i].getBoundingClientRect().top - top;
    marks.add(Math.round(Math.min(1, Math.max(0, y / height)) * 400) / 4);
    if ((i & 31) === 31 && performance.now() - sliceStart >= sliceBudgetMs) {
      await yieldToInput();
      if (isCanceled()) return null;
      sliceStart = performance.now();
    }
  }
  return [...marks];
}

function isFigureOnlyMutation(record: MutationRecord) {
  const node = record.target;
  const element = node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement;
  return !!element?.closest('.embedded-figure');
}

export function FindBar({ scroller, focusRequest, onClose }: { scroller: RefObject<HTMLElement | null>; focusRequest: number; onClose(): void }) {
  const input = useRef<HTMLInputElement>(null);
  const indexCache = useRef<CachedTextIndex | null>(null);
  const matchesRef = useRef<TextMatch[]>([]);
  const searchToken = useRef(0);
  const [query, setQuery] = useState('');
  const activeQueryRef = useRef('');
  const composing = useRef(false);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [state, setState] = useState({ count: 0, current: -1, marks: [] as number[] });
  const [track, setTrack] = useState({ top: 0, height: 0 });
  const current = useRef(-1);
  const touch = isTouchDevice();
  const maxHighlightRanges = touch ? 40 : 200;
  const debounceMs = touch ? 260 : 120;

  const reveal = useCallback((index: number, scroll = true) => {
    const root = scroller.current, cache = indexCache.current;
    const match = matchesRef.current[index];
    current.current = index;
    setState(previous => ({ ...previous, current: index }));
    if (cache) updateHighlights(cache.nodes, matchesRef.current, index, maxHighlightRanges);
    if (!scroll || !match || !root || !cache) return;
    const range = matchToRange(cache.nodes, match);
    if (!range) return;
    // Scroll only the manuscript container directly; scrollIntoView() shifts Safari's visual viewport and keyboard on iPad.
    const box = root.getBoundingClientRect();
    let rect = range.getBoundingClientRect();
    if (!rect.height) {
      const group = matchBlock(cache.nodes, match);
      const groupRect = group?.getBoundingClientRect();
      if (groupRect) {
        root.scrollTop = Math.max(0, root.scrollTop + groupRect.top + groupRect.height / 2 - (box.top + root.clientHeight / 2));
        rect = range.getBoundingClientRect();
      }
    }
    if (rect.height && (rect.top < box.top + 20 || rect.bottom > box.bottom - 20)) {
      root.scrollTop = Math.max(0, root.scrollTop + rect.top + rect.height / 2 - (box.top + root.clientHeight / 2));
    }
  }, [scroller, maxHighlightRanges]);

  const runSearch = useCallback(async (fresh: boolean, term: string) => {
    const token = ++searchToken.current;
    const isCanceled = () => token !== searchToken.current;
    activeQueryRef.current = term;
    const root = scroller.current;
    if (!root || !term.trim()) {
      matchesRef.current = [];
      current.current = -1;
      clearHighlights();
      setState({ count: 0, current: -1, marks: [] });
      return;
    }
    let cache = indexCache.current;
    if (!cache) {
      cache = await buildIndexAsync(root, isCanceled);
      if (!cache || isCanceled()) return;
      indexCache.current = cache;
    }
    const matches = await findMatchesAsync(cache, term, isCanceled);
    if (!matches || isCanceled()) return;
    matchesRef.current = matches;
    if (fresh) {
      const nextIndex = matches.length ? findFirstVisibleMatch(root, cache.nodes, matches) : -1;
      current.current = nextIndex;
      setState({ count: matches.length, current: nextIndex, marks: [] });
      if (matches.length) reveal(nextIndex, true);
      else clearHighlights();
    } else {
      const nextIndex = matches.length ? Math.min(Math.max(0, current.current), matches.length - 1) : -1;
      current.current = nextIndex;
      updateHighlights(cache.nodes, matches, nextIndex, maxHighlightRanges);
      setState(previous => ({ ...previous, count: matches.length, current: nextIndex }));
    }
    if (!matches.length) return;
    await yieldToInput();
    if (isCanceled()) return;
    const marks = await markPositionsAsync(root, cache.nodes, matches, isCanceled);
    if (marks && !isCanceled()) setState(previous => ({ ...previous, marks }));
  }, [scroller, reveal, maxHighlightRanges]);

  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    let mutationTimer: ReturnType<typeof setTimeout> | undefined;
    // Language, mode and PDF text layers replace the text; ignore figure mounts/unmounts during scroll so searching never loops.
    const observer = new MutationObserver(records => {
      if (records.every(isFigureOnlyMutation)) return;
      indexCache.current = null;
      if (!activeQueryRef.current.trim()) return;
      clearTimeout(mutationTimer);
      mutationTimer = setTimeout(() => { void runSearch(false, activeQueryRef.current); }, 250);
    });
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    const remeasure = () => {
      const cache = indexCache.current;
      if (!cache || !matchesRef.current.length) return;
      const token = searchToken.current;
      void markPositionsAsync(root, cache.nodes, matchesRef.current, () => token !== searchToken.current)
        .then(marks => { if (marks && token === searchToken.current) setState(previous => ({ ...previous, marks })); });
    };
    root.addEventListener('scrollend', remeasure);
    return () => { observer.disconnect(); clearTimeout(mutationTimer); root.removeEventListener('scrollend', remeasure); };
  }, [scroller, runSearch]);
  useLayoutEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const place = () => setTrack({ top: root.offsetTop, height: root.clientHeight });
    place();
    const observer = new ResizeObserver(place); observer.observe(root);
    return () => observer.disconnect();
  }, [scroller]);
  useEffect(() => { input.current?.focus({ preventScroll: true }); input.current?.select(); }, [focusRequest]);
  useEffect(() => () => {
    ++searchToken.current;
    clearTimeout(debounceTimer.current);
    clearHighlights();
  }, []);

  const scheduleQuery = (next: string, immediate = false) => {
    // Cancel any in-flight search work immediately so editing the search box is never blocked.
    ++searchToken.current;
    clearTimeout(debounceTimer.current);
    if (!next.trim()) {
      void runSearch(true, '');
      return;
    }
    if (touch) clearHighlights();
    if (immediate) { void runSearch(true, next); return; }
    debounceTimer.current = setTimeout(() => { void runSearch(true, next); }, debounceMs);
  };

  const step = (delta: number) => {
    if (query !== activeQueryRef.current) {
      scheduleQuery(query, true);
      return;
    }
    if (state.count) reveal((Math.max(current.current, delta > 0 ? -1 : 0) + delta + state.count) % state.count, true);
  };
  return <>
    <div className="find-bar" role="search" aria-label="原稿内を検索">
      <input ref={input} value={query} placeholder="原稿内を検索" aria-label="検索する文字" spellCheck={false}
        onCompositionStart={() => { composing.current = true; ++searchToken.current; clearTimeout(debounceTimer.current); if (touch) clearHighlights(); }}
        onCompositionEnd={event => { composing.current = false; const next = event.currentTarget.value; setQuery(next); scheduleQuery(next); }}
        onChange={event => { const next = event.target.value; setQuery(next); if (!composing.current) scheduleQuery(next); }}
        onBlur={() => { composing.current = false; }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || composing.current || event.keyCode === 229) return;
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
