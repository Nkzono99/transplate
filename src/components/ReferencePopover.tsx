import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { CitationEntry, Language } from '../shared/types';
import { mathRenderer } from '../shared/math-render';
import { useTypesetting } from './PreviewContext';

interface ActiveRef {
  element: HTMLElement;
  kind: 'equation' | 'cite';
  key: string;
  language: Language;
  pinned: boolean;
}

function ApaCitation({ entry }: { entry: CitationEntry }) {
  if (entry.raw) return <p className="ref-popover-apa">{entry.raw}</p>;
  const venue = entry.container && <>
    {entry.containerPrefix}
    {entry.containerItalic ? <em>{entry.container}</em> : entry.container}
    {entry.containerPrefix && entry.pages ? ` (pp. ${entry.pages}).` : <>
      {entry.volume && <>, <em>{entry.volume}</em>{entry.issue ? `(${entry.issue})` : ''}</>}
      {entry.pages && `, ${entry.pages}`}
      {'.'}
    </>}
  </>;
  return <p className="ref-popover-apa">
    {entry.authors && <>{entry.authors.replace(/\.$/, '')}. </>}
    ({entry.year ?? 'n.d.'}).
    {entry.title && <> {entry.titleItalic ? <em>{entry.title}</em> : entry.title}{entry.note ? ` ${entry.note}` : ''}. </>}
    {venue && <>{venue} </>}
    {entry.publisher && <>{entry.publisher.replace(/\.$/, '')}. </>}
    {(entry.doi || entry.url) && <span className="ref-popover-link">{entry.doi ?? entry.url}</span>}
  </p>;
}

/**
 * Floating preview for equation references and citations.
 * Opens on Apple Pencil / mouse hover, and pins open on pen / finger tap or click.
 */
export function ReferencePopover({ resetKey }: { resetKey: string }) {
  const { documents } = useTypesetting();
  const [active, setActive] = useState<ActiveRef | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number; ready: boolean }>({ left: 0, top: 0, ready: false });
  const popover = useRef<HTMLDivElement>(null);
  const activeRef = useRef<ActiveRef | null>(null);
  activeRef.current = active;
  const openTimer = useRef<number | undefined>(undefined);
  const closeTimer = useRef<number | undefined>(undefined);

  const clearTimers = useCallback(() => {
    clearTimeout(openTimer.current); openTimer.current = undefined;
    clearTimeout(closeTimer.current); closeTimer.current = undefined;
  }, []);

  const close = useCallback(() => {
    clearTimers();
    setActive(null);
  }, [clearTimers]);

  useEffect(() => { close(); }, [resetKey, close]);

  // Highlight the anchor element while its preview is visible.
  useEffect(() => {
    const element = active?.element;
    if (!element) return;
    element.dataset.active = 'true';
    return () => { delete element.dataset.active; };
  }, [active?.element]);

  const readRef = useCallback((target: EventTarget | null): Omit<ActiveRef, 'pinned'> | null => {
    const element = target instanceof Element ? target.closest<HTMLElement>('.tex-ref') : null;
    if (!element) return null;
    const kind = element.dataset.refKind;
    const key = element.dataset.refKey;
    const language = element.dataset.refLang as Language | undefined;
    if ((kind !== 'equation' && kind !== 'cite') || !key || (language !== 'ja' && language !== 'en')) return null;
    const tex = documents[language];
    if (kind === 'equation' && !tex?.equationLabels?.[key]) return null;
    if (kind === 'cite' && !tex?.citations?.[key]) return null;
    return { element, kind, key, language };
  }, [documents]);

  useEffect(() => {
    const onPointerOver = (event: PointerEvent) => {
      if (event.pointerType !== 'pen' && event.pointerType !== 'mouse') return;
      const target = readRef(event.target);
      if (!target) return;
      const current = activeRef.current;
      if (current?.pinned && current.element !== target.element) return;
      clearTimeout(closeTimer.current); closeTimer.current = undefined;
      if (current?.element === target.element) return;
      clearTimeout(openTimer.current);
      const delay = event.pointerType === 'pen' ? 100 : 180;
      openTimer.current = window.setTimeout(() => {
        if (!target.element.isConnected) return;
        setActive({ ...target, pinned: false });
      }, delay);
    };
    const onPointerOut = (event: PointerEvent) => {
      if (event.pointerType !== 'pen' && event.pointerType !== 'mouse') return;
      const refElement = event.target instanceof Element ? event.target.closest<HTMLElement>('.tex-ref') : null;
      if (!refElement) return;
      if (event.relatedTarget instanceof Node && (refElement.contains(event.relatedTarget) || popover.current?.contains(event.relatedTarget))) return;
      clearTimeout(openTimer.current); openTimer.current = undefined;
      if (activeRef.current && !activeRef.current.pinned) {
        clearTimeout(closeTimer.current);
        closeTimer.current = window.setTimeout(() => {
          if (activeRef.current && !activeRef.current.pinned) setActive(null);
        }, 180);
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!activeRef.current) return;
      const target = event.target as Node | null;
      if (target && (popover.current?.contains(target) || (target instanceof Element && target.closest('.tex-ref')))) return;
      close();
    };
    const onClick = (event: MouseEvent) => {
      const target = readRef(event.target);
      if (!target) return;
      const picked = window.getSelection();
      if (picked?.rangeCount && !picked.isCollapsed) return;
      event.preventDefault();
      event.stopPropagation();
      clearTimers();
      const current = activeRef.current;
      if (current && current.element === target.element && current.pinned) {
        setActive(null);
      } else {
        setActive({ ...target, pinned: true });
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && activeRef.current) {
        event.stopPropagation();
        close();
        return;
      }
      if (event.key === 'Enter' || event.key === ' ') {
        const target = readRef(event.target);
        if (!target) return;
        event.preventDefault();
        event.stopPropagation();
        clearTimers();
        setActive(current => current?.element === target.element && current.pinned ? null : { ...target, pinned: true });
      }
    };
    const onScroll = (event: Event) => {
      if (!activeRef.current) return;
      if (event.target instanceof Node && popover.current?.contains(event.target)) return;
      close();
    };
    const onResize = () => { if (activeRef.current) close(); };

    document.addEventListener('pointerover', onPointerOver);
    document.addEventListener('pointerout', onPointerOut);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      clearTimers();
      document.removeEventListener('pointerover', onPointerOver);
      document.removeEventListener('pointerout', onPointerOut);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [readRef, close, clearTimers]);

  useLayoutEffect(() => {
    if (!active || !popover.current || !active.element.isConnected) return;
    const anchor = active.element.getBoundingClientRect();
    const box = popover.current.getBoundingClientRect();
    const gap = 8, pad = 12;
    const above = anchor.top - box.height - gap;
    const below = anchor.bottom + gap;
    const top = above >= pad
      ? above
      : below + box.height <= window.innerHeight - pad
        ? below
        : Math.max(pad, window.innerHeight - box.height - pad);
    const desiredLeft = anchor.left + anchor.width / 2 - box.width / 2;
    const left = Math.max(pad, Math.min(window.innerWidth - box.width - pad, desiredLeft));
    setPosition({ left, top, ready: true });
  }, [active]);

  if (!active) return null;
  const tex = documents[active.language];
  const equation = active.kind === 'equation' ? tex?.equationLabels?.[active.key] : undefined;
  const citation = active.kind === 'cite' ? tex?.citations?.[active.key] : undefined;
  if (!equation && !citation) return null;

  const eqNumber = active.kind === 'equation' ? tex?.references?.[active.key] : undefined;
  const eqTag = eqNumber ? `(${eqNumber})` : equation?.tag;
  const mathHtml = equation ? mathRenderer.render(equation.tex.replace(/\\(?:textcolor|colorbox)\s*\{[^}]*\}/g, ''), true) : '';

  return <div
    ref={popover}
    className={`ref-popover ref-popover-${active.kind}`}
    role="note"
    aria-label={active.kind === 'equation' ? `数式 ${eqTag ?? active.key} のプレビュー` : `参考文献 ${active.key} のプレビュー`}
    style={{ left: position.left, top: position.top, visibility: position.ready ? 'visible' : 'hidden' }}
    onPointerEnter={() => { clearTimeout(closeTimer.current); closeTimer.current = undefined; }}
    onPointerLeave={event => {
      if (active.pinned || (event.pointerType !== 'pen' && event.pointerType !== 'mouse')) return;
      if (event.relatedTarget instanceof Node && active.element.contains(event.relatedTarget)) return;
      clearTimeout(closeTimer.current);
      closeTimer.current = window.setTimeout(() => {
        if (activeRef.current && !activeRef.current.pinned) setActive(null);
      }, 180);
    }}
  >
    <div className="ref-popover-header">
      <span className="ref-popover-label">{active.kind === 'equation' ? `式 ${eqTag ?? ''}`.trim() : '参考文献'}</span>
      {active.kind === 'cite' && <code className="ref-popover-key">{active.key}</code>}
      <button className="icon-button" aria-label="プレビューを閉じる" onClick={close}><X size={14} /></button>
    </div>
    <div className="ref-popover-body">
      {equation
        ? <div className="ref-popover-math"><span className="display-math"><span dangerouslySetInnerHTML={{ __html: mathHtml }} />{eqTag && <span className="equation-tags"><span>{eqTag}</span></span>}</span></div>
        : citation && <ApaCitation entry={citation} />}
    </div>
  </div>;
}
