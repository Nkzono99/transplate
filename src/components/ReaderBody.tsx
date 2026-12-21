import { memo, useMemo } from 'react';
import { MessageSquare, Plus } from 'lucide-react';
import type { Language, Paragraph, SelectionRequest, SentenceMatch, ManuscriptHeading } from '../shared/types';
import { SentenceText } from './SentenceText';
import { headingNumber } from '../shared/float-labels';
import { useTypesetting } from './PreviewContext';
import { TexContent } from './TexContent';
import type { ParagraphChange, RevisionDiff } from '../shared/revision-diff';

export type SentenceFlips = Record<string, { hash: string; targetHash: string; targetId: string; matches: SentenceMatch[] }>;
const noMatches: SentenceMatch[] = [];
const noHeadingRows: ManuscriptHeading[] = [];
const noSelection: number[] = [];

/** Paragraphs gone since the compared revision, struck through where they stood; they cannot be selected. */
function RemovedParagraphs({ raws }: { raws: string[] }) {
  return <>{raws.map((raw, index) => <div key={index} className="paragraph diff-removed" aria-label="削除された段落"><p><del className="diff-remove"><TexContent raw={raw} omitGraphics /></del></p></div>)}</>;
}

const ReaderParagraph = memo(function ReaderParagraph({ paragraph: p, headings, selectedIndices, matches, language, code, commentMask, onComment, readingMask, reviewMask, change, removedBefore }: {
  paragraph: Paragraph; headings: ManuscriptHeading[]; matches: SentenceMatch[]; language: Language;
  code: boolean; commentMask?: string; onComment(request: SelectionRequest): void;
  selectedIndices: number[]; readingMask?: string; reviewMask?: string; change?: ParagraphChange; removedBefore?: string[];
}) {
  const { documents } = useTypesetting();
  const text = <SentenceText raw={p.raw} matches={matches} language={language === 'ja' ? 'en' : 'ja'} code={code} selectedIndices={selectedIndices} readingMask={readingMask} reviewMask={reviewMask} commentMask={commentMask} change={change?.kind === 'modified' ? change : undefined} />;
  return <div className="paragraph-group">{headings.map(heading => <h2 key={heading.id} id={heading.id} data-heading={heading.id}>{heading.number && <span className="heading-number">{headingNumber(heading, language, documents[language])} </span>}{heading.title}</h2>)}
    {removedBefore && <RemovedParagraphs raws={removedBefore} />}
    <div className={`paragraph${change ? ` diff-${change.kind}` : ''}`} id={p.id} data-paragraph={p.id}>
      <button className="paragraph-action" title="反転せずに段落へコメント" aria-label={`段落 ${p.ordinal + 1} を添削`} onClick={() => onComment({ language, paragraphId: p.id, quote: p.text })}><Plus size={15} /></button>
      {text}
      <span className="paragraph-comments">{commentMask && <MessageSquare size={12} />}</span>
    </div>
  </div>;
});

/** Draft input and sidebar changes do not revisit the manuscript subtree. */
export const ReaderBody = memo(function ReaderBody({ paragraphs, headings, commentMasks, language, code, selectedId, selectedIndices, flips, onComment, readingMasks, reviewMasks, revision }: {
  paragraphs: Paragraph[]; headings: ManuscriptHeading[]; commentMasks?: ReadonlyMap<string, string>; language: Language; code: boolean;
  selectedId?: string; flips: SentenceFlips; onComment(request: SelectionRequest): void;
  selectedIndices?: number[]; readingMasks?: ReadonlyMap<string, string>; reviewMasks?: ReadonlyMap<string, string>; revision?: RevisionDiff;
}) {
  const { documents } = useTypesetting();
  const headingsByParagraph = useMemo(() => {
    const before = new Map<string, ManuscriptHeading[]>();
    for (const heading of headings) if (heading.paragraphId) {
      const list = before.get(heading.paragraphId) ?? []; list.push(heading); before.set(heading.paragraphId, list);
    }
    return before;
  }, [headings]);
  return <>{paragraphs.map(p => <ReaderParagraph key={p.id} paragraph={p} headings={headingsByParagraph.get(p.id) ?? noHeadingRows}
    selectedIndices={selectedId === p.id ? selectedIndices ?? noSelection : noSelection} matches={flips[p.id]?.matches ?? noMatches} language={language} code={code} readingMask={readingMasks?.get(p.id)} reviewMask={reviewMasks?.get(p.id)}
    commentMask={commentMasks?.get(p.id)} onComment={onComment} change={revision?.changes.get(p.id)} removedBefore={revision?.removed.get(p.id)} />)}
    {revision?.removed.get('') && <RemovedParagraphs raws={revision.removed.get('')!} />}
    {headings.filter(heading => !heading.paragraphId).map(heading => <div className="paragraph-group" key={heading.id}><h2 id={heading.id} data-heading={heading.id}>{heading.number && `${headingNumber(heading, language, documents[language])} `}{heading.title}</h2></div>)}
  </>;
});
