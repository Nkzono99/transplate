import { findCounterpart } from './review-selection';
import type { Language, ManuscriptHeading, Paragraph, Project } from './types';

/**
 * Where a reading position in one language falls in the other.
 * Translations rarely keep the same paragraph breaks, so positions are interpolated between anchors that are
 * known to correspond: confirmed pairs and pair IDs, shared `\label`s, numbered headings and input files.
 */
type Anchor = { source: number; target: number };
interface Layout { paragraphs: Paragraph[]; start: Map<string, number>; index: Map<string, number>; weight: number[]; total: number }
interface Mapping { anchors: Anchor[]; source: Layout; target: Layout }

const mappings = new WeakMap<Project, Partial<Record<Language, Mapping>>>();

/** Figures and tables are tall for little text; give them the room of a short paragraph. */
function weightOf(paragraph: Paragraph, language: Language) {
  const block = /\\(?:includegraphics|begin\s*\{(?:tabular|equation|align|gather))/.test(paragraph.raw) ? (language === 'ja' ? 120 : 300) : 0;
  return Math.max(1, paragraph.text.length) + block;
}

function layout(paragraphs: Paragraph[], language: Language): Layout {
  const start = new Map<string, number>(), index = new Map<string, number>(), weight: number[] = [];
  let total = 0;
  paragraphs.forEach((paragraph, i) => { start.set(paragraph.id, total); index.set(paragraph.id, i); const w = weightOf(paragraph, language); weight.push(w); total += w; });
  return { paragraphs, start, index, weight, total };
}

const float = { start: /^\\begin\s*\{(?:figure|table)\*?\}/, end: /\\end\s*\{(?:figure|table)\*?\}$/ };

/**
 * Tokens a translation keeps verbatim: labels, cross-references, citation keys and decimal numbers.
 * Only tokens that occur in a single paragraph are positions; repeated ones say nothing about where.
 * A figure or table that is a paragraph of its own is tall for its text, so its label pins both of its edges,
 * and a label on a heading line pins the start of the section.
 */
function tokens(at: Layout, headings: ManuscriptHeading[] = []) {
  const found = new Map<string, number | null>();
  const add = (token: string, position: number) => found.set(token, found.has(token) ? null : position);
  at.paragraphs.forEach((paragraph, index) => {
    const seen = new Set<string>(), start = at.start.get(paragraph.id)!, raw = paragraph.raw.trim();
    const note = (token: string, offset: number) => {
      if (seen.has(token)) return;
      seen.add(token);
      add(token, start + at.weight[index] * (offset / Math.max(1, paragraph.raw.length)));
    };
    for (const match of paragraph.raw.matchAll(/\\(label|(?:eq|auto|c|C)?ref|cite\w*)\*?\s*(?:\[[^\]]*\]\s*)*\{([^}]+)\}/g)) {
      const kind = match[1] === 'label' ? 'label' : match[1].startsWith('cite') ? 'cite' : 'ref';
      for (const key of match[2].split(',')) if (key.trim()) note(`${kind}:${key.trim()}`, match.index);
    }
    for (const match of paragraph.raw.matchAll(/(?<![\w.])\d+\.\d+(?![\w.])/g)) note(`number:${match[0]}`, match.index);
    const label = /\\label\s*\{([^}]+)\}/.exec(raw)?.[1].trim();
    if (label && float.start.test(raw)) add(`float-start:${label}`, start);
    if (label && float.end.test(raw)) add(`float-end:${label}`, start + at.weight[index]);
  });
  for (const heading of headings) {
    const start = heading.paragraphId ? at.start.get(heading.paragraphId) : undefined;
    if (start !== undefined) for (const label of heading.labels ?? []) add(`label:${label}`, start);
  }
  return found;
}

/** Numbered headings whose siblings number the same in both languages; renumbered sections are left out. */
function headingKeys(headings: ManuscriptHeading[] = []) {
  const keys = new Map<string, string>(), siblings = new Map<string, number>();
  for (const heading of headings) {
    if (heading.kind === 'abstract' && heading.paragraphId) keys.set('abstract', heading.paragraphId);
    if (!heading.number || !heading.paragraphId) continue;
    const parent = `${heading.appendix ? 'appendix' : heading.number.split('.').slice(0, -1).join('.')}:${heading.level}`;
    siblings.set(parent, (siblings.get(parent) ?? 0) + 1);
    keys.set(`${parent}|${heading.number}`, heading.paragraphId);
  }
  return { keys, siblings };
}

/** The longest chain of anchors that moves forward in both languages; conflicting anchors are dropped. */
function monotonic(anchors: Anchor[]) {
  anchors.sort((a, b) => a.source - b.source || a.target - b.target);
  const tails: number[] = [], previous: number[] = [];
  anchors.forEach((anchor, index) => {
    let low = 0, high = tails.length;
    while (low < high) { const middle = (low + high) >> 1; if (anchors[tails[middle]].target <= anchor.target) low = middle + 1; else high = middle; }
    previous[index] = low ? tails[low - 1] : -1; tails[low] = index;
  });
  const chain: Anchor[] = [];
  for (let index = tails.at(-1) ?? -1; index >= 0; index = previous[index]) chain.unshift(anchors[index]);
  return chain;
}

function mapping(project: Project, from: Language): Mapping {
  const cached = mappings.get(project)?.[from];
  if (cached) return cached;
  const to: Language = from === 'ja' ? 'en' : 'ja';
  const sourceDoc = project.documents[from], targetDoc = project.documents[to];
  const source = layout(sourceDoc.paragraphs, from), target = layout(targetDoc.paragraphs, to);
  const anchors: Anchor[] = [{ source: 0, target: 0 }, { source: source.total, target: target.total }];
  const add = (a?: number, b?: number) => { if (a !== undefined && b !== undefined) anchors.push({ source: a, target: b }); };
  const end = (at: Layout, id: string) => at.start.get(id)! + at.weight[at.index.get(id)!];

  // Confirmed pairs and pair IDs; the ordinal estimate is what this mapping replaces, so it is not an anchor.
  for (const paragraph of source.paragraphs) {
    const counterpart = findCounterpart(paragraph, target.paragraphs, project.alignments);
    if (counterpart.target && counterpart.match !== 'estimated') {
      add(source.start.get(paragraph.id), target.start.get(counterpart.target.id));
      add(end(source, paragraph.id), end(target, counterpart.target.id));
    }
  }
  // Input files; where both languages split a file into the same number of paragraphs, its paragraphs too.
  const files = (paragraphs: Paragraph[]) => {
    const groups = new Map<string, Paragraph[]>();
    for (const paragraph of paragraphs) { const group = groups.get(paragraph.key); if (group) group.push(paragraph); else groups.set(paragraph.key, [paragraph]); }
    return groups;
  };
  const targetFiles = files(target.paragraphs);
  for (const [key, group] of files(source.paragraphs)) {
    const other = targetFiles.get(key);
    if (!other) continue;
    const pairs = group.length === other.length ? group.map((paragraph, index) => [paragraph, other[index]] as const) : [[group[0], other[0]] as const, [group.at(-1)!, other.at(-1)!] as const];
    for (const [a, b] of pairs) { add(source.start.get(a.id), target.start.get(b.id)); add(end(source, a.id), end(target, b.id)); }
  }
  // Numbered headings, where the section has as many siblings in both languages.
  const sourceHeadings = headingKeys(sourceDoc.headings), targetHeadings = headingKeys(targetDoc.headings);
  for (const [key, id] of sourceHeadings.keys) {
    const parent = key.split('|')[0], other = targetHeadings.keys.get(key);
    if (other && (key === 'abstract' || sourceHeadings.siblings.get(parent) === targetHeadings.siblings.get(parent))) add(source.start.get(id), target.start.get(other));
  }
  const targetTokens = tokens(target, targetDoc.headings);
  for (const [token, position] of tokens(source, sourceDoc.headings)) {
    const other = targetTokens.get(token);
    if (position !== null && other !== null && other !== undefined) add(position, other);
  }
  const result = { anchors: monotonic(anchors), source, target };
  mappings.set(project, { ...mappings.get(project), [from]: result });
  return result;
}

function interpolate(anchors: Anchor[], x: number) {
  let upper = anchors.findIndex(anchor => anchor.source > x);
  if (upper < 0) upper = anchors.length - 1;
  const a = anchors[Math.max(0, upper - 1)], b = anchors[upper];
  return b.source > a.source ? a.target + (x - a.source) / (b.source - a.source) * (b.target - a.target) : a.target;
}
function paragraphAt(at: Layout, y: number) {
  let low = 0, high = at.paragraphs.length - 1;
  while (low < high) { const middle = (low + high + 1) >> 1; if (at.start.get(at.paragraphs[middle].id)! <= y) low = middle; else high = middle - 1; }
  return low;
}

/** The paragraph and fraction of it in the other language that corresponds to `progress` through `paragraphId`. */
export function correspondingPosition(project: Project, from: Language, paragraphId: string, progress: number) {
  const { anchors, source, target } = mapping(project, from);
  const index = source.index.get(paragraphId);
  if (index === undefined || !target.paragraphs.length) return;
  const y = interpolate(anchors, source.start.get(paragraphId)! + source.weight[index] * Math.min(1, Math.max(0, progress)));
  const found = paragraphAt(target, y), paragraph = target.paragraphs[found];
  return { id: paragraph.id, progress: Math.min(1, Math.max(0, (y - target.start.get(paragraph.id)!) / target.weight[found])) };
}

/** The paragraph of the other language that covers most of where `paragraph` maps to; an estimate like the ordinal one it replaces. */
export function estimatedCounterpart(project: Project, paragraph: Paragraph): Paragraph | undefined {
  const { anchors, source, target } = mapping(project, paragraph.language);
  const index = source.index.get(paragraph.id);
  if (index === undefined || !target.paragraphs.length) return;
  const start = source.start.get(paragraph.id)!;
  const from = interpolate(anchors, start), to = interpolate(anchors, start + source.weight[index]);
  let best = paragraphAt(target, from), overlap = 0;
  for (let i = best; i < target.paragraphs.length; i++) {
    const begin = target.start.get(target.paragraphs[i].id)!, end = begin + target.weight[i];
    if (begin >= to) break;
    const covered = Math.min(end, to) - Math.max(begin, from);
    if (covered > overlap) { overlap = covered; best = i; }
  }
  return target.paragraphs[best];
}
