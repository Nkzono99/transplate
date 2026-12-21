import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffRevision, diffSequences, markSentence, paragraphChange, removalsBySentence } from '../src/shared/revision-diff';
import { splitSentences } from '../src/shared/sentences';

/** The paragraph as the reader shows it with changes marked, `[+…]` added and `[-…]` removed. */
function marked(before: string, after: string) {
  const change = paragraphChange(before, after);
  if (change?.kind !== 'modified') return change?.kind;
  const sentences = splitSentences(after);
  const owned = removalsBySentence(sentences, change.removed);
  return sentences.map((sentence, index) => markSentence(after, sentence.start, sentence.end, change.added, owned.get(index) ?? []))
    .join(' ').replace(/\\transplatediffadd\{((?:[^{}]|\{[^{}]*\})*)\}/g, '[+$1]').replace(/\\transplatediffdel\{((?:[^{}]|\{[^{}]*\})*)\}/g, '[-$1]');
}

test('the edit script rebuilds the new sequence from the old one', () => {
  const letters = 'abcab'.split('');
  for (let round = 0; round < 200; round++) {
    const a = Array.from({ length: round % 13 }, (_, i) => letters[(i * 7 + round) % 5]);
    const b = Array.from({ length: (round * 3) % 11 }, (_, i) => letters[(i * 5 + round * 2) % 5]);
    const ops = diffSequences(a, b)!;
    assert.deepEqual(ops.filter(op => op.type !== 'delete').map(op => b[op.b]), b);
    assert.deepEqual(ops.filter(op => op.type !== 'insert').map(op => a[op.a]), a);
    for (const op of ops) if (op.type === 'equal') assert.equal(a[op.a], b[op.b]);
  }
});

test('words are marked where they were added and removed, keeping the spaces around them', () => {
  assert.equal(marked('We study the plasma sheath.', 'We study the dense plasma sheath.'), 'We study the [+dense] plasma sheath.');
  assert.equal(marked('We study the thin plasma sheath.', 'We study the plasma sheath.'), 'We study the [-thin] plasma sheath.');
  assert.equal(marked('The sheath is thin.', 'The sheath is thick.'), 'The sheath is [-thin] [+thick].');
});

test('Japanese is compared by character, and a lone particle left in common joins the change', () => {
  assert.equal(marked('本研究では、プラズマのシースを解析する。', '本研究では、粒子シミュレーションによりシースを解析する。'), '本研究では、[-プラズマの][+粒子シミュレーションにより]シースを解析する。');
  assert.equal(marked('電子の温度を測定した。', '電子とイオンの温度を測定した。'), '電子[+とイオン]の温度を測定した。');
});

test('formulas, citations and groups change as a whole', () => {
  assert.equal(marked('The energy is $E = mc^2$ here.', 'The energy is $E = m c^3$ here.'), 'The energy is [-$E = mc^2$] [+$E = m c^3$] here.');
  assert.equal(marked('As shown in \\cite{a}.', 'As shown in \\cite{a,b}.'), 'As shown in [-\\cite{a}] [+\\cite{a,b}].');
  // Whitespace and line breaks alone are no change.
  assert.equal(paragraphChange('A  b\nc.', 'A b c.'), undefined);
});

test('a change in the second sentence is marked there, and removed sentences stay in place', () => {
  assert.equal(marked('First one. Second one. Third one.', 'First one. Third one.'), 'First one. [-Second one.] Third one.');
  assert.equal(marked('First one. Second one.', 'First one. Second two.'), 'First one. Second [-one] [+two].');
});

test('paragraphs are matched by text: rewrites, insertions and removals', () => {
  const before = ['Intro text here.', 'Old method paragraph that we drop.', 'Results are good and robust.', 'Closing words.'];
  const after = [
    { id: 'p0', raw: 'Intro text here.' },
    { id: 'p1', raw: 'Results are very good and robust.' },
    { id: 'p2', raw: 'A brand new discussion of limitations.' },
    { id: 'p3', raw: 'Closing words.' },
  ];
  const diff = diffRevision(before, after);
  assert.deepEqual(diff.counts, { modified: 1, added: 1, removed: 1 });
  assert.equal(diff.changes.get('p1')?.kind, 'modified');
  assert.equal(diff.changes.get('p2')?.kind, 'added');
  assert.deepEqual(diff.removed.get('p1'), ['Old method paragraph that we drop.']);
  assert.equal(diff.changes.has('p0') || diff.changes.has('p3'), false);
  // A paragraph removed at the end has no paragraph after it.
  assert.deepEqual(diffRevision(['A.', 'B gone entirely.'], [{ id: 'q', raw: 'A.' }]).removed.get(''), ['B gone entirely.']);
});

test('list markup is never wrapped, so the list keeps its layout', () => {
  const before = '\\begin{itemize}\n\\item First point.\n\\end{itemize}';
  const after = '\\begin{itemize}\n\\item First point.\n\\item Second point.\n\\end{itemize}';
  const change = paragraphChange(before, after);
  assert.equal(change?.kind, 'modified');
  if (change?.kind !== 'modified') return;
  for (const span of change.added) assert.doesNotMatch(after.slice(span.start, span.end), /\\(?:item|begin|end)\b/);
  assert.deepEqual(change.added.map(span => after.slice(span.start, span.end)), ['Second point.']);
});
