import type { Alignment, DocumentInfo, Paragraph, Project, ReviewComment, SelectionRequest, SelectionResult, SentenceMatch, TexContext } from './types';
import { normalize, readable } from './manuscript-text';
import { alignSentences, splitSentences, type Sentence } from './sentences';
import { expandTexMacros, resolveTexReferences } from './tex';

type SentenceData = { raw: string; sentences: Sentence[]; normalized?: string[]; context?: TexContext; target?: Paragraph; targetRaw?: string; pairs?: SentenceMatch[] };
const sentenceData = new WeakMap<Paragraph, SentenceData>();
const paragraphIndexes = new WeakMap<Project, Map<string, Paragraph>>();
function dataFor(source: Paragraph) {
  let cached = sentenceData.get(source);
  if (!cached || cached.raw !== source.raw) { cached = { raw: source.raw, sentences: splitSentences(source.raw) }; sentenceData.set(source, cached); }
  return cached;
}

export function matchSelection(paragraphs: Paragraph[], quote: string, candidates?: Set<string>): Paragraph {
  const needle = normalize(quote);
  if (needle.length < 3) throw new Error('本文をもう少し長く選択してください。');
  const pool = candidates?.size ? paragraphs.filter(p => candidates.has(p.id)) : paragraphs;
  const found = pool.filter(p => normalize(p.text).includes(needle));
  if (found.length === 1) return found[0];
  if (found.length > 1) throw new Error('同じ文章が複数あります。本文ビューで段落を選択してください。');
  // PDF line wrapping and TeX ligatures can remove or add characters. Require a strong match.
  const grams = (s: string) => new Set(Array.from({ length: Math.max(0, s.length - 3) }, (_, i) => s.slice(i, i + 4)));
  const wanted = grams(needle);
  const scored = pool.map(p => {
    const have = grams(normalize(p.text));
    const score = [...wanted].filter(g => have.has(g)).length / Math.max(1, wanted.size);
    return { p, score };
  }).sort((a, b) => b.score - a.score);
  if (needle.length >= 12 && scored[0]?.score >= 0.85 && (!scored[1] || scored[0].score - scored[1].score > 0.12)) return scored[0].p;
  throw new Error('選択範囲を TeX の段落へ特定できません。本文ビューで選択し直してください。');
}

export function findCommentParagraph(doc: DocumentInfo, comment: ReviewComment) {
  const paragraphs = doc.paragraphs.filter(paragraph => paragraph.file === comment.file);
  const inline = paragraphs.find(paragraph => paragraph.line <= comment.line && comment.line <= paragraph.endLine);
  if (inline) return inline;
  const next = paragraphs.find(paragraph => paragraph.line > comment.line);
  const quote = normalize(comment.quote);
  if (!quote || (next && normalize(next.text).includes(quote))) return next;
  const matches = paragraphs.filter(paragraph => normalize(paragraph.text).includes(quote));
  return matches.length === 1 ? matches[0] : next;
}

export function findCounterpart(source: Paragraph, other: Paragraph[], alignments: Alignment[]): Pick<SelectionResult, 'target' | 'match'> {
  const saved = alignments.find(a => (a.source === source.id && a.sourceHash === source.hash) || (a.target === source.id && a.targetHash === source.hash));
  if (saved) {
    const target = other.find(p => p.id === (saved.source === source.id ? saved.target : saved.source) && p.hash === (saved.source === source.id ? saved.targetHash : saved.sourceHash));
    if (target) return { target, match: 'confirmed' };
  }
  const marked = source.marker && other.filter(p => p.marker === source.marker);
  if (marked && marked.length === 1) return { target: marked[0], match: 'marker' };
  const target = other.find(p => p.key === source.key && p.ordinal === source.ordinal);
  return { target, match: target ? 'estimated' : 'none' };
}

export function resolveSelection(source: Paragraph, other: Paragraph[], alignments: Alignment[], request: SelectionRequest, location: SelectionResult['location'] = 'paragraph', context?: TexContext): SelectionResult {
    const counterpart = findCounterpart(source, other, alignments);
    const cached = dataFor(source);
    if (cached.context !== context) { cached.context = context; cached.normalized = undefined; }
    const textOf = (raw: string) => readable(resolveTexReferences(expandTexMacros(raw, context?.macros), context?.references));
    const sourceSentences = cached.sentences;
    let indices = request.sentenceIndices;
    if (indices && (!indices.length || indices.some(i => !Number.isInteger(i) || i < 0 || i >= sourceSentences.length))) throw new Error('文を選び直してください。');
    if (!indices) {
      const text = cached.normalized ??= sourceSentences.map(s => normalize(textOf(s.renderRaw ?? s.raw)));
      const needle = normalize(request.quote);
      const start = needle ? text.join('').indexOf(needle) : -1;
      let offset = 0;
      indices = text.flatMap((value, i) => {
        const included = start >= 0 && offset < start + needle.length && offset + value.length > start;
        offset += value.length; return included ? [i] : [];
      });
    }
    if (counterpart.target && (cached.target !== counterpart.target || cached.targetRaw !== counterpart.target.raw)) {
      cached.target = counterpart.target; cached.targetRaw = counterpart.target.raw;
      cached.pairs = alignSentences(source.raw, counterpart.target.raw);
    }
    const sentences = counterpart.target ? cached.pairs!.filter(pair => pair.sourceIndices.some(i => indices!.includes(i))) : [];
    if (request.interaction === 'flip' && counterpart.target && !sentences.length) throw new Error('選択した文を特定できません。本文ビューで文をクリックしてください。');
    const selectedSource = sourceSentences.filter(sentence => indices!.includes(sentence.index)).map(sentence => textOf(sentence.renderRaw ?? sentence.raw)).join(' ');
    const requestedQuote = normalize(request.quote);
    const quote = request.interaction === 'flip' && sentences.length ? sentences.map(pair => textOf(pair.sourceRaw)).join(' ') : request.sentenceIndices && (!requestedQuote || !normalize(source.text).includes(requestedQuote)) ? selectedSource : request.quote;
    return { source, ...counterpart, quote: quote.slice(0, 8000), location, sentences, selectedIndices: indices };
}

export function selectParagraph(project: Project, request: SelectionRequest): SelectionResult {
  let index = paragraphIndexes.get(project);
  if (!index) { index = new Map([...project.documents.ja.paragraphs, ...project.documents.en.paragraphs].map(p => [p.id, p])); paragraphIndexes.set(project, index); }
  const source = request.paragraphId ? index.get(request.paragraphId) : undefined;
  if (!source || source.language !== request.language) throw new Error('段落を選び直してください。');
  return resolveSelection(source, project.documents[request.language === 'ja' ? 'en' : 'ja'].paragraphs, project.alignments, request, 'paragraph', project.documents[request.language].tex);
}
