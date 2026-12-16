import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { branches, git, pull, push, status, switchBranch } from '../../electron/git';
import { ProjectService } from '../../electron/project';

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
    assert.deepEqual((await pull(work, mode)).conflict, { files: ['shared.txt'] });
    assert.equal(await head(), conflicted);
    assert.equal((await status(work)).files.length, 0);
  }
});

test('after a conflict, comments are put back onto the remote manuscript and the old commits are kept', async t => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'transplate-git-reapply-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const origin = path.join(base, 'origin.git'), work = path.join(base, 'work'), second = path.join(base, 'second');
  await git(base, ['init', '--bare', '--initial-branch=main', origin]);
  await git(base, ['clone', origin, work]);
  await cp('examples/demo-paper', work, { recursive: true });
  for (const repo of [work]) { await git(repo, ['config', 'user.name', 'Test']); await git(repo, ['config', 'user.email', 'test@example.invalid']); }
  await git(work, ['add', '.']); await git(work, ['commit', '-m', 'initial']); await push(work);
  await git(base, ['clone', origin, second]);
  await git(second, ['config', 'user.name', 'Coauthor']); await git(second, ['config', 'user.email', 'coauthor@example.invalid']);
  const file = 'manuscript/sections/abstract.tex';
  // The coauthor rewrites the first sentence; here a comment is added right above it.
  const remoteText = (await readFile(path.join(second, file), 'utf8')).replace('影響を調べた。', '影響を詳しく調べた。');
  await writeFile(path.join(second, file), remoteText);
  await git(second, ['commit', '-am', 'coauthor: rewrite']); await push(second);
  const service = new ProjectService();
  const project = await service.open(work);
  const paragraph = project.documents.ja.paragraphs.find(p => p.file === file)!;
  await service.comment({ paragraphId: paragraph.id, expectedHash: paragraph.hash, quote: '後者を使うと、小さい領域でも基準となる解を再現できた。', body: '再現の条件を書いてください。' });
  await git(work, ['commit', '-am', 'review: comment']);
  const before = (await git(work, ['rev-parse', 'HEAD'])).trim();
  assert.ok((await service.pull('rebase')).conflict);
  const result = await service.reapplyComments();
  const text = await readFile(path.join(work, file), 'utf8');
  assert.ok(text.includes('影響を詳しく調べた。') && text.includes('%> 再現の条件を書いてください。'), text);
  assert.ok(text.indexOf('%> 再現の条件') < text.indexOf('影響を詳しく調べた。'));
  assert.deepEqual(result.approximate, []);
  assert.equal((await git(work, ['rev-list', '--count', '@{upstream}..HEAD'])).trim(), '1');
  assert.equal((await git(work, ['rev-parse', 'refs/transplate/before-reapply'])).trim(), before);
  assert.equal((await status(work)).files.length, 0);
});

test('a branch pushed from elsewhere is listed after a fetch and switched to, but not over uncommitted comments', async t => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'transplate-git-branch-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const origin = path.join(base, 'origin.git'), work = path.join(base, 'work'), second = path.join(base, 'second');
  await git(base, ['init', '--bare', '--initial-branch=main', origin]);
  await git(base, ['clone', origin, work]);
  await writeFile(path.join(work, 'paper.tex'), 'main draft\n');
  await git(work, ['add', 'paper.tex']);
  await git(work, ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'initial']);
  await push(work);
  await git(base, ['clone', origin, second]);
  await git(second, ['switch', '-c', 'trial']);
  await writeFile(path.join(second, 'paper.tex'), 'trial draft\n');
  await git(second, ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-am', 'try another opening']);
  await git(second, ['push', '-u', 'origin', 'trial']);

  assert.deepEqual((await branches(work)).map(branch => branch.name), ['main']);
  // The menu's fetch and Sync's Git commands take turns instead of meeting at Git's lock files.
  const service = new ProjectService();
  service.root = work;
  const order: string[] = [];
  let release!: () => void;
  const held = service.exclusive(() => new Promise<void>(resolve => { release = resolve; })).then(() => order.push('sync'));
  const fetched = service.branches(true).then(() => order.push('fetch'));
  const next = service.exclusive(async () => { order.push('next'); });
  await assert.rejects(next, /お待ちください/);
  release();
  await Promise.all([held, fetched]);
  await service.exclusive(async () => { order.push('after fetch'); });
  assert.deepEqual(order, ['sync', 'fetch', 'after fetch']);
  const during = service.branches(true).then(() => order.push('second fetch'));
  await service.exclusive(async () => { order.push('waited'); });
  await during;
  assert.deepEqual(order.slice(-2), ['second fetch', 'waited']);
  // Both commits can share a second, so the date order is not compared.
  assert.deepEqual((await branches(work, true)).map(({ name, current, remote, subject }) => ({ name, current, remote, subject })).sort((a, b) => b.name.localeCompare(a.name)), [
    { name: 'trial', current: false, remote: true, subject: 'try another opening' },
    { name: 'main', current: true, remote: false, subject: 'initial' },
  ]);
  await writeFile(path.join(work, 'paper.tex'), 'main draft\n%> comment\n');
  await assert.rejects(switchBranch(work, 'trial'), /コミット/);
  await git(work, ['checkout', '--', 'paper.tex']);
  await switchBranch(work, 'trial');
  assert.equal((await readFile(path.join(work, 'paper.tex'), 'utf8')).trim(), 'trial draft');
  assert.equal((await status(work)).upstream, 'origin/trial');
  await switchBranch(work, 'main');
  assert.equal((await readFile(path.join(work, 'paper.tex'), 'utf8')).trim(), 'main draft');

  // Deleted on the remote: the copy holding only pushed commits goes away; one with unpushed work stays, marked.
  await git(work, ['switch', '-c', 'unpushed']);
  await git(work, ['push', '-u', 'origin', 'unpushed']);
  await git(work, ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-m', 'not pushed']);
  await git(work, ['switch', 'main']);
  await git(second, ['push', 'origin', '--delete', 'trial', 'unpushed']);
  const listed = await branches(work, true);
  assert.deepEqual(listed.map(({ name, gone }) => ({ name, gone })).sort((a, b) => a.name.localeCompare(b.name)), [{ name: 'main', gone: undefined }, { name: 'unpushed', gone: true }]);
  assert.equal((await git(work, ['branch', '--list', 'trial'])).trim(), '');
});
