import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createHash as browserHash } from '../src/web/shims/crypto';

test('the browser hash matches Node, so paragraph hashes and saved pairs agree across devices', () => {
  const samples = ['', 'a', '日本語の段落。\n%> コメント', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), randomBytes(1000).toString('base64')];
  for (const sample of samples) assert.equal(browserHash('sha256').update(sample).digest('hex'), createHash('sha256').update(sample).digest('hex'));
});

test('offline comments merge under a coauthor\'s edits, and overlapping edits are refused', async () => {
  const { mergeFile } = await import('../src/web/git');
  const bytes = (text: string) => new TextEncoder().encode(text), text = (data?: Uint8Array) => data && new TextDecoder().decode(data);
  const base = 'first line\nsecond line\nthird line\n';
  const local = 'first line\n%> comment\nsecond line\nthird line\n';
  assert.equal(text(mergeFile(bytes(base), bytes(local), bytes('first line\nsecond line\nthird line changed\n'))), 'first line\n%> comment\nsecond line\nthird line changed\n');
  assert.equal(mergeFile(bytes(base), bytes(local), bytes('first line\n%> other comment\nsecond line\nthird line\n')), undefined);
});
