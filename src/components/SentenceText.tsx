import { Fragment, memo, useLayoutEffect, useMemo, useRef } from 'react';
import { splitSentences } from '../shared/sentences';
import type { Language, SentenceMatch } from '../shared/types';
import { TexContent } from './TexContent';
import { useTypesetting } from './PreviewContext';
import { texListBlocks } from '../shared/tex-list';
import { TexList } from './TexList';
import { captionLabel } from '../shared/float-labels';
import { markSentence, removalsBySentence, type ParagraphChange } from '../shared/revision-diff';

function StableSentence({ raw, label, translated, indices, index, language, code, selected, unread, flagged, changed, commented }: {
  raw: string; label?: string; translated?: string; indices: number[]; index: number; language: Language; code: boolean;
  selected: boolean; unread: boolean; flagged: boolean; changed: boolean; commented: boolean;
}) {
  const outer = useRef<HTMLSpanElement>(null), original = useRef<HTMLSpanElement>(null);
  const layer = useRef<HTMLSpanElement>(null), target = useRef<HTMLSpanElement>(null), indent = useRef<HTMLSpanElement>(null);
  const { documents, fonts } = useTypesetting();
  useLayoutEffect(() => {
    if (!translated || code || !outer.current || !layer.current || !target.current || !original.current) return;
    const container = outer.current.closest<HTMLElement>('p,pre'); if (!container) return;
    if (original.current.querySelector('.embedded-figure')) { outer.current.dataset.layout = 'figure'; return; }
    if (original.current.querySelector('.display-math,.tex-table')) { outer.current.dataset.layout = 'expanded'; return; }
    let disposed = false, lastSize = '';
    function measure() {
      if (disposed || !container || !outer.current || !layer.current || !target.current || !original.current || !indent.current) return;
      const style = getComputedStyle(container), size = `${container.clientWidth}:${style.fontSize}:${style.lineHeight}`;
      lastSize = size;
      outer.current.dataset.layout = 'measuring';
      const parent = container.getBoundingClientRect();
      const source = [...original.current.getClientRects()].filter(r => r.width > .1 && r.height > .1);
      if (!source.length) { outer.current.dataset.layout = 'expanded'; return; }
      const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 2;
      layer.current.style.width = `${container.clientWidth}px`;
      layer.current.style.left = '0px'; layer.current.style.top = '0px';
      indent.current.style.width = `${Math.max(0, source[0].left - parent.left)}px`;
      indent.current.style.height = `${lineHeight}px`;
      const translatedRects = [...target.current.getClientRects()].filter(r => r.width > .1 && r.height > .1);
      const first = translatedRects[0];
      if (!first) { outer.current.dataset.layout = 'expanded'; return; }
      const offset = source[0].top - first.top;
      const fits = translatedRects.length <= source.length && translatedRects.every((rect, i) => {
        const available = source[i];
        return available && rect.left >= available.left - .75 && rect.right <= available.right + .75 && Math.abs(rect.top + offset - available.top) < Math.max(2, lineHeight * .2);
      });
      layer.current.style.top = `${offset}px`;
      outer.current.dataset.layout = fits ? 'preserved' : 'expanded';
    }
    measure();
    const observer = new ResizeObserver(() => {
      const style = getComputedStyle(container);
      if (`${container.clientWidth}:${style.fontSize}:${style.lineHeight}` !== lastSize) measure();
    });
    observer.observe(container);
    document.fonts.addEventListener('loadingdone', measure);
    return () => { disposed = true; observer.disconnect(); document.fonts.removeEventListener('loadingdone', measure); };
  }, [raw, translated, code, documents, fonts]);
  const marks = [commented && 'コメントあり', flagged && 'あとで確認', changed && 'Pull で変更'].filter(Boolean).join('・');
  return <span ref={outer} className={`sentence${translated ? ' sentence-flipped' : ''}${selected ? ' sentence-selected' : ''}${unread ? ' sentence-unread' : ''}${flagged ? ' sentence-flagged' : ''}${changed ? ' sentence-pulled' : ''}${commented ? ' sentence-commented' : ''}`} data-sentence={index} data-source-indices={indices.join(',')} data-flipped={!!translated} data-selected={selected} data-layout={translated ? code ? 'expanded' : 'measuring' : undefined} title={marks || '文を選択・反転'}>
    <span ref={original} className="sentence-original">{code ? raw : <TexContent raw={raw} label={label} translation={translated ? { raw: translated, language } : undefined} />}</span>
    {translated && <span ref={layer} className="sentence-translation"><span ref={indent} className="sentence-indent" aria-hidden="true" /><span ref={target} lang={language} className={`sentence-translated-content${code ? '' : ' manuscript-prose'}`}>{code ? translated : <TexContent raw={translated} language={language} omitGraphics />}</span></span>}
  </span>;
}

/** `change`: words added and removed since the revision the preview compares with, marked in each sentence. */
export const SentenceText = memo(function SentenceText({ raw, matches, language, code = false, selectedIndices = [], readingMask, reviewMask, commentMask, change }: {
  raw: string; matches: SentenceMatch[]; language: Language; code?: boolean; selectedIndices?: number[]; readingMask?: string; reviewMask?: string; commentMask?: string;
  change?: Extract<ParagraphChange, { kind: 'modified' }>;
}) {
  const blocks = useMemo(() => texListBlocks(raw), [raw]);
  const sentences = useMemo(() => splitSentences(raw, blocks), [raw, blocks]);
  const removals = useMemo(() => change && removalsBySentence(sentences, change.removed), [change, sentences]);
  const { language: documentLanguage, documents } = useTypesetting();
  const byBlock = useMemo(() => {
    const grouped = new Map<number, typeof sentences>();
    if (blocks) for (const sentence of sentences) {
      const start = sentence.listBlock!;
      const group = grouped.get(start);
      if (group) group.push(sentence);
      else grouped.set(start, [sentence]);
    }
    return grouped;
  }, [blocks, sentences]);
  function prose(parts: typeof sentences) {
    let cursor = 0;
    const rendered = parts.map(sentence => {
      const flipped = matches.find(match => match.sourceIndices.includes(sentence.index));
      if (flipped && flipped.sourceIndices[0] !== sentence.index) return null;
      const indices = flipped?.sourceIndices ?? [sentence.index];
      const end = sentences[indices.at(-1)!]?.end ?? sentence.end;
      const gap = code ? raw.slice(cursor, sentence.start) : '';
      // A caption's sentence is rendered from rewritten TeX, so only its paragraph shows that it changed.
      const source = code ? raw.slice(sentence.start, end) : flipped?.sourceRaw ?? sentence.renderRaw
        ?? (change ? markSentence(raw, sentence.start, sentence.end, change.added, removals?.get(sentence.index) ?? []) : sentence.raw);
      cursor = end;
      const marks = reviewMask ? indices.reduce((mask, index) => mask | Number(reviewMask[index] ?? 0), 0) : 0;
      return <Fragment key={sentence.index}>{gap}<StableSentence raw={source} label={!code && sentence.caption ? captionLabel(sentence.caption, documentLanguage, documents[documentLanguage]) : undefined} translated={flipped?.targetRaw} indices={indices} index={sentence.index} language={language} code={code} selected={indices.some(index => selectedIndices.includes(index))} unread={indices.some(index => readingMask?.[index] === '0')} flagged={!!(marks & 1)} changed={!!(marks & 2)} commented={!!commentMask && indices.some(index => commentMask[index] === '1')} />{code ? null : ' '}</Fragment>;
    });
    return <>{rendered}{code ? raw.slice(cursor) : null}</>;
  }
  if (code) return <pre>{prose(sentences)}</pre>;
  if (!blocks) return <p>{prose(sentences)}</p>;
  return <TexList blocks={blocks} text={start => <p>{prose(byBlock.get(start) ?? [])}</p>} label={label => <TexContent raw={label} omitGraphics />} />;
});
