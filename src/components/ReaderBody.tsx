import { memo, useMemo } from 'react';
import { MessageSquare, Plus } from 'lucide-react';
import type { Language, Paragraph, ReviewComment, SelectionRequest, SentenceMatch, ManuscriptHeading } from '../shared/types';
import { SentenceText } from './SentenceText';

export type SentenceFlips = Record<string, { hash: string; targetHash: string; targetId: string; matches: SentenceMatch[] }>;
const noMatches: SentenceMatch[] = [];
const noHeadingRows: ManuscriptHeading[] = [];
const noSelection: number[] = [];

const ReaderParagraph = memo(function ReaderParagraph({ paragraph: p, headings, selectedIndices, matches, language, code, commented, onComment, readingMask, reviewMask }: {
  paragraph: Paragraph; headings: ManuscriptHeading[]; matches: SentenceMatch[]; language: Language;
  code: boolean; commented: boolean; onComment(request: SelectionRequest): void;
  selectedIndices: number[]; readingMask?: string; reviewMask?: string;
}) {
  const text = <SentenceText raw={p.raw} matches={matches} language={language === 'ja' ? 'en' : 'ja'} code={code} selectedIndices={selectedIndices} readingMask={readingMask} reviewMask={reviewMask} />;
  return <div className="paragraph-group">{headings.map(heading => <h2 key={heading.id} id={heading.id} data-heading={heading.id}>{heading.number && <span className="heading-number">{heading.number} </span>}{heading.title}</h2>)}
    <div className="paragraph" id={p.id} data-paragraph={p.id}>
      <button className="paragraph-action" title="反転せずに段落へコメント" aria-label={`段落 ${p.ordinal + 1} を添削`} onClick={() => onComment({ language, paragraphId: p.id, quote: p.text })}><Plus size={15} /></button>
      {text}
      <span className="paragraph-comments">{commented && <MessageSquare size={12} />}</span>
    </div>
  </div>;
});

/** Draft input and sidebar changes do not revisit the manuscript subtree. */
export const ReaderBody = memo(function ReaderBody({ paragraphs, headings, comments, language, code, selectedId, selectedIndices, flips, onComment, readingMasks, reviewMasks }: {
  paragraphs: Paragraph[]; headings: ManuscriptHeading[]; comments: ReviewComment[]; language: Language; code: boolean;
  selectedId?: string; flips: SentenceFlips; onComment(request: SelectionRequest): void;
  selectedIndices?: number[]; readingMasks?: ReadonlyMap<string, string>; reviewMasks?: ReadonlyMap<string, string>;
}) {
  const headingsByParagraph = useMemo(() => {
    const before = new Map<string, ManuscriptHeading[]>();
    for (const heading of headings) if (heading.paragraphId) {
      const list = before.get(heading.paragraphId) ?? []; list.push(heading); before.set(heading.paragraphId, list);
    }
    return before;
  }, [headings]);
  return <>{paragraphs.map(p => <ReaderParagraph key={p.id} paragraph={p} headings={headingsByParagraph.get(p.id) ?? noHeadingRows}
    selectedIndices={selectedId === p.id ? selectedIndices ?? noSelection : noSelection} matches={flips[p.id]?.matches ?? noMatches} language={language} code={code} readingMask={readingMasks?.get(p.id)} reviewMask={reviewMasks?.get(p.id)}
    commented={comments.some(c => c.file === p.file && c.line >= p.line - 8 && c.line <= p.endLine)} onComment={onComment} />)}
    {headings.filter(heading => !heading.paragraphId).map(heading => <div className="paragraph-group" key={heading.id}><h2 id={heading.id} data-heading={heading.id}>{heading.number && `${heading.number} `}{heading.title}</h2></div>)}
  </>;
});
