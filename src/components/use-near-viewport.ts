import { useEffect, useRef, useState } from 'react';

interface ScrollWatch {
  element: Element;
  root: Element;
  enterPx: number;
  leavePx: number;
  isNear: () => boolean;
  setNear: (value: boolean) => void;
}

/** One passive rAF-throttled scroll listener per scroller compensates for iPadOS delaying IntersectionObserver during momentum scroll. */
const scrollerWatches = new WeakMap<Element, { items: Set<ScrollWatch>; raf: number; onScroll: () => void }>();

function parsePx(margin: string) {
  const value = parseFloat(margin);
  return Number.isFinite(value) ? value : 600;
}

function subscribeScroll(watch: ScrollWatch) {
  let bucket = scrollerWatches.get(watch.root);
  if (!bucket) {
    const items = new Set<ScrollWatch>();
    const entry = {
      items,
      raf: 0,
      onScroll: () => {
        if (entry.raf) return;
        entry.raf = requestAnimationFrame(() => {
          entry.raf = 0;
          const rootRect = watch.root.getBoundingClientRect();
          for (const item of items) {
            const rect = item.element.getBoundingClientRect();
            const near = item.isNear();
            const margin = near ? item.leavePx : item.enterPx;
            const visible = rect.bottom >= rootRect.top - margin && rect.top <= rootRect.bottom + margin;
            if (visible !== near) item.setNear(visible);
          }
        });
      },
    };
    watch.root.addEventListener('scroll', entry.onScroll, { passive: true });
    scrollerWatches.set(watch.root, entry);
    bucket = entry;
  }
  bucket.items.add(watch);
  return () => {
    const current = scrollerWatches.get(watch.root);
    if (!current) return;
    current.items.delete(watch);
    if (!current.items.size) {
      cancelAnimationFrame(current.raf);
      watch.root.removeEventListener('scroll', current.onScroll);
      scrollerWatches.delete(watch.root);
    }
  };
}

export function useNearViewport<T extends Element>(enterMargin = '600px', leaveMargin?: string) {
  const host = useRef<T>(null);
  const [near, setNear] = useState(false);
  const nearRef = useRef(false);
  const update = (value: boolean) => {
    if (nearRef.current === value) return;
    nearRef.current = value;
    setNear(value);
  };
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const root = element.closest('.document-scroll');
    const enterPx = parsePx(enterMargin);
    const leavePx = parsePx(leaveMargin ?? enterMargin);
    const checkNow = () => {
      const bounds = root ? root.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
      const rect = element.getBoundingClientRect();
      if (rect.bottom >= bounds.top - enterPx && rect.top <= bounds.bottom + enterPx) update(true);
    };
    checkNow();
    const enterObserver = new IntersectionObserver(entries => {
      const hit = entries.some(entry => entry.isIntersecting);
      if (hit || !leaveMargin) update(hit);
    }, { root: root ?? null, rootMargin: enterMargin });
    enterObserver.observe(element);

    let leaveObserver: IntersectionObserver | undefined;
    if (leaveMargin) {
      leaveObserver = new IntersectionObserver(entries => {
        if (entries.every(entry => !entry.isIntersecting)) update(false);
      }, { root: root ?? null, rootMargin: leaveMargin });
      leaveObserver.observe(element);
    }

    const stopScroll = root ? subscribeScroll({ element, root, enterPx, leavePx, isNear: () => nearRef.current, setNear: update }) : undefined;
    return () => {
      enterObserver.disconnect();
      leaveObserver?.disconnect();
      stopScroll?.();
    };
  }, [enterMargin, leaveMargin]);
  return { host, near };
}
