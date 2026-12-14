import { diffIndices } from 'node-diff3';
import type { Language } from '../src/shared/types';
import { commentBlocks, isReviewLine, normalize, readable } from './manuscript';

/**
 * Re-applies review comments onto a file someone else changed, instead of merging lines. Comments are placed
 * before the paragraph they belong to: found by the line that followed them, then by the quoted text. Only
 * comment lines may differ between `base` and `local`; otherwise there is nothing safe to do and the result
 * is undefined.
 */
export interface Reapplied { content: string; placed: number; approximate: string[] }

const separator = (line = '') => line.trim() === '%';
const lineEnding = (text: string) => /\r\n/.test(text) ? '\r\n' : '\n';
const splitLines = (text: string) => text.replace(/^﻿/, '').split(/\r\n|\n|\r/);

/** Whether local changed nothing but review comments (and the `%` lines that separate them). */
export function onlyComments(base: string, local: string) {
  const a = splitLines(base), b = splitLines(local);
  return diffIndices(a, b).every(change =>
    a.slice(change.buffer1[0], change.buffer1[0] + change.buffer1[1]).every(line => isReviewLine(line) || separator(line))
    && b.slice(change.buffer2[0], change.buffer2[0] + change.buffer2[1]).every(line => isReviewLine(line) || separator(line)));
}

export function reapplyComments(base: string, local: string, remote: string, file: string, language: Language): Reapplied | undefined {
  if (!onlyComments(base, local)) return;
  const baseLines = splitLines(base), localLines = splitLines(local), lines = splitLines(remote);
  const bom = remote.startsWith('﻿') ? '﻿' : '';
  const blocks = (source: string[]) => commentBlocks(source, file, language).map(block => ({ ...block, text: source.slice(block.start, block.end).join('\n') }));
  const before = blocks(baseLines), after = blocks(localLines);
  const count = (list: { text: string }[]) => { const result = new Map<string, number>(); for (const item of list) result.set(item.text, (result.get(item.text) ?? 0) + 1); return result; };
  const inBase = count(before), inLocal = count(after);
  // Comments removed locally are removed from the remote version too, when they are still there.
  for (const block of before) {
    if ((inLocal.get(block.text) ?? 0) >= (inBase.get(block.text) ?? 0)) continue;
    inBase.set(block.text, inBase.get(block.text)! - 1);
    const size = block.end - block.start;
    for (let i = 0; i + size <= lines.length; i++) if (lines.slice(i, i + size).join('\n') === block.text) {
      const dropSeparator = separator(lines[i - 1]) && isReviewLine(lines[i - 2]) ? 1 : 0;
      lines.splice(i - dropSeparator, size + dropSeparator); break;
    }
  }
  const added = after.filter(block => {
    const remaining = inBase.get(block.text) ?? 0;
    if (remaining > 0) { inBase.set(block.text, remaining - 1); return false; }
    return true;
  });
  // Paragraphs of the remote version, for finding a comment by its quote.
  const paragraphs: { start: number; text: string }[] = [];
  for (let i = 0; i < lines.length;) {
    while (i < lines.length && !lines[i].trim()) i++;
    const start = i; const text: string[] = [];
    while (i < lines.length && lines[i].trim()) { if (!isReviewLine(lines[i])) text.push(lines[i]); i++; }
    if (text.length) paragraphs.push({ start, text: normalize(readable(text.join('\n'))) });
  }
  const insertions: { at: number; lines: string[] }[] = [], approximate: string[] = [];
  for (const block of added) {
    const anchor = localLines.slice(block.end).find(line => line.trim() && !isReviewLine(line) && !separator(line));
    const quote = normalize(block.comment.quote);
    const ratio = block.start / Math.max(1, localLines.length);
    const exact = anchor === undefined ? [] : lines.flatMap((line, index) => line === anchor ? [index] : []);
    let at = exact.length ? exact.reduce((best, index) => Math.abs(index - ratio * lines.length) < Math.abs(best - ratio * lines.length) ? index : best) : undefined;
    if (at === undefined && quote) at = paragraphs.find(paragraph => paragraph.text.includes(quote))?.start;
    if (at === undefined) {
      // Keep the comment near where it was, at a paragraph start, and say so.
      const target = ratio * lines.length;
      at = (paragraphs.find(paragraph => paragraph.start >= target) ?? paragraphs.at(-1))?.start ?? lines.length;
      approximate.push(block.comment.quote || block.comment.body.split('\n')[0]);
    }
    insertions.push({ at, lines: localLines.slice(block.start, block.end) });
  }
  // From the bottom up, so earlier positions stay valid; comments for the same place keep their order.
  insertions.map((insertion, order) => ({ ...insertion, order })).sort((a, b) => b.at - a.at || b.order - a.order).forEach(insertion => {
    const lead = isReviewLine(lines[insertion.at - 1]) ? ['%'] : [];
    lines.splice(insertion.at, 0, ...lead, ...insertion.lines);
  });
  return { content: bom + lines.join(lineEnding(remote)), placed: added.length, approximate };
}

/** Saved pairs: the remote list, plus the local pairs it does not have. */
export function mergeAlignments(local: string, remote: string) {
  try {
    const mine = JSON.parse(local), theirs = JSON.parse(remote);
    if (!Array.isArray(mine) || !Array.isArray(theirs)) return;
    const key = (entry: { source?: string; target?: string }) => `${entry.source}\n${entry.target}`;
    const known = new Set(theirs.map(key));
    return `${JSON.stringify([...theirs, ...mine.filter(entry => !known.has(key(entry)))], null, 2)}\n`;
  } catch { return; }
}
