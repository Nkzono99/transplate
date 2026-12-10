import type { DocumentInfo, Language } from './types';
import { splitSentences } from './sentences';
import { readable } from './manuscript-text';

export type ReadMarks = Record<Language, ReadonlySet<string>>;
export type ReadingCount = { read: number; total: number; flagged: number; commented: number; both: number };
export type ReadingIndex = {
  keys: Set<string>;
  byParagraph: Map<string, { hash: string; keys: (string | undefined)[]; headings: string[] }>;
  totals: Map<string, number>;
};
const noMarks = new Set<string>();
export const emptyReadMarks: ReadMarks = { ja: noMarks, en: noMarks };
const indexes = new WeakMap<DocumentInfo, ReadingIndex>();

function fingerprint(text: string) {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const char = text.charCodeAt(i);
    a = Math.imul(a ^ char, 0x01000193);
    b = Math.imul(b ^ char, 0x85ebca6b);
  }
  return `${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}

/** Use sentence content rather than paragraph IDs or line numbers, which can shift after Pull. */
export function indexReading(doc: DocumentInfo): ReadingIndex {
  const cached = indexes.get(doc);
  if (cached) return cached;
  const keys = new Set<string>();
  const byParagraph: ReadingIndex['byParagraph'] = new Map();
  const groups = new Map<string, string[]>();
  const totals = new Map<string, number>();
  const occurrences = new Map<string, number>();
  const outline: { id: string; level: number }[] = [];
  for (const heading of doc.headings ?? []) {
    if (heading.kind === 'abstract') { groups.set(heading.id, [heading.id]); continue; }
    while (outline.length && outline.at(-1)!.level >= heading.level) outline.pop();
    outline.push(heading);
    groups.set(heading.id, outline.map(parent => parent.id));
  }
  for (const paragraph of doc.paragraphs) {
    const headings = groups.get(paragraph.headingId ?? '') ?? [];
    const scope = fingerprint(`${paragraph.file}\0${paragraph.marker ?? ''}`);
    const ids = splitSentences(paragraph.raw).map(sentence => {
      const raw = sentence.renderRaw ?? sentence.raw;
      if (!/[\p{L}\p{N}]/u.test(readable(raw))) return;
      const signature = `${scope}:${fingerprint(raw.replace(/\s+/g, ' ').trim())}`;
      const occurrence = occurrences.get(signature) ?? 0;
      occurrences.set(signature, occurrence + 1);
      const id = `${signature}:${occurrence}`;
      keys.add(id);
      for (const heading of headings) totals.set(heading, (totals.get(heading) ?? 0) + 1);
      return id;
    });
    byParagraph.set(paragraph.id, { hash: paragraph.hash, keys: ids, headings });
  }
  const index = { keys, byParagraph, totals };
  indexes.set(doc, index);
  return index;
}

export function changedSentenceKeys(before: DocumentInfo, after: DocumentInfo) {
  const previous = indexReading(before);
  const next = indexReading(after);
  const unmatched = new Map<string, number>();
  // The middle part of the reading key fingerprints the sentence. Compare in the
  // same file so that editing a pair marker alone does not color the sentence.
  const contentKey = (file: string, key: string) => `${file}\0${key.split(':')[1]}`;
  for (const paragraph of before.paragraphs) {
    for (const key of previous.byParagraph.get(paragraph.id)?.keys ?? []) {
      if (!key || next.keys.has(key)) continue;
      const content = contentKey(paragraph.file, key);
      unmatched.set(content, (unmatched.get(content) ?? 0) + 1);
    }
  }
  const changes: string[] = [];
  for (const paragraph of after.paragraphs) {
    for (const key of next.byParagraph.get(paragraph.id)?.keys ?? []) {
      if (!key || previous.keys.has(key)) continue;
      const content = contentKey(paragraph.file, key);
      const count = unmatched.get(content) ?? 0;
      if (count) unmatched.set(content, count - 1);
      else changes.push(key);
    }
  }
  return changes;
}

export function pruneReadMarks(index: ReadingIndex, marks: ReadonlySet<string>): ReadonlySet<string> {
  const valid = [...marks].filter(key => index.keys.has(key));
  return valid.length === marks.size ? marks : new Set(valid);
}

export function summarizeReading(index: ReadingIndex, marks: ReadonlySet<string>, flags: ReadonlySet<string> = noMarks, comments?: ReadonlyMap<string, string>) {
  const sections = new Map<string, ReadingCount>([...index.totals].map(([id, total]) => [id, { read: 0, total, flagged: 0, commented: 0, both: 0 }]));
  // Scalar masks keep unchanged ReaderParagraph props identical when a single sentence is marked.
  const masks = new Map<string, string>();
  const progress: ReadingCount = { read: 0, total: index.keys.size, flagged: 0, commented: 0, both: 0 };
  for (const [id, paragraph] of index.byParagraph) {
    let mask = '', completed = 0, flagged = 0, commented = 0, both = 0;
    const commentMask = comments?.get(id);
    for (let i = 0; i < paragraph.keys.length; i++) {
      const key = paragraph.keys[i];
      if (key === undefined) { mask += '-'; continue; }
      if (!marks.has(key)) { mask += '0'; continue; }
      mask += '1';
      completed++;
      if (flags.has(key)) {
        if (commentMask?.[i] === '1') both++;
        else flagged++;
      } else if (commentMask?.[i] === '1') commented++;
    }
    masks.set(id, mask);
    progress.read += completed;
    progress.flagged += flagged;
    progress.commented += commented;
    progress.both += both;
    for (const heading of paragraph.headings) {
      const count = sections.get(heading);
      if (!count) continue;
      count.read += completed;
      count.flagged += flagged;
      count.commented += commented;
      count.both += both;
    }
  }
  return { ...progress, sections, masks };
}
