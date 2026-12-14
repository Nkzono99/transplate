import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reapplyComments, mergeAlignments } from '../electron/reapply';

const base = ['\\section{Model}', '', '電位はポアソン方程式で決まる。境界条件は外側で与える。', '', '次の段落である。', ''].join('\n');

test('comments are put back before their paragraphs on a version a coauthor rewrote', () => {
  const local = base.replace('電位は', '%> [selection] 電位はポアソン方程式で決まる。\n%> 式番号を付けてください。\n電位は')
    .replace('次の段落', '%> [selection] 次の段落である。\n%> 不要では？\n次の段落');
  // The coauthor rewrote the first line of the commented paragraph and added a paragraph above it.
  const remote = ['\\section{Model}', '', '新しい導入の段落。', '', '電位はポアソン方程式で決まる。境界条件は遠方で与える。', '', '次の段落である。', ''].join('\n');
  const result = reapplyComments(base, local, remote, 'model.tex', 'ja')!;
  assert.equal(result.placed, 2);
  assert.deepEqual(result.approximate, []);
  assert.equal(result.content, ['\\section{Model}', '', '新しい導入の段落。', '',
    '%> [selection] 電位はポアソン方程式で決まる。', '%> 式番号を付けてください。', '電位はポアソン方程式で決まる。境界条件は遠方で与える。', '',
    '%> [selection] 次の段落である。', '%> 不要では？', '次の段落である。', ''].join('\n'));
});

test('a comment whose sentence is gone stays near its place and is reported; text edits are not re-applied', () => {
  const local = base.replace('次の段落', '%> [selection] 次の段落である。\n%> 不要では？\n次の段落');
  const remote = base.replace('次の段落である。', 'まったく別の文。');
  const result = reapplyComments(base, local, remote, 'model.tex', 'ja')!;
  assert.deepEqual(result.approximate, ['次の段落である。']);
  assert.match(result.content, /%> 不要では？\nまったく別の文。/);
  assert.equal(reapplyComments(base, local.replace('境界条件は外側で', '境界条件は内側で'), remote, 'model.tex', 'ja'), undefined);
});

test('saved pairs from both sides are kept', () => {
  const merged = JSON.parse(mergeAlignments('[{"source":"a","target":"b"},{"source":"c","target":"d"}]', '[{"source":"a","target":"b"},{"source":"e","target":"f"}]')!);
  assert.deepEqual(merged.map((entry: { source: string }) => entry.source), ['a', 'e', 'c']);
});
