import { memo, useMemo } from 'react';
import { MessageSquare, Plus } from 'lucide-react';
import type { Language, Paragraph, ReviewComment, SelectionRequest, SentenceMatch } from '../shared/types';
import { SentenceText } from './SentenceText';

export type SentenceFlips = Record<string, { hash: string; targetHash: string; targetId: string; matches: SentenceMatch[] }>;
const noMatches: SentenceMatch[] = [];

const ReaderParagraph = memo(function ReaderParagraph({ paragraph: p, heading, selected, matches, language, code, commented, onComment }: {
  paragraph: Paragraph; heading: boolean; selected: boolean; matches: SentenceMatch[]; language: Language;
  code: boolean; commented: boolean; onComment(request: SelectionRequest): void;
}) {
  const text = <SentenceText raw={p.raw} matches={matches} language={language === 'ja' ? 'en' : 'ja'} code={code} />;
  return <div className="paragraph-group">{heading && <h2>{p.section}</h2>}
    <div className={`paragraph ${selected ? 'selected' : ''}`} id={p.id} data-paragraph={p.id}>
      <button className="paragraph-action" title="反転せずに段落へコメント" aria-label={`段落 ${p.ordinal + 1} を添削`} onClick={() => onComment({ language, paragraphId: p.id, quote: p.text })}><Plus size={15} /></button>
      {code ? <pre>{text}</pre> : <p>{text}</p>}
      <span className="paragraph-comments">{commented && <MessageSquare size={12} />}</span>
    </div>
  </div>;
});

/** Draft input and sidebar changes do not revisit the manuscript subtree. */
export const ReaderBody = memo(function ReaderBody({ paragraphs, comments, filter, language, code, selectedId, flips, onComment }: {
  paragraphs: Paragraph[]; comments: ReviewComment[]; filter: string; language: Language; code: boolean;
  selectedId?: string; flips: SentenceFlips; onComment(request: SelectionRequest): void;
}) {
  const shown = useMemo(() => paragraphs.filter(p => !filter || `${p.text} ${p.section}`.toLowerCase().includes(filter.toLowerCase())), [paragraphs, filter]);
  return <>{shown.map((p, index) => <ReaderParagraph key={p.id} paragraph={p} heading={index === 0 || shown[index - 1].section !== p.section}
    selected={selectedId === p.id} matches={flips[p.id]?.matches ?? noMatches} language={language} code={code}
    commented={comments.some(c => c.file === p.file && c.line >= p.line - 8 && c.line <= p.endLine)} onComment={onComment} />)}</>;
});
