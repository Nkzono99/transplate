import type { SentenceMatch } from './types';
import { groupAt } from './tex';
import { readable } from './manuscript-text';
import { texListBlocks, type TexListBlock } from './tex-list';
import { captionSource, type CaptionSource } from './float-labels';

export interface Sentence {
  index: number;
  start: number;
  end: number;
  raw: string;
  renderRaw?: string;
  kind?: 'caption';
  /** On the first sentence of a caption: what its number is looked up by. */
  caption?: CaptionSource;
  listBlock?: number;
}

const abbreviations = /(?:\b(?:e\.g|i\.e|et\s+al|figs?|eqs?|refs?|secs?|dr|mr|mrs|prof|vs|approx|no|vol)|\b[A-Z])\.$/i;

/** Keep TeX groups and mathematics intact; punctuation there is not a prose boundary. */
function splitProse(raw: string): Sentence[] {
  const sentences: Sentence[] = [];
  let start = 0, braces = 0, tables = 0;
  let math = '';
  function append(end: number) {
    let from = start;
    while (from < end && /\s/.test(raw[from])) from++;
    while (end > from && /\s/.test(raw[end - 1])) end--;
    if (end > from) sentences.push({ index: sentences.length, start: from, end, raw: raw.slice(from, end) });
  }
  for (let i = 0; i < raw.length; i++) {
    const char = raw[i];
    if (char === '\\') {
      const delimiter = raw.slice(i, i + 2);
      if (delimiter === '\\(' || delimiter === '\\[') math = delimiter === '\\(' ? '\\)' : '\\]';
      else if (delimiter === math) math = '';
      // A table is one sentence; its cells are not prose.
      const table = /^\\(begin|end)\{(tabular\*?|tabularx|tabulary|longtable)\}/.exec(raw.slice(i));
      if (table) {
        tables = Math.max(0, tables + (table[1] === 'begin' ? 1 : -1)); i += table[0].length - 1;
        if (table[1] === 'end' && !tables && !braces && !math) { append(i + 1); start = i + 1; }
        continue;
      }
      const environment = /^\\(begin|end)\{((?:equation|align|gather)\*?)\}/.exec(raw.slice(i));
      if (environment) { math = environment[1] === 'begin' ? environment[2] : ''; i += environment[0].length - 1; }
      else i++;
      continue;
    }
    if (char === '$') {
      const delimiter = raw[i + 1] === '$' ? '$$' : '$';
      if (!math) math = delimiter; else if (math === delimiter) math = '';
      if (delimiter === '$$') i++;
      continue;
    }
    if (math || tables) continue;
    if (!braces && char === '\n' && raw[i + 1] === '\n') { append(i); start = i + 2; i++; continue; }
    if (char === '{') { braces++; continue; }
    if (char === '}') braces = Math.max(0, braces - 1);
    const groupedEnding = char === '}' && !braces ? /[。！？.!?]\}+$/.exec(raw.slice(start, i + 1)) : null;
    const punctuation = groupedEnding?.[0][0] ?? char;
    if (braces || !/[。！？.!?]/.test(punctuation)) continue;
    if (punctuation === '.' && !groupedEnding && (/\d/.test(raw[i - 1] ?? '') && /\d/.test(raw[i + 1] ?? '') || abbreviations.test(raw.slice(start, i + 1)))) continue;
    let end = i + 1;
    while (end < raw.length && /[。！？.!?」』”’"')\]}]/.test(raw[end])) end++;
    if (/[.!?]/.test(punctuation) && end < raw.length && !/\s/.test(raw[end])) continue;
    append(end); start = end; i = end - 1;
  }
  append(raw.length);
  return sentences;
}

/** Caption braces are structural: their prose still has ordinary sentence boundaries. */
/** `whole` is the paragraph `raw` was cut from at `offset`; a caption's float and label are looked up there. */
function splitWithCaptions(raw: string, whole = raw, offset = 0): Sentence[] {
  const captions = /(?<!\\)\\caption(of)?(\*)?/g;
  const result: Sentence[] = [];
  let cursor = 0, found = false;
  for (let match; (match = captions.exec(raw));) {
    let at = captions.lastIndex;
    let type: string | undefined;
    if (match[1]) { const group = groupAt(raw, at); if (!group) continue; at = group.end; type = group.value.trim(); }
    const short = groupAt(raw, at, '[', ']'); if (short) at = short.end;
    const body = groupAt(raw, at); if (!body) continue;
    const parts = splitProse(body.value); if (!parts.length) continue;
    found = true;
    const prefix = splitProse(raw.slice(cursor, match.index));
    const trailing = prefix.at(-1);
    const structural = trailing && !/[\p{L}\p{N}]/u.test(readable(trailing.raw)) ? prefix.pop() : undefined;
    for (const part of prefix) result.push({ ...part, start: cursor + part.start, end: cursor + part.end });
    const contentStart = body.end - body.value.length - 1;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const start = i === 0 ? structural ? cursor + structural.start : match.index : contentStart + part.start;
      const end = i === parts.length - 1 ? body.end : contentStart + part.end;
      result.push({ index: 0, start, end, raw: raw.slice(start, end), renderRaw: (i === 0 && structural ? `${structural.raw}\n` : '') + part.raw, kind: 'caption',
        ...(i === 0 ? { caption: captionSource(whole, { index: offset + match.index, type, starred: !!match[2] }, { value: body.value, end: offset + body.end }) } : {}) });
    }
    cursor = body.end; captions.lastIndex = cursor;
  }
  if (!found) return splitProse(raw);
  const suffix = raw.slice(cursor);
  if (result.length && !/[\p{L}\p{N}]/u.test(readable(suffix))) {
    const last = result.at(-1)!; last.end = raw.length; last.raw = raw.slice(last.start); last.renderRaw = (last.renderRaw ?? last.raw) + suffix;
  } else for (const part of splitProse(suffix)) result.push({ ...part, start: cursor + part.start, end: cursor + part.end });
  return result.map((sentence, index) => ({ ...sentence, index }));
}

export function splitSentences(raw: string, blocks = texListBlocks(raw)): Sentence[] {
  if (!blocks) return splitWithCaptions(raw);
  const sentences: Sentence[] = [];
  function span(start: number, end: number) {
    for (const sentence of splitWithCaptions(raw.slice(start, end), raw, start)) {
      sentences.push({ ...sentence, index: sentences.length, start: start + sentence.start, end: start + sentence.end, listBlock: start });
    }
  }
  function collect(parts: TexListBlock[]) {
    for (const part of parts) {
      if (part.kind === 'text') span(part.start, part.end);
      // Each table cell is its own span of sentences, selectable and tracked like prose.
      else if (part.kind === 'table') for (const row of part.rows) for (const cell of row.cells) span(cell.start, cell.end);
      else for (const item of part.items) collect(item.blocks);
    }
  }
  collect(blocks);
  return sentences;
}

const length = (raw: string) => Math.max(1, raw.replace(/\\[A-Za-z]+/g, '').replace(/[^\p{L}\p{N}]/gu, '').length);
const anchors = (raw: string) => new Set(raw.match(/\\(?:cite\w*|(?:eq)?ref)\{[^}]*\}|\\[A-Za-z]{3,}|\d+(?:\.\d+)?/g) ?? []);

/** Monotonic alignment, allowing a translated sentence to split or merge. This is an estimate. */
export function alignSentences(sourceRaw: string, targetRaw: string): SentenceMatch[] {
  const source = splitSentences(sourceRaw), target = splitSentences(targetRaw);
  const make = (i: number, a: number, j: number, b: number): SentenceMatch => ({
    sourceIndices: source.slice(i, i + a).map(s => s.index),
    targetIndices: target.slice(j, j + b).map(s => s.index),
    sourceRaw: source.slice(i, i + a).map(s => s.renderRaw ?? s.raw).join(' '),
    targetRaw: target.slice(j, j + b).map(s => s.renderRaw ?? s.raw).join(' '),
    estimated: source.length !== 1 || target.length !== 1,
  });
  if (!source.length || !target.length) return [];
  if (source.length === target.length) return source.map((_, i) => make(i, 1, i, 1));
  // Bound work for malformed files containing an entire manuscript as one paragraph.
  if (source.length > 300 || target.length > 300) return [];
  const ratio = length(sourceRaw) / length(targetRaw);
  const costs = Array.from({ length: source.length + 1 }, () => Array(target.length + 1).fill(Infinity));
  const previous = new Map<string, [number, number, number, number]>();
  costs[0][0] = 0;
  for (let i = 0; i <= source.length; i++) for (let j = 0; j <= target.length; j++) {
    if (!Number.isFinite(costs[i][j])) continue;
    for (const [a, b] of [[1, 1], [1, 2], [2, 1], [1, 3], [3, 1]]) {
      if (i + a > source.length || j + b > target.length) continue;
      if (source[i].listBlock !== source[i + a - 1].listBlock || target[j].listBlock !== target[j + b - 1].listBlock) continue;
      const left = source.slice(i, i + a).map(s => s.raw).join(' '), right = target.slice(j, j + b).map(s => s.raw).join(' ');
      const leftAnchors = anchors(left), rightAnchors = anchors(right);
      const shared = [...leftAnchors].filter(x => rightAnchors.has(x)).length;
      const mismatch = leftAnchors.size + rightAnchors.size ? 1 - 2 * shared / (leftAnchors.size + rightAnchors.size) : 0;
      const cost = costs[i][j] + Math.log(length(left) / length(right) / ratio) ** 2 + .35 * (a + b - 2) + .6 * mismatch;
      if (cost < costs[i + a][j + b]) { costs[i + a][j + b] = cost; previous.set(`${i + a}:${j + b}`, [i, j, a, b]); }
    }
  }
  const result: SentenceMatch[] = [];
  let i = source.length, j = target.length;
  while (i || j) {
    const step = previous.get(`${i}:${j}`); if (!step) return [];
    const [fromI, fromJ, a, b] = step; result.unshift(make(fromI, a, fromJ, b)); i = fromI; j = fromJ;
  }
  return result;
}
