import { diffAddCommand, diffRemoveCommand, groupAt } from './tex';

/**
 * Track changes against an earlier revision, as latexdiff marks them: the manuscript as it is now, with the words
 * added since then marked and the words removed shown where they were. Paragraphs are matched by their text, then
 * the TeX of a changed paragraph is compared unit by unit: a Latin word, a CJK character, or a whole command,
 * group or formula, so markup is never cut in half.
 */

type Kind = 'word' | 'space' | 'mark' | 'atom' | 'struct';
interface Unit { key: string; kind: Kind; start: number; end: number; weight: number }
export interface Span { start: number; end: number }
export interface Removal { at: number; raw: string }
export type ParagraphChange = { kind: 'added' } | { kind: 'modified'; added: Span[]; removed: Removal[] };
export interface RevisionDiff {
  changes: ReadonlyMap<string, ParagraphChange>;
  /** Paragraphs that are gone, by the id of the paragraph they stood before; '' after the last one. */
  removed: ReadonlyMap<string, string[]>;
  counts: { modified: number; added: number; removed: number };
}

const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々〆〇]/u;
const latin = /[\p{L}\p{N}'’-]/u;
const lists = /^(?:itemize|enumerate|description)$/;
/** Markup whose rendering has structure of its own (figures, tables, lists): never wrapped in a change mark. */
const structural = /\\(?:includegraphics|caption|begin\s*\{(?:tabular|figure|table|itemize|enumerate|description))/;

function closing(raw: string, delimiter: string, from: number) {
  for (let at = from; (at = raw.indexOf(delimiter, at)) >= 0; at += delimiter.length) {
    let slashes = 0; for (let i = at - 1; i >= 0 && raw[i] === '\\'; i--) slashes++;
    if (!(slashes % 2)) return at;
  }
  return -1;
}

/** The end of `\begin{name}` … its matching `\end{name}`, counting nested ones of the same name. */
function environmentEnd(raw: string, name: string, from: number) {
  const pattern = new RegExp(`\\\\(begin|end)\\s*\\{${name.replace(/[*]/g, '\\*')}\\}`, 'g');
  pattern.lastIndex = from;
  let depth = 1;
  for (let match; (match = pattern.exec(raw));) if ((depth += match[1] === 'begin' ? 1 : -1) === 0) return pattern.lastIndex;
  return -1;
}

export function diffUnits(raw: string): Unit[] {
  const units: Unit[] = [];
  const push = (kind: Kind, start: number, end: number, weight = kind === 'space' || kind === 'mark' || kind === 'struct' ? 0 : 1) => {
    const text = raw.slice(start, end);
    if (kind === 'atom' && structural.test(text)) kind = 'struct';
    units.push({ key: kind === 'space' ? ' ' : text.replace(/\s+/g, ' '), kind, start, end, weight });
  };
  for (let i = 0; i < raw.length;) {
    const char = raw[i];
    if (/\s/.test(char)) { let end = i + 1; while (end < raw.length && /\s/.test(raw[end])) end++; push('space', i, end); i = end; continue; }
    if (char === '\\') {
      const next = raw[i + 1] ?? '';
      if (next === '(' || next === '[') {
        const end = closing(raw, next === '(' ? '\\)' : '\\]', i + 2);
        const stop = end < 0 ? i + 2 : end + 2; push('atom', i, stop); i = stop; continue;
      }
      const command = /^\\([A-Za-z@]+\*?)/.exec(raw.slice(i));
      if (!command) { push('atom', i, Math.min(raw.length, i + 2)); i += 2; continue; }
      const name = command[1];
      let at = i + command[0].length;
      if (name === 'begin' || name === 'end') {
        const environment = groupAt(raw, at);
        if (!environment) { push('struct', i, at); i = at; continue; }
        at = environment.end;
        const env = environment.value.trim();
        if (name === 'begin' && !lists.test(env)) {
          const end = environmentEnd(raw, env, at);
          if (end > 0) { push('atom', i, end); i = end; continue; }
        }
        const options = name === 'begin' ? groupAt(raw, at, '[', ']') : undefined;
        push('struct', i, options?.end ?? at); i = options?.end ?? at; continue;
      }
      if (name === 'item') { const label = groupAt(raw, at, '[', ']'); push('struct', i, label?.end ?? at); i = label?.end ?? at; continue; }
      // Arguments follow directly; a space after a bare command ends it.
      for (let group; raw[at] === '[' || raw[at] === '{';) {
        group = groupAt(raw, at, raw[at], raw[at] === '[' ? ']' : '}');
        if (!group) break;
        at = group.end;
      }
      push('atom', i, at); i = at; continue;
    }
    if (char === '$') {
      const delimiter = raw[i + 1] === '$' ? '$$' : '$';
      const end = closing(raw, delimiter, i + delimiter.length);
      const stop = end < 0 ? i + delimiter.length : end + delimiter.length; push('atom', i, stop); i = stop; continue;
    }
    if (char === '{') {
      const group = groupAt(raw, i);
      if (group) { push('atom', i, group.end); i = group.end; continue; }
    }
    if (cjk.test(char)) { push('word', i, i + 1, .5); i++; continue; }
    if (latin.test(char)) { let end = i + 1; while (end < raw.length && latin.test(raw[end])) end++; push('word', i, end); i = end; continue; }
    const width = char.codePointAt(0)! > 0xffff ? 2 : 1;
    push('mark', i, i + width); i += width;
  }
  return units;
}

type Op = { type: 'equal' | 'delete' | 'insert'; a: number; b: number };

/** Myers' O(ND) difference; undefined when more than `limit` edits would be needed. */
export function diffSequences(a: readonly string[], b: readonly string[], limit = 2000): Op[] | undefined {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const n = a.length - head - tail, m = b.length - head - tail;
  const ops: Op[] = [];
  for (let i = 0; i < head; i++) ops.push({ type: 'equal', a: i, b: i });
  const middle: Op[] = [];
  if (n === 0) for (let j = 0; j < m; j++) middle.push({ type: 'insert', a: head, b: head + j });
  else if (m === 0) for (let i = 0; i < n; i++) middle.push({ type: 'delete', a: head + i, b: head });
  else {
    const max = Math.min(n + m, limit), offset = max + 1;
    const v = new Int32Array(2 * max + 3);
    const trace: Int32Array[] = [];
    let found = -1;
    outer: for (let d = 0; d <= max; d++) {
      trace.push(v.slice(offset - d - 1, offset + d + 2));
      for (let k = -d; k <= d; k += 2) {
        let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1;
        let y = x - k;
        while (x < n && y < m && a[head + x] === b[head + y]) { x++; y++; }
        v[offset + k] = x;
        if (x >= n && y >= m) { found = d; break outer; }
      }
    }
    if (found < 0) return;
    let x = n, y = m;
    for (let d = found; d > 0; d--) {
      const previous = trace[d], at = (k: number) => previous[k + d + 1];
      const k = x - y;
      const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
      const prevK = down ? k + 1 : k - 1;
      const prevX = at(prevK), prevY = prevX - prevK;
      while (x > prevX && y > prevY) { x--; y--; middle.push({ type: 'equal', a: head + x, b: head + y }); }
      if (down) { y--; middle.push({ type: 'insert', a: head + x, b: head + y }); }
      else { x--; middle.push({ type: 'delete', a: head + x, b: head + y }); }
    }
    while (x > 0 && y > 0) { x--; y--; middle.push({ type: 'equal', a: head + x, b: head + y }); }
    middle.reverse();
  }
  ops.push(...middle);
  for (let i = 0; i < tail; i++) ops.push({ type: 'equal', a: a.length - tail + i, b: b.length - tail + i });
  return ops;
}

/** `at`: where in `b` the segment begins, which for a removal alone is the index of the element after it. */
type Segment = { equal: boolean; a: number[]; b: number[]; at: number };

function segments(ops: Op[]): Segment[] {
  const result: Segment[] = [];
  for (const op of ops) {
    const equal = op.type === 'equal';
    let last = result.at(-1);
    if (!last || last.equal !== equal) { last = { equal, a: [], b: [], at: op.b }; result.push(last); }
    if (op.type !== 'insert') last.a.push(op.a);
    if (op.type !== 'delete') last.b.push(op.b);
  }
  return result;
}

/** Short runs left in common between two changes (a particle, a lone word) read better as part of the change. */
function absorbIslands(parts: Segment[], weight: (segment: Segment) => number) {
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 1; i < parts.length - 1; i++) {
      const part = parts[i];
      if (!part.equal || parts[i - 1].equal || parts[i + 1].equal || weight(part) > 1) continue;
      const before = parts[i - 1], after = parts[i + 1];
      parts.splice(i - 1, 3, { equal: false, a: [...before.a, ...part.a, ...after.a], b: [...before.b, ...part.b, ...after.b], at: before.at });
      changed = true; break;
    }
  }
  return parts;
}

/** Removed text without list markup, so it reads inline and the reader's list layout never sees it. */
function removedText(raw: string, units: Unit[], indices: number[]) {
  const kept = indices.map(i => units[i]).filter(unit => unit.kind !== 'struct');
  if (!kept.some(unit => unit.weight > 0)) return '';
  return kept.map(unit => unit.kind === 'space' ? ' ' : raw.slice(unit.start, unit.end)).join('').trim();
}

/** Runs of added units, broken at list markup and figures; whitespace at either end is left unmarked. */
function addedSpans(units: Unit[], indices: number[]) {
  const spans: Span[] = [];
  let run: Unit[] = [];
  const close = () => {
    while (run.length && run.at(-1)!.kind === 'space') run.pop();
    if (run.some(unit => unit.weight > 0)) spans.push({ start: run[0].start, end: run.at(-1)!.end });
    run = [];
  };
  let previous = -2;
  for (const index of indices) {
    const unit = units[index];
    if (index !== previous + 1 || unit.kind === 'struct') close();
    previous = index;
    if (unit.kind === 'struct' || (!run.length && unit.kind === 'space')) continue;
    run.push(unit);
  }
  close();
  return spans;
}

/** How a paragraph changed; undefined when only whitespace or list markup did, `added` when little is left in common. */
export function paragraphChange(before: string, after: string): ParagraphChange | undefined {
  const a = diffUnits(before), b = diffUnits(after);
  const ops = diffSequences(a.map(unit => unit.key), b.map(unit => unit.key));
  if (!ops) return { kind: 'added' };
  const weigh = (segment: Segment) => segment.a.reduce((sum, i) => sum + a[i].weight, 0);
  const parts = absorbIslands(segments(ops), weigh);
  const total = Math.max(a.reduce((sum, unit) => sum + unit.weight, 0), b.reduce((sum, unit) => sum + unit.weight, 0), 1);
  const common = parts.filter(part => part.equal).reduce((sum, part) => sum + weigh(part), 0);
  if (common / total < .3) return { kind: 'added' };
  const added: Span[] = [], removed: Removal[] = [];
  let cursor = 0;
  for (const part of parts) {
    if (part.equal) { if (part.b.length) cursor = b[part.b.at(-1)!].end; continue; }
    const text = removedText(before, a, part.a);
    const at = part.b.length ? b[part.b[0]].start : cursor;
    if (text) removed.push({ at, raw: text });
    added.push(...addedSpans(b, part.b));
    if (part.b.length) cursor = b[part.b.at(-1)!].end;
  }
  if (added.length || removed.length) return { kind: 'modified', added, removed };
  // A figure or table changed: no words to mark, but the paragraph still shows it changed.
  const figure = (units: Unit[], indices: number[]) => indices.some(i => units[i].kind === 'struct' && structural.test(units[i].key) && !/^\\(?:item\b|(?:begin|end)\s*\{(?:itemize|enumerate|description)\})/.test(units[i].key));
  return parts.some(part => !part.equal && (figure(a, part.a) || figure(b, part.b))) ? { kind: 'modified', added, removed } : undefined;
}

const paragraphKey = (raw: string) => raw.replace(/\s+/g, ' ').trim();
function similarity(a: string, b: string) {
  const bag = (raw: string) => {
    const counts = new Map<string, number>();
    for (const unit of diffUnits(raw)) if (unit.weight) counts.set(unit.key, (counts.get(unit.key) ?? 0) + 1);
    return counts;
  };
  const x = bag(a), y = bag(b);
  let shared = 0, size = 0;
  for (const [key, count] of x) { shared += Math.min(count, y.get(key) ?? 0); size += count; }
  for (const count of y.values()) size += count;
  return size ? 2 * shared / size : 1;
}

/** Order-keeping pairs of removed and added paragraphs that are rewrites of each other. */
function pairRewrites(before: string[], after: string[]) {
  if (!before.length || !after.length || before.length * after.length > 40_000) return [];
  const score = before.map(a => after.map(b => similarity(a, b)));
  const best = Array.from({ length: before.length + 1 }, () => new Float64Array(after.length + 1));
  for (let i = before.length - 1; i >= 0; i--) for (let j = after.length - 1; j >= 0; j--) {
    best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], score[i][j] >= .4 ? score[i][j] + best[i + 1][j + 1] : 0);
  }
  const pairs: [number, number][] = [];
  for (let i = 0, j = 0; i < before.length && j < after.length;) {
    if (score[i][j] >= .4 && best[i][j] === score[i][j] + best[i + 1][j + 1]) pairs.push([i++, j++]);
    else if (best[i][j] === best[i + 1][j]) i++;
    else j++;
  }
  return pairs;
}

export function diffRevision(before: readonly string[], after: readonly { id: string; raw: string }[]): RevisionDiff {
  const changes = new Map<string, ParagraphChange>(), removed = new Map<string, string[]>();
  const counts = { modified: 0, added: 0, removed: 0 };
  const remove = (raw: string, beforeId: string) => {
    const list = removed.get(beforeId) ?? []; list.push(raw); removed.set(beforeId, list); counts.removed++;
  };
  const ops = diffSequences(before.map(paragraphKey), after.map(paragraph => paragraphKey(paragraph.raw)), 4000)
    ?? [...before.map((_, a) => ({ type: 'delete' as const, a, b: 0 })), ...after.map((_, b) => ({ type: 'insert' as const, a: before.length, b }))];
  for (const part of segments(ops)) {
    if (part.equal) continue;
    const pairs = pairRewrites(part.a.map(i => before[i]), part.b.map(j => after[j].raw));
    let i = 0, j = 0;
    const flushTo = (untilA: number, untilB: number) => {
      const next = (index: number) => after[part.at + index]?.id ?? '';
      for (; i < untilA; i++) remove(before[part.a[i]], next(j));
      for (; j < untilB; j++) { changes.set(after[part.b[j]].id, { kind: 'added' }); counts.added++; }
    };
    for (const [x, y] of pairs) {
      flushTo(x, y);
      const change = paragraphChange(before[part.a[x]], after[part.b[y]].raw);
      const id = after[part.b[y]].id;
      if (change?.kind === 'added') { remove(before[part.a[x]], id); changes.set(id, change); counts.added++; }
      else if (change) { changes.set(id, change); counts.modified++; }
      i++; j++;
    }
    flushTo(part.a.length, part.b.length);
  }
  return { changes, removed, counts };
}

/**
 * A sentence's TeX with its share of the paragraph's changes marked: `start`–`end` is where the sentence sits in the
 * paragraph, and `removals` are the removed texts this sentence shows.
 */
export function markSentence(raw: string, start: number, end: number, added: readonly Span[], removals: readonly Removal[]) {
  const inserts: { at: number; order: number; text: string }[] = [];
  for (const span of added) {
    const from = Math.max(start, span.start), to = Math.min(end, span.end);
    if (from >= to || !/\S/.test(raw.slice(from, to))) continue;
    inserts.push({ at: from, order: 2, text: `\\${diffAddCommand}{` }, { at: to, order: 0, text: '}' });
  }
  // Latin words either side need a space, which stays outside the struck text.
  const spaced = (char = '') => /[\p{L}\p{N}]/u.test(char) && !cjk.test(char);
  for (const removal of removals) {
    const at = Math.min(end, Math.max(start, removal.at));
    const before = spaced(raw[at - 1]) || /[.,;:!?)\]}$]/.test(raw[at - 1] ?? '') ? spaced(removal.raw[0]) || removal.raw[0] === '\\' || removal.raw[0] === '$' : false;
    const after = (spaced(raw[at]) || raw[at] === '\\' || raw[at] === '$') && !cjk.test(removal.raw.at(-1) ?? '');
    inserts.push({ at, order: 1, text: `${before && at > start ? ' ' : ''}\\${diffRemoveCommand}{${removal.raw}}${after ? ' ' : ''}` });
  }
  if (!inserts.length) return raw.slice(start, end);
  inserts.sort((x, y) => x.at - y.at || x.order - y.order);
  let result = '', cursor = start;
  for (const insert of inserts) { result += raw.slice(cursor, insert.at) + insert.text; cursor = insert.at; }
  return result + raw.slice(cursor, end);
}

/** Which sentence shows each removal: the last one starting at or before it, so text removed between sentences trails the earlier one. */
export function removalsBySentence(sentences: readonly { start: number }[], removals: readonly Removal[]) {
  const owned = new Map<number, Removal[]>();
  for (const removal of removals) {
    let owner = 0;
    for (let i = 0; i < sentences.length; i++) if (sentences[i].start <= removal.at) owner = i;
    const list = owned.get(owner) ?? []; list.push(removal); owned.set(owner, list);
  }
  return owned;
}
