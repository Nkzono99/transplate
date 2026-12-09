import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { commit, git, pull, push, status } from '../electron/git';

test('commit includes selected files only; push and clean ff-only pull work with a real remote', async () => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'transplate-git-'));
  const origin = path.join(base, 'origin.git'), work = path.join(base, 'work'), second = path.join(base, 'second');
  await git(base, ['init', '--bare', origin]);
  await git(base, ['clone', origin, work]);
  for (const root of [work]) {
    await git(root, ['config', 'user.name', 'Test']);
    await git(root, ['config', 'user.email', 'test@example.invalid']);
  }
  await writeFile(path.join(work, '原稿 file.tex'), 'initial\n');
  await writeFile(path.join(work, 'unrelated.txt'), 'initial\n');
  await git(work, ['add', '.']);
  await git(work, ['commit', '-m', 'initial']);
  await push(work);
  await writeFile(path.join(work, '原稿 file.tex'), 'initial\n%> review\n');
  await writeFile(path.join(work, 'unrelated.txt'), 'staged elsewhere\n');
  await git(work, ['add', 'unrelated.txt']);
  const before = await status(work);
  assert.deepEqual(before.files.map(f => f.path).sort(), ['unrelated.txt', '原稿 file.tex'].sort());
  await commit(work, 'review selected manuscript', ['原稿 file.tex']);
  const committed = await git(work, ['show', '--name-only', '--format=', 'HEAD']);
  assert.match(committed, /原稿|\\/); // Git may quote non-ASCII filenames.
  assert.ok(!committed.includes('unrelated.txt'));
  const remaining = await status(work);
  assert.deepEqual(remaining.files.map(f => f.path), ['unrelated.txt']);
  assert.equal(remaining.files[0].status, 'M.');
  await assert.rejects(pull(work), /コミット/);
  await commit(work, 'save unrelated work', ['unrelated.txt']);
  await push(work);
  await git(base, ['clone', origin, second]);
  await git(second, ['config', 'user.name', 'Second']);
  await git(second, ['config', 'user.email', 'second@example.invalid']);
  await writeFile(path.join(second, 'remote.txt'), 'from remote\n');
  await git(second, ['add', '.']);
  await git(second, ['commit', '-m', 'remote change']);
  await push(second);
  await pull(work);
  assert.equal((await git(work, ['show', 'HEAD:remote.txt'])).trim(), 'from remote');
  assert.equal((await status(work)).files.length, 0);
});
