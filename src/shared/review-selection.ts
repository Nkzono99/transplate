import type { Alignment, DocumentInfo, Paragraph, Project, ReviewComment, SelectionRequest, SelectionResult, SentenceMatch, TexContext } from './types';
import { estimatedCounterpart } from './reading-sync';
import { normalize, readable } from './manuscript-text';
import { alignSentences, splitSentences, type Sentence } from './sentences';
import { expandTexMacros, resolveTexReferences } from './tex';

type SentenceData = { raw: string; sentences: Sentence[]; normalized?: string[]; context?: TexContext; target?: Paragraph; targetRaw?: string; pairs?: SentenceMatch[] };
const sentenceData = new WeakMap<Paragraph, SentenceData>();
const paragraphIndexes = new WeakMap<Project, Map<string, Paragraph>>();
const paragraphsByFile = new WeakMap<DocumentInfo, Map<string, Paragraph[]>>();
function dataFor(source: Paragraph) {
  let cached = sentenceData.get(source);
  if (!cached || cached.raw !== source.raw) { cached = { raw: source.raw, sentences: splitSentences(source.raw) }; sentenceData.set(source, cached); }
  return cached;
}

function normalizedSentences(source: Paragraph, context?: TexContext) {
  const cached = dataFor(source);
  if (cached.context !== context) { cached.context = context; cached.normalized = undefined; }
  return cached.normalized ??= cached.sentences.map(sentence => normalize(readable(resolveTexReferences(
    expandTexMacros(sentence.renderRaw ?? sentence.raw, context?.macros), context?.references,
  ))));
}

function quoteIndices(sentences: string[], quote: string) {
  const needle = normalize(quote);
  const start = needle ? sentences.join('').indexOf(needle) : -1;
  if (start < 0) return [];
  let offset = 0;
  return sentences.flatMap((value, i) => {
    const included = offset < start + needle.length && offset + value.length > start;
    offset += value.length;
    return included ? [i] : [];
  });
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
  let files = paragraphsByFile.get(doc);
  if (!files) {
    files = new Map();
    for (const paragraph of doc.paragraphs) {
      const existing = files.get(paragraph.file);
      if (existing) existing.push(paragraph);
      else files.set(paragraph.file, [paragraph]);
    }
    paragraphsByFile.set(doc, files);
  }
  const paragraphs = files.get(comment.file) ?? [];
  const inline = paragraphs.find(paragraph => paragraph.line <= comment.line && comment.line <= paragraph.endLine);
  if (inline) return inline;
  const next = paragraphs.find(paragraph => paragraph.line > comment.line);
  const quote = normalize(comment.quote);
  if (!quote || (next && normalize(next.text).includes(quote))) return next;
  const matches = paragraphs.filter(paragraph => normalize(paragraph.text).includes(quote));
  return matches.length === 1 ? matches[0] : next;
}

export function indexCommentHighlights(doc: DocumentInfo, comments: ReviewComment[], includePdf: boolean) {
  const byParagraph = new Map<string, { sentences: string[]; marked: Set<number> }>();
  for (const comment of comments) {
    const paragraph = findCommentParagraph(doc, comment);
    if (!paragraph) continue;
    const sentences = normalizedSentences(paragraph, doc.tex);
    const indices = quoteIndices(sentences, comment.quote);
    let entry = byParagraph.get(paragraph.id);
    if (!entry) { entry = { sentences, marked: new Set() }; byParagraph.set(paragraph.id, entry); }
    for (const index of indices.length ? indices : sentences.keys()) entry.marked.add(index);
  }

  const masks = new Map<string, string>();
  const pdfQuotes = new Set<string>();
  for (const [id, { sentences, marked }] of byParagraph) {
    masks.set(id, sentences.map((_, index) => marked.has(index) ? '1' : '0').join(''));
    if (includePdf) for (const index of marked) {
      if (sentences[index].length >= 3) pdfQuotes.add(sentences[index]);
    }
  }
  // With only PDF text available, repeated sentences cannot be mapped to a unique source.
  if (pdfQuotes.size) {
    const seen = new Set<string>();
    for (const paragraph of doc.paragraphs) for (const sentence of normalizedSentences(paragraph, doc.tex)) {
      if (!pdfQuotes.has(sentence)) continue;
      if (seen.has(sentence)) pdfQuotes.delete(sentence);
      else seen.add(sentence);
    }
  }
  return { masks, pdfQuotes };
}

/** Comments on the selected sentences, using the same quote matching as the purple highlight. */
export function selectionComments(doc: DocumentInfo, comments: ReviewComment[], selection: SelectionResult) {
  const selected = new Set(selection.selectedIndices ?? []);
  return comments.filter(comment => {
    if (comment.language !== selection.source.language) return false;
    const paragraph = findCommentParagraph(doc, comment);
    if (paragraph?.id !== selection.source.id) return false;
    if (!selected.size) return true;
    const indices = quoteIndices(normalizedSentences(paragraph, doc.tex), comment.quote);
    return !indices.length || indices.some(index => selected.has(index));
  });
}

/** `estimate` replaces the same-file, same-position guess when the caller can place paragraphs better (see reading-sync). */
export function findCounterpart(source: Paragraph, other: Paragraph[], alignments: Alignment[], estimate?: (source: Paragraph) => Paragraph | undefined): Pick<SelectionResult, 'target' | 'match'> {
  const saved = alignments.find(a => (a.source === source.id && a.sourceHash === source.hash) || (a.target === source.id && a.targetHash === source.hash));
  if (saved) {
    const target = other.find(p => p.id === (saved.source === source.id ? saved.target : saved.source) && p.hash === (saved.source === source.id ? saved.targetHash : saved.sourceHash));
    if (target) return { target, match: 'confirmed' };
  }
  const marked = source.marker && other.filter(p => p.marker === source.marker);
  if (marked && marked.length === 1) return { target: marked[0], match: 'marker' };
  const target = estimate ? estimate(source) : other.find(p => p.key === source.key && p.ordinal === source.ordinal);
  return { target, match: target ? 'estimated' : 'none' };
}

export function resolveSelection(source: Paragraph, other: Paragraph[], alignments: Alignment[], request: SelectionRequest, location: SelectionResult['location'] = 'paragraph', context?: TexContext, estimate?: (source: Paragraph) => Paragraph | undefined): SelectionResult {
    const counterpart = findCounterpart(source, other, alignments, estimate);
    const cached = dataFor(source);
    const textOf = (raw: string) => readable(resolveTexReferences(expandTexMacros(raw, context?.macros), context?.references));
    const sourceSentences = cached.sentences;
    let indices = request.sentenceIndices;
    if (indices && (!indices.length || indices.some(i => !Number.isInteger(i) || i < 0 || i >= sourceSentences.length))) throw new Error('文を選び直してください。');
    if (!indices) indices = quoteIndices(normalizedSentences(source, context), request.quote);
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
  return resolveSelection(source, project.documents[request.language === 'ja' ? 'en' : 'ja'].paragraphs, project.alignments, request, 'paragraph', project.documents[request.language].tex, paragraph => estimatedCounterpart(project, paragraph));
}
