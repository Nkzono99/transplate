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

test('diverged pull offers merge or rebase and aborts on conflict', async t => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'transplate-git-diverged-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const origin = path.join(base, 'origin.git');
  const work = path.join(base, 'work');
  const second = path.join(base, 'second');
  await git(base, ['init', '--bare', '--initial-branch=main', origin]);
  await git(base, ['clone', origin, work]);
  await git(base, ['clone', origin, second]);
  for (const repo of [work, second]) {
    await git(repo, ['config', 'user.name', 'Test']);
    await git(repo, ['config', 'user.email', 'test@example.invalid']);
  }
  const commitFile = async (repo: string, file: string, text: string) => {
    await writeFile(path.join(repo, file), text);
    await git(repo, ['add', file]);
    await git(repo, ['commit', '-m', `${file} ${text.trim()}`]);
  };
  await commitFile(work, 'shared.txt', 'base\n');
  await push(work);
  await git(second, ['pull']);
  const head = async () => (await git(work, ['rev-parse', 'HEAD'])).trim();

  await commitFile(second, 'remote.txt', 'remote 1\n');
  await push(second);
  await commitFile(work, 'local.txt', 'local 1\n');
  const before = await head();
  assert.deepEqual((await pull(work)).diverged, { ahead: 1, behind: 1 });
  assert.equal(await head(), before);
  await pull(work, 'merge');
  assert.equal((await git(work, ['rev-list', '--parents', '-n', '1', 'HEAD'])).trim().split(' ').length, 3);
  await push(work);

  await git(second, ['pull']);
  await commitFile(second, 'remote.txt', 'remote 2\n');
  await push(second);
  await commitFile(work, 'local.txt', 'local 2\n');
  await pull(work, 'rebase');
  assert.equal((await git(work, ['rev-list', '--count', '@{upstream}..HEAD'])).trim(), '1');
  assert.equal((await git(work, ['show', 'HEAD:remote.txt'])).trim(), 'remote 2');
  await push(work);

  await git(second, ['pull']);
  await commitFile(second, 'shared.txt', 'remote edit\n');
  await push(second);
  await commitFile(work, 'shared.txt', 'local edit\n');
  const conflicted = await head();
  for (const mode of ['merge', 'rebase'] as const) {
    await assert.rejects(pull(work, mode), /中止/);
    assert.equal(await head(), conflicted);
    assert.equal((await status(work)).files.length, 0);
  }
});
