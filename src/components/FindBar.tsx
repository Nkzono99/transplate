import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { foldText, locateOffset, type TextMatch } from '../shared/find';

/** Text the reader does not see: MathML copies, controls, figure placeholders, highlight overlays, and hidden flipped prose. */
const hidden = '.katex-mathml,.paragraph-action,.embedded-figure,.find-highlights,[aria-hidden="true"],.sentence[data-flipped="true"]:not([data-layout="figure"])>.sentence-original,.sentence[data-layout="figure"]>.sentence-translation';
const isTouchDevice = () => window.transplate?.platform === 'web' || matchMedia('(pointer: coarse)').matches;
const yieldToInput = () => new Promise<void>(resolve => setTimeout(resolve, 0));
const sliceBudgetMs = 6;
const maxDesktopHighlightRanges = 200;
const maxTouchOverlayMatches = 80;

interface CachedTextIndex {
  nodes: Text[];
  starts: number[];
  haystack: string;
}

interface HighlightRect {
  left: number;
  top: number;
  width: number;
  height: number;
  current: boolean;
}

function customHighlights() {
  return typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined' ? CSS.highlights : undefined;
}

function clearCustomHighlights() {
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

function updateDesktopHighlights(nodes: Text[], matches: TextMatch[], currentIndex: number) {
  const highlights = customHighlights();
  if (!highlights) return;
  if (!matches.length) { clearCustomHighlights(); return; }
  const center = Math.max(0, currentIndex);
  const start = matches.length <= maxDesktopHighlightRanges
    ? 0
    : Math.max(0, Math.min(matches.length - maxDesktopHighlightRanges, center - (maxDesktopHighlightRanges >> 1)));
  const end = Math.min(matches.length, start + maxDesktopHighlightRanges);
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

/** O(log N) lookup of the first match whose block reaches into or below `thresholdTop`. */
function findFirstMatchAtOrBelow(nodes: Text[], matches: TextMatch[], thresholdTop: number): number {
  let low = 0, high = matches.length - 1, answer = matches.length;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const block = matchBlock(nodes, matches[mid]);
    const bottom = block ? block.getBoundingClientRect().bottom : thresholdTop;
    if (bottom > thresholdTop) { answer = mid; high = mid - 1; }
    else low = mid + 1;
  }
  return answer;
}

/** O(log N) lookup of the last match whose block starts at or above `thresholdBottom`. */
function findLastMatchAtOrAbove(nodes: Text[], matches: TextMatch[], thresholdBottom: number): number {
  let low = 0, high = matches.length - 1, answer = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const block = matchBlock(nodes, matches[mid]);
    const top = block ? block.getBoundingClientRect().top : thresholdBottom;
    if (top < thresholdBottom) { answer = mid; low = mid + 1; }
    else high = mid - 1;
  }
  return answer;
}

/**
 * WebKit skips painting `::highlight()` over elements with `-webkit-user-select: none` (active in iPad long-press mode).
 * Measure only the matches near the viewport and render lightweight positioned boxes inside the scroll container instead.
 */
function computeOverlayRects(root: HTMLElement, nodes: Text[], matches: TextMatch[], currentIndex: number): HighlightRect[] {
  if (!matches.length) return [];
  const rootRect = root.getBoundingClientRect();
  const buffer = root.clientHeight * 0.6;
  const first = findFirstMatchAtOrBelow(nodes, matches, rootRect.top - buffer);
  const last = findLastMatchAtOrAbove(nodes, matches, rootRect.bottom + buffer);
  const indices: number[] = [];
  if (first <= last && first < matches.length) {
    const cappedEnd = Math.min(last, first + maxTouchOverlayMatches - 1);
    for (let i = first; i <= cappedEnd; i++) indices.push(i);
  }
  if (currentIndex >= 0 && currentIndex < matches.length && !indices.includes(currentIndex)) {
    indices.push(currentIndex);
  }
  const rects: HighlightRect[] = [];
  const offsetX = root.scrollLeft - rootRect.left;
  const offsetY = root.scrollTop - rootRect.top;
  for (const index of indices) {
    const range = matchToRange(nodes, matches[index]);
    if (!range) continue;
    const isCurrent = index === currentIndex;
    for (const box of range.getClientRects()) {
      if (box.width <= 0 || box.height <= 0) continue;
      rects.push({ left: box.left + offsetX, top: box.top + offsetY, width: box.width, height: box.height, current: isCurrent });
    }
  }
  return rects;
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

function isIgnoredMutation(record: MutationRecord) {
  const node = record.target;
  const element = node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement;
  if (element?.closest('.embedded-figure,.find-highlights')) return true;
  if (record.type === 'childList') {
    const changed = [...record.addedNodes, ...record.removedNodes];
    if (changed.length && changed.every(item => item instanceof Element && item.matches('.find-highlights'))) return true;
  }
  return false;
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
  const [overlayRects, setOverlayRects] = useState<HighlightRect[]>([]);
  const [track, setTrack] = useState({ top: 0, height: 0 });
  const current = useRef(-1);
  const touch = isTouchDevice();
  const debounceMs = touch ? 260 : 120;

  const paintHighlights = useCallback((index: number) => {
    const root = scroller.current, cache = indexCache.current;
    if (!root || !cache || !matchesRef.current.length) {
      if (touch) setOverlayRects([]);
      else clearCustomHighlights();
      return;
    }
    if (touch) setOverlayRects(computeOverlayRects(root, cache.nodes, matchesRef.current, index));
    else updateDesktopHighlights(cache.nodes, matchesRef.current, index);
  }, [scroller, touch]);

  const reveal = useCallback((index: number, scroll = true) => {
    const root = scroller.current, cache = indexCache.current;
    const match = matchesRef.current[index];
    current.current = index;
    setState(previous => ({ ...previous, current: index }));
    if (scroll && match && root && cache) {
      const range = matchToRange(cache.nodes, match);
      if (range) {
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
      }
    }
    paintHighlights(index);
  }, [scroller, paintHighlights]);

  const runSearch = useCallback(async (fresh: boolean, term: string) => {
    const token = ++searchToken.current;
    const isCanceled = () => token !== searchToken.current;
    activeQueryRef.current = term;
    const root = scroller.current;
    if (!root || !term.trim()) {
      matchesRef.current = [];
      current.current = -1;
      if (touch) setOverlayRects([]);
      else clearCustomHighlights();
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
      const firstVisible = matches.length ? findFirstMatchAtOrBelow(cache.nodes, matches, root.getBoundingClientRect().top) : -1;
      const nextIndex = matches.length ? (firstVisible < matches.length ? firstVisible : 0) : -1;
      current.current = nextIndex;
      setState({ count: matches.length, current: nextIndex, marks: [] });
      if (matches.length) reveal(nextIndex, true);
      else paintHighlights(-1);
    } else {
      const nextIndex = matches.length ? Math.min(Math.max(0, current.current), matches.length - 1) : -1;
      current.current = nextIndex;
      paintHighlights(nextIndex);
      setState(previous => ({ ...previous, count: matches.length, current: nextIndex }));
    }
    if (!matches.length) return;
    await yieldToInput();
    if (isCanceled()) return;
    const marks = await markPositionsAsync(root, cache.nodes, matches, isCanceled);
    if (marks && !isCanceled()) setState(previous => ({ ...previous, marks }));
  }, [scroller, reveal, paintHighlights, touch]);

  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    let mutationTimer: ReturnType<typeof setTimeout> | undefined;
    let scrollRaf = 0;
    // Language, mode and PDF text layers replace the text; ignore figure and highlight-overlay mutations so searching never loops.
    const observer = new MutationObserver(records => {
      if (records.every(isIgnoredMutation)) return;
      indexCache.current = null;
      if (!activeQueryRef.current.trim()) return;
      clearTimeout(mutationTimer);
      mutationTimer = setTimeout(() => { void runSearch(false, activeQueryRef.current); }, 250);
    });
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    const onScroll = () => {
      if (!touch || !matchesRef.current.length || scrollRaf) return;
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = 0;
        paintHighlights(current.current);
      });
    };
    const remeasure = () => {
      const cache = indexCache.current;
      if (!cache || !matchesRef.current.length) return;
      if (touch) paintHighlights(current.current);
      const token = searchToken.current;
      void markPositionsAsync(root, cache.nodes, matchesRef.current, () => token !== searchToken.current)
        .then(marks => { if (marks && token === searchToken.current) setState(previous => ({ ...previous, marks })); });
    };
    if (touch) root.addEventListener('scroll', onScroll, { passive: true });
    root.addEventListener('scrollend', remeasure);
    return () => {
      observer.disconnect();
      clearTimeout(mutationTimer);
      cancelAnimationFrame(scrollRaf);
      if (touch) root.removeEventListener('scroll', onScroll);
      root.removeEventListener('scrollend', remeasure);
    };
  }, [scroller, runSearch, paintHighlights, touch]);
  useLayoutEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const place = () => {
      setTrack({ top: root.offsetTop, height: root.clientHeight });
      if (touch && matchesRef.current.length) paintHighlights(current.current);
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(root);
    const content = root.querySelector('.paper,.pdf-stack');
    if (content) observer.observe(content);
    return () => observer.disconnect();
  }, [scroller, touch, paintHighlights]);
  useEffect(() => { input.current?.focus({ preventScroll: true }); input.current?.select(); }, [focusRequest]);
  useEffect(() => () => {
    ++searchToken.current;
    clearTimeout(debounceTimer.current);
    clearCustomHighlights();
  }, []);

  const scheduleQuery = (next: string, immediate = false) => {
    // Cancel any in-flight search work immediately so editing the search box is never blocked.
    ++searchToken.current;
    clearTimeout(debounceTimer.current);
    if (!next.trim()) {
      void runSearch(true, '');
      return;
    }
    if (touch) setOverlayRects([]);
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
    {touch && scroller.current && overlayRects.length > 0 && createPortal(
      <div className="find-highlights" aria-hidden="true">
        {overlayRects.map((rect, index) => <span key={index} className={rect.current ? 'find-highlight find-highlight-current' : 'find-highlight'} style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }} />)}
      </div>,
      scroller.current,
    )}
    <div className="find-bar" role="search" aria-label="原稿内を検索">
      <input ref={input} value={query} placeholder="原稿内を検索" aria-label="検索する文字" spellCheck={false}
        onCompositionStart={() => { composing.current = true; ++searchToken.current; clearTimeout(debounceTimer.current); if (touch) setOverlayRects([]); }}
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
