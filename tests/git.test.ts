import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { commit, git, status } from '../electron/git';

test('commit includes only the selected manuscript and preserves unrelated staged changes', async t => {
  const work = await mkdtemp(path.join(os.tmpdir(), 'transplate-git-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  await git(work, ['init']);
  await git(work, ['config', 'user.name', 'Test']);
  await git(work, ['config', 'user.email', 'test@example.invalid']);
  await writeFile(path.join(work, '原稿 file.tex'), 'initial\n');
  await writeFile(path.join(work, 'unrelated.txt'), 'initial\n');
  await git(work, ['add', '.']);
  await git(work, ['commit', '-m', 'initial']);
  await writeFile(path.join(work, '原稿 file.tex'), 'initial\n%> review\n');
  await writeFile(path.join(work, 'unrelated.txt'), 'staged elsewhere\n');
  await git(work, ['add', 'unrelated.txt']);
  await commit(work, 'review selected manuscript', ['原稿 file.tex']);
  const committed = await git(work, ['-c', 'core.quotePath=false', 'diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD']);
  assert.equal(committed.trim(), '原稿 file.tex');
  const remaining = await status(work);
  assert.deepEqual(remaining.files, [{ path: 'unrelated.txt', status: 'M.' }]);
});
