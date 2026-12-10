import type { DocumentInfo, Language } from './types';
import { splitSentences } from './sentences';
import { readable } from './manuscript-text';

export type ReadMarks = Record<Language, ReadonlySet<string>>;
export type ReadingCount = { read: number; total: number };
export type ReadingIndex = ReturnType<typeof indexReading>;
const noMarks = new Set<string>();
export const emptyReadMarks: ReadMarks = { ja: noMarks, en: noMarks };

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
export function indexReading(doc: DocumentInfo) {
  const keys = new Set<string>();
  const byParagraph = new Map<string, { hash: string; keys: (string | undefined)[]; headings: string[] }>();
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
  return { keys, byParagraph, totals };
}

export function pruneReadMarks(index: ReadingIndex, marks: ReadonlySet<string>): ReadonlySet<string> {
  const valid = [...marks].filter(key => index.keys.has(key));
  return valid.length === marks.size ? marks : new Set(valid);
}

export function summarizeReading(index: ReadingIndex, marks: ReadonlySet<string>) {
  const sections = new Map<string, ReadingCount>([...index.totals].map(([id, total]) => [id, { read: 0, total }]));
  // Scalar masks keep unchanged ReaderParagraph props identical when a single sentence is marked.
  const masks = new Map<string, string>();
  let read = 0;
  for (const [id, paragraph] of index.byParagraph) {
    let mask = '', completed = 0;
    for (const key of paragraph.keys) {
      if (key === undefined) mask += '-';
      else if (marks.has(key)) { mask += '1'; completed++; }
      else mask += '0';
    }
    masks.set(id, mask);
    read += completed;
    for (const heading of paragraph.headings) {
      const count = sections.get(heading);
      if (count) count.read += completed;
    }
  }
  return { read, total: index.keys.size, sections, masks };
}
