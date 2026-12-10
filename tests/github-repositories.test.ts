import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cloneTarget, fetchGitHubRepositories } from '../electron/github-repositories';

test('the GitHub picker keeps owned and organization repositories from all CLI output pages', async () => {
  const result = await fetchGitHubRepositories(async args => args[0] === 'user' ? 'reader\n'
    : 'reader/draft\tprivate\nteam/shared-paper\tinternal\nreader/DRAFT\tprivate\nreader/example\tpublic\n');
  assert.deepEqual(result, { status: 'ready', account: 'reader', repositories: [
    { name: 'reader/DRAFT', visibility: 'private' }, { name: 'team/shared-paper', visibility: 'internal' }, { name: 'reader/example', visibility: 'public' },
  ] });
  assert.deepEqual(await fetchGitHubRepositories(async () => { throw { code: 'ENOENT' }; }), { status: 'missing' });
  assert.deepEqual(await fetchGitHubRepositories(async () => { throw { stderr: 'gh: Bad credentials (HTTP 401)' }; }), { status: 'signed-out' });
});

test('only repositories selected from the account picker use the gh credential helper', () => {
  const list = cloneTarget({ repository: 'research-team/review-draft' });
  assert.equal(list.url, 'https://github.com/research-team/review-draft.git');
  assert.ok(list.config.includes('credential.https://github.com.helper=!gh auth git-credential'));
  assert.deepEqual(cloneTarget({ url: 'git@github.com:research-team/review-draft.git' }), {
    name: 'review-draft', url: 'git@github.com:research-team/review-draft.git', config: [],
  });
  assert.throws(() => cloneTarget({ url: 'https://github.com/team/..' }), /フォルダー名/);
  assert.throws(() => cloneTarget({ repository: 'other.example.com/team/draft' }), /GitHub/);
});
