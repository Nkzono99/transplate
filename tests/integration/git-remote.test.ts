import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { git, pull, push, status } from '../../electron/git';

test('push and clean ff-only pull work with a real remote', async t => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'transplate-git-remote-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const origin = path.join(base, 'origin.git');
  const work = path.join(base, 'work');
  const second = path.join(base, 'second');
  await git(base, ['init', '--bare', '--initial-branch=main', origin]);
  await git(base, ['clone', origin, work]);
  await git(work, ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-m', 'initial']);
  await push(work);
  await git(base, ['clone', origin, second]);
  await writeFile(path.join(second, 'remote.txt'), 'from remote\n');
  await git(second, ['add', 'remote.txt']);
  await git(second, ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'remote change']);
  await push(second);

  const localDraft = path.join(work, 'local.txt');
  await writeFile(localDraft, 'local draft\n');
  await assert.rejects(pull(work), /コミット/);
  await rm(localDraft);
  await pull(work);
  assert.equal((await git(work, ['show', 'HEAD:remote.txt'])).trim(), 'from remote');
  assert.equal((await status(work)).files.length, 0);
});
