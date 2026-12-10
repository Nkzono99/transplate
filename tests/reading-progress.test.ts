import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changedSentenceKeys, indexReading, pruneReadMarks, summarizeReading } from '../src/shared/reading-progress';
import type { DocumentInfo, Paragraph } from '../src/shared/types';

function manuscript(lines: Array<[string, string, string]>): DocumentInfo {
  const paragraphs = lines.map(([id, headingId, raw], ordinal): Paragraph => ({
    id, headingId, raw, ordinal, hash: raw, language: 'ja', file: 'main.tex', key: 'main.tex',
    line: ordinal + 1, endLine: ordinal + 1, section: headingId, text: raw,
  }));
  return { main: 'main.tex', stale: false, paragraphs, headings: [
    { id: 'abstract', title: 'Abstract', level: 0, kind: 'abstract' },
    { id: 'chapter', title: 'Methods', level: 0, kind: 'chapter' },
    { id: 'section', title: 'Setup', level: 1, kind: 'section' },
  ] };
}

test('a new snapshot keeps unchanged read sentences even when paragraph IDs shift', () => {
  const before = indexReading(manuscript([['a', 'abstract', 'Context.'], ['b', 'section', 'Boundary forces remain. The domain is small.']]));
  const marks = new Set(before.keys);
  const after = indexReading(manuscript([
    ['a', 'abstract', 'Context.'], ['b', 'chapter', 'A new introduction.'],
    ['c', 'section', 'Boundary forces remain. The domain is large.'],
  ]));
  const valid = pruneReadMarks(after, marks);
  const progress = summarizeReading(after, valid);
  assert.equal(valid.size, 2);
  assert.equal(progress.masks.get('c'), '10');
  assert.deepEqual(progress.sections.get('abstract'), { read: 1, total: 1, flagged: 0, commented: 0, both: 0 });
  assert.deepEqual(progress.sections.get('chapter'), { read: 1, total: 3, flagged: 0, commented: 0, both: 0 });
  assert.deepEqual(progress.sections.get('section'), { read: 1, total: 2, flagged: 0, commented: 0, both: 0 });
  assert.equal(progress.read, 2);
  assert.equal(progress.total, 4);
  assert.equal(summarizeReading(before, valid).masks.get('b'), '10', 'A reverted edit must be read again');
});

test('identical occurrences can be read individually', () => {
  const index = indexReading(manuscript([['a', 'section', 'No data. No data.']]));
  const first = index.byParagraph.get('a')!.keys[0]!;
  assert.equal(summarizeReading(index, new Set([first])).masks.get('a'), '10');
});

test('the reading gauge counts annotations only on read sentences and counts overlaps once', () => {
  const index = indexReading(manuscript([['a', 'section', 'Plain sentence. Flagged sentence. Commented sentence. Both markers. Still unread.']]));
  const keys = [...index.keys];
  const progress = summarizeReading(index, new Set(keys.slice(0, 4)), new Set([keys[1], keys[3], keys[4]]), new Map([['a', '00111']]));
  const expected = { read: 4, total: 5, flagged: 1, commented: 1, both: 1 };
  assert.deepEqual(progress.sections.get('chapter'), expected);
  assert.deepEqual(progress.sections.get('section'), expected);
  assert.equal(progress.flagged + progress.commented + progress.both, 3);
  assert.equal(progress.masks.get('a'), '11110');
});

test('Pull marks changed and additional sentences and skips text under renamed pair IDs', () => {
  const before = manuscript([['a', 'chapter', 'Context. The domain is small. Repeated.']]);
  before.paragraphs[0].marker = 'before';
  const after = manuscript([
    ['b', 'chapter', 'Context. The domain is large. Repeated. Repeated.'],
  ]);
  after.paragraphs[0].marker = 'after';
  const keys = indexReading(after).byParagraph.get('b')!.keys;
  assert.deepEqual(changedSentenceKeys(before, after), [keys[1], keys[3]]);
  assert.deepEqual(changedSentenceKeys(after, after), []);
});
