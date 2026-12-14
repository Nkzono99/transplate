// iPad/browser version: open a GitHub repository, review by touch, keep working offline, and Sync.
// GitHub is replaced by an in-memory fake that serves the demo paper as a repository.
import { webkit, devices } from 'playwright';
import { preview } from 'vite';
import { readdir, readFile } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import assert from 'node:assert/strict';

const sha = () => randomBytes(20).toString('hex');
class FakeGitHub {
  blobs = new Map(); trees = new Map(); commits = new Map(); head = '';
  constructor(files) {
    const tree = new Map([...files].map(([file, data]) => [file, this.blob(data)]));
    this.head = this.commit('initial', this.tree(tree), null);
  }
  blob(data) { const id = createHash('sha1').update(data).digest('hex'); this.blobs.set(id, Buffer.from(data)); return id; }
  tree(map) { const id = sha(); this.trees.set(id, map); return id; }
  commit(message, tree, parent) { const id = sha(); this.commits.set(id, { message, tree, parent }); return id; }
  files(commit = this.head) { return this.trees.get(this.commits.get(commit).tree); }
  read(file) { return this.blobs.get(this.files().get(file))?.toString('utf8'); }
  /** A coauthor pushing from elsewhere. */
  push(file, content, message) {
    const next = new Map(this.files()); next.set(file, this.blob(content));
    this.head = this.commit(message, this.tree(next), this.head);
  }
  log(commit = this.head) { const result = []; for (let id = commit; id; id = this.commits.get(id).parent) result.push(this.commits.get(id).message); return result; }
}

async function repositoryFiles(directory) {
  const files = new Map();
  async function walk(relative) {
    for (const entry of await readdir(path.join(directory, relative), { withFileTypes: true })) {
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(name); else files.set(name, await readFile(path.join(directory, name)));
    }
  }
  await walk('');
  return files;
}

const fake = new FakeGitHub(await repositoryFiles('examples/demo-paper'));
let online = true;
/** The fake answers on the app's origin under /__github; the app is pointed there through localStorage. */
async function github(request, response) {
  if (!online) { request.socket.destroy(); return; }
  const chunks = []; for await (const chunk of request) chunks.push(chunk);
  const url = new URL(request.url, 'http://localhost'), p = url.pathname.replace(/^\/repos\/owner\/paper/, '');
  const reply = (body, status = 200) => { response.writeHead(status, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(body)); };
  if (request.headers.authorization !== 'Bearer github_pat_test') return reply({ message: 'Bad credentials' }, 401);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
  if (url.pathname === '/user') return reply({ login: 'owner' });
  if (url.pathname === '/user/repos') return reply([{ full_name: 'owner/paper', private: true }]);
  if (p === '') return reply({ default_branch: 'main' });
  if (p === '/git/ref/heads/main') return reply({ object: { sha: fake.head } });
  let match;
  if ((match = /^\/git\/commits\/(\w+)$/.exec(p))) return reply({ tree: { sha: fake.commits.get(match[1]).tree } });
  if ((match = /^\/git\/trees\/(\w+)$/.exec(p))) return reply({ truncated: false, tree: [...fake.trees.get(match[1])].map(([file, id]) => ({ path: file, mode: '100644', type: 'blob', sha: id, size: fake.blobs.get(id).length })) });
  if ((match = /^\/git\/blobs\/(\w+)$/.exec(p)) && request.method === 'GET') { response.writeHead(200); response.end(fake.blobs.get(match[1])); return; }
  if (p === '/git/blobs') return reply({ sha: fake.blob(Buffer.from(body.content, 'base64')) }, 201);
  if (p === '/git/trees') {
    const next = new Map(fake.trees.get(body.base_tree));
    for (const entry of body.tree) entry.sha ? next.set(entry.path, entry.sha) : next.delete(entry.path);
    return reply({ sha: fake.tree(next) }, 201);
  }
  if (p === '/git/commits') return reply({ sha: fake.commit(body.message, body.tree, body.parents[0]) }, 201);
  if (p === '/git/refs/heads/main') {
    if (fake.commits.get(body.sha).parent !== fake.head) return reply({ message: 'Update is not a fast forward' }, 422);
    fake.head = body.sha; return reply({ object: { sha: body.sha } });
  }
  return reply({ message: `Not handled: ${request.method} ${url.pathname}` }, 404);
}

const server = await preview({ configFile: 'vite.web.config.ts', preview: { port: 4174, strictPort: true }, plugins: [{ name: 'fake-github', configurePreviewServer(server) { server.middlewares.use('/__github', (request, response) => void github(request, response)); } }] });
const browser = await webkit.launch();
const context = await browser.newContext({ ...devices['iPad Pro 11 landscape'] });
await context.addInitScript(() => localStorage.setItem('transplate.githubApi', '/__github'));
const page = await context.newPage();
const errors = [];
page.on('pageerror', error => errors.push(error.message));
try {
  await page.goto('http://127.0.0.1:4174/');
  // Open: token, repository list, download.
  await page.getByRole('button', { name: 'GitHub のリポジトリを開く' }).tap();
  await page.getByLabel('アクセストークン').fill('github_pat_test');
  await page.getByRole('button', { name: '保存して一覧を読み込む' }).tap();
  await page.getByLabel('リポジトリ一覧', { exact: true }).selectOption('owner/paper');
  await page.getByRole('button', { name: 'ダウンロードして開く' }).tap();
  await page.locator('[data-paragraph]').first().waitFor();
  await page.getByRole('button', { name: '本文', exact: true }).tap();

  // Review without a keyboard: select, flip, read, flag and comment from the toolbar.
  const toolbar = page.getByRole('toolbar', { name: '選択した文の操作' });
  const sentence = index => page.locator('[data-paragraph]').first().locator(`[data-sentence="${index}"]`);
  await sentence(0).tap();
  await sentence(0).and(page.locator('[data-selected="true"]')).waitFor();
  await toolbar.getByRole('button', { name: '反転' }).tap();
  await page.locator('.sentence-flipped').waitFor();
  assert.match(await sentence(0).innerText(), /We examine/);
  await toolbar.getByRole('button', { name: '反転' }).tap();
  await page.waitForFunction(() => !document.querySelector('.sentence-flipped'));
  await page.screenshot({ path: 'artifacts/web-ipad.png' });
  // Portrait: the outline moves behind a button, leaving the manuscript and the review panel side by side.
  await page.setViewportSize({ width: 834, height: 1194 });
  await page.getByRole('button', { name: '目次', exact: true }).tap();
  await page.waitForFunction(() => document.querySelector('.sidebar').getBoundingClientRect().left >= 0);
  await page.screenshot({ path: 'artifacts/web-ipad-portrait.png' });
  await page.locator('.outline button').first().tap();
  await page.waitForFunction(() => !document.querySelector('.workspace.outline-open'));
  await page.setViewportSize(devices['iPad Pro 11 landscape'].viewport);
  await sentence(0).tap();
  await toolbar.getByRole('button', { name: '既読にして次へ' }).tap();
  await sentence(1).and(page.locator('[data-selected="true"]')).waitFor();
  assert.equal(await sentence(0).evaluate(node => node.classList.contains('sentence-unread')), false);
  await toolbar.getByRole('button', { name: 'フラグ', exact: true }).tap();
  await sentence(1).and(page.locator('.sentence-flagged')).waitFor();
  await toolbar.getByRole('button', { name: 'コメント' }).tap();
  const composer = page.getByLabel('添削コメント', { exact: true });
  await composer.fill('目的を先に述べてください。');
  await page.getByRole('button', { name: 'コメントを追加', exact: true }).tap();
  await sentence(1).and(page.locator('.sentence-commented')).waitFor();
  const sync = page.locator('.header-actions').getByRole('button', { name: /^Sync/ });
  assert.match(await sync.innerText(), /1/);

  // Offline: the app and the manuscript open from the device, and comments can still be written.
  await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistration())?.active);
  online = false;
  await context.setOffline(true);
  await page.reload();
  await sentence(1).and(page.locator('.sentence-commented')).waitFor();
  await sentence(2).tap();
  await toolbar.getByRole('button', { name: 'コメント' }).tap();
  await composer.fill('圏外で書いたコメント。');
  await page.getByRole('button', { name: 'コメントを追加', exact: true }).tap();
  await sentence(2).and(page.locator('.sentence-commented')).waitFor();
  await sync.tap();
  await page.getByRole('alert').filter({ hasText: 'GitHub に接続できません' }).waitFor();
  await page.getByRole('button', { name: 'エラーを閉じる' }).tap();

  // Back online, a coauthor has pushed meanwhile; Sync merges under the local comments and commits them.
  fake.push('manuscript/sections/introduction.tex', `${fake.read('manuscript/sections/introduction.tex')}\n% coauthor note\n`, 'coauthor: note');
  online = true;
  await context.setOffline(false);
  await sync.tap();
  await page.getByText('同期しました', { exact: true }).waitFor();
  const abstract = fake.read('manuscript/sections/abstract.tex');
  assert.ok(abstract.includes('%> 目的を先に述べてください。') && abstract.includes('%> 圏外で書いたコメント。'), abstract);
  assert.ok(fake.read('manuscript/sections/introduction.tex').includes('% coauthor note'));
  assert.deepEqual(fake.log().slice(0, 2), ['review: 原稿に添削コメントを追加', 'coauthor: note']);
  assert.doesNotMatch(await sync.innerText(), /\d/);
  assert.deepEqual(errors, []);
  console.log('Web smoke passed: GitHub open, touch review, offline comments and Sync. Screenshots: artifacts/web-ipad.png, artifacts/web-ipad-portrait.png');
} catch (error) {
  console.error('Page:', (await page.locator('body').innerText().catch(() => '')).slice(-800), errors);
  await page.screenshot({ path: 'artifacts/web-failure.png' }).catch(() => {});
  throw error;
} finally {
  await browser.close();
  await new Promise(resolve => server.httpServer.close(resolve));
}
