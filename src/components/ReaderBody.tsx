import { memo, useMemo } from 'react';
import { MessageSquare, Plus } from 'lucide-react';
import type { Language, Paragraph, ReviewComment, SelectionRequest, SentenceMatch, ManuscriptHeading } from '../shared/types';
import { SentenceText } from './SentenceText';

export type SentenceFlips = Record<string, { hash: string; targetHash: string; targetId: string; matches: SentenceMatch[] }>;
const noMatches: SentenceMatch[] = [];
const noHeadingRows: ManuscriptHeading[] = [];
const noSelection: number[] = [];

const ReaderParagraph = memo(function ReaderParagraph({ paragraph: p, headings, selectedIndices, matches, language, code, commented, onComment, readingMask }: {
  paragraph: Paragraph; headings: ManuscriptHeading[]; matches: SentenceMatch[]; language: Language;
  code: boolean; commented: boolean; onComment(request: SelectionRequest): void;
  selectedIndices: number[]; readingMask?: string;
}) {
  const text = <SentenceText raw={p.raw} matches={matches} language={language === 'ja' ? 'en' : 'ja'} code={code} selectedIndices={selectedIndices} readingMask={readingMask} />;
  return <div className="paragraph-group">{headings.map(heading => <h2 key={heading.id} id={heading.id} data-heading={heading.id}>{heading.number && <span className="heading-number">{heading.number} </span>}{heading.title}</h2>)}
    <div className="paragraph" id={p.id} data-paragraph={p.id}>
      <button className="paragraph-action" title="反転せずに段落へコメント" aria-label={`段落 ${p.ordinal + 1} を添削`} onClick={() => onComment({ language, paragraphId: p.id, quote: p.text })}><Plus size={15} /></button>
      {text}
      <span className="paragraph-comments">{commented && <MessageSquare size={12} />}</span>
    </div>
  </div>;
});

/** Draft input and sidebar changes do not revisit the manuscript subtree. */
export const ReaderBody = memo(function ReaderBody({ paragraphs, headings, comments, filter, language, code, selectedId, selectedIndices, flips, onComment, readingMasks }: {
  paragraphs: Paragraph[]; headings: ManuscriptHeading[]; comments: ReviewComment[]; filter: string; language: Language; code: boolean;
  selectedId?: string; flips: SentenceFlips; onComment(request: SelectionRequest): void;
  selectedIndices?: number[]; readingMasks?: ReadonlyMap<string, string>;
}) {
  const indexed = useMemo(() => {
    const byId = new Map(headings.map(heading => [heading.id, heading]));
    const before = new Map<string, ManuscriptHeading[]>();
    for (const heading of headings) if (heading.paragraphId) {
      const list = before.get(heading.paragraphId) ?? []; list.push(heading); before.set(heading.paragraphId, list);
    }
    return paragraphs.map(p => {
      const current = p.headingId ? byId.get(p.headingId) : undefined;
      return { p, headings: before.get(p.id) ?? noHeadingRows, fallback: current ? [current] : noHeadingRows, search: `${p.text} ${p.section} ${current?.number ?? ''}`.toLowerCase() };
    });
  }, [paragraphs, headings]);
  const shown = useMemo(() => { const query = filter.toLowerCase(); return indexed.filter(item => !query || item.search.includes(query)); }, [indexed, filter]);
  return <>{shown.map(({ p, headings: before, fallback }, index) => <ReaderParagraph key={p.id} paragraph={p} headings={before.length ? before : index === 0 || shown[index - 1].p.headingId !== p.headingId ? fallback : noHeadingRows}
    selectedIndices={selectedId === p.id ? selectedIndices ?? noSelection : noSelection} matches={flips[p.id]?.matches ?? noMatches} language={language} code={code} readingMask={readingMasks?.get(p.id)}
    commented={comments.some(c => c.file === p.file && c.line >= p.line - 8 && c.line <= p.endLine)} onComment={onComment} />)}
    {!filter && headings.filter(heading => !heading.paragraphId).map(heading => <div className="paragraph-group" key={heading.id}><h2 id={heading.id} data-heading={heading.id}>{heading.number && `${heading.number} `}{heading.title}</h2></div>)}
  </>;
});
