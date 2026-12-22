// iPad/browser version: open a GitHub repository, review by touch, keep working offline, and Sync.
// GitHub is replaced by an in-memory fake that serves the demo paper as a repository.
import { webkit, devices } from 'playwright';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { preview } from 'vite';
import { readdir, readFile } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import assert from 'node:assert/strict';

const sha = () => randomBytes(20).toString('hex');
class FakeGitHub {
  blobs = new Map(); trees = new Map(); commits = new Map(); refs = new Map(); tags = new Map();
  get head() { return this.refs.get('main'); }
  set head(commit) { this.refs.set('main', commit); }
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
  push(file, content, message, branch = 'main') {
    const parent = this.refs.get(branch) ?? this.head;
    const next = new Map(this.files(parent)); next.set(file, this.blob(content));
    this.refs.set(branch, this.commit(message, this.tree(next), parent));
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

const files = await repositoryFiles('examples/demo-paper');
// A PDF figure, drawn by PDF.js on the page.
const figure = await PDFDocument.create();
figure.addPage([300, 200]).drawText('Figure', { x: 40, y: 90, size: 40, font: await figure.embedFont(StandardFonts.Helvetica) });
files.set('figures/plot.pdf', Buffer.from(await figure.save()));
files.set('manuscript/sections/introduction.tex', Buffer.concat([files.get('manuscript/sections/introduction.tex'), Buffer.from('\n\\begin{figure}[t]\n\\centering\n\\includegraphics[width=0.6\\linewidth]{plot}\n\\caption{テスト図。}\n\\end{figure}\n')]));
files.set('manuscript/refs.bib', Buffer.from('@article{hockney1988, author={Hockney, Roger W. and Eastwood, James W.}, title={Computer Simulation Using Particles}, journal={Journal of Computational Physics}, year={1988}, volume={76}, number={2}, pages={101--125}}\n'));
files.set('manuscript/main.tex', Buffer.from(files.get('manuscript/main.tex').toString('utf8').replace('\\end{document}', '\\bibliography{refs}\n\\end{document}')));
files.set('manuscript/sections/results.tex', Buffer.from(files.get('manuscript/sections/results.tex').toString('utf8').replace('\\begin{equation}', '\\begin{equation}\\label{eq:err}').replace('この結果は、', '式\\eqref{eq:err}と文献\\cite{hockney1988}より、この結果は、')));
const fake = new FakeGitHub(files);
fake.tags.set('v1', fake.head);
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
  if (p === '/branches') return reply([...fake.refs.keys()].map(name => ({ name })));
  if (p === '/tags') return reply([...fake.tags].map(([name, commit]) => ({ name, commit: { sha: commit } })));
  if (p === '/commits') {
    const result = [];
    for (let id = fake.refs.get(url.searchParams.get('sha')); id; id = fake.commits.get(id).parent) result.push({ sha: id, commit: { message: fake.commits.get(id).message, committer: { date: new Date().toISOString() } } });
    return reply(result);
  }
  let match;
  if ((match = /^\/git\/ref\/heads\/(.+)$/.exec(p))) return fake.refs.has(match[1]) ? reply({ object: { sha: fake.refs.get(match[1]) } }) : reply({ message: 'Not Found' }, 404);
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

/** Set to a version to publish a new service worker and a page that names it, as a deploy does. */
let deployed = '';
async function deploy(request, response, next) {
  const pathname = new URL(request.url, 'http://localhost').pathname;
  if (!deployed || !['/', '/index.html', '/sw.js'].includes(pathname)) return next();
  const worker = pathname === '/sw.js', file = await readFile(`dist-web/${worker ? 'sw.js' : 'index.html'}`, 'utf8');
  response.writeHead(200, { 'Content-Type': worker ? 'text/javascript' : 'text/html', 'Cache-Control': 'no-store' });
  response.end(worker ? file.replace(/transplate-[\d.]+-/, `transplate-${deployed}-`) : file.replace('<head>', `<head><meta name="deployed" content="${deployed}">`));
}
const server = await preview({ configFile: 'vite.web.config.ts', preview: { port: 4174, strictPort: true }, plugins: [{ name: 'fake-github', configurePreviewServer(server) { server.middlewares.use('/__github', (request, response) => void github(request, response)); server.middlewares.use((request, response, next) => void deploy(request, response, next)); } }] });
const browser = await webkit.launch();
const context = await browser.newContext({ ...devices['iPad Pro 11 landscape'] });
// iPadOS Safari lacks Map.prototype.getOrInsertComputed, which the modern PDF.js build needs; this WebKit has it.
await context.addInitScript(() => { for (const type of [Map, WeakMap]) { delete type.prototype.getOrInsertComputed; delete type.prototype.getOrInsert; } });
await context.addInitScript(() => localStorage.setItem('transplate.githubApi', '/__github'));
const page = await context.newPage();
const errors = [];
page.on('pageerror', error => errors.push(error.message));
try {
  await page.goto('http://127.0.0.1:4174/');
  // Open: token, repository list, download.
  await page.getByRole('button', { name: 'GitHub のリポジトリを開く' }).tap();
  // A token GitHub refuses is not kept on the device.
  await page.getByLabel('アクセストークン').fill('github_pat_wrong');
  await page.getByRole('button', { name: '保存して一覧を読み込む' }).tap();
  await page.getByRole('alert').filter({ hasText: 'トークンが無効' }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('transplate.githubToken')), null);
  await page.getByLabel('アクセストークン').fill('github_pat_test');
  await page.getByRole('button', { name: '保存して一覧を読み込む' }).tap();
  // The repository shown as chosen downloads without picking it again.
  assert.equal(await page.getByLabel('リポジトリ一覧', { exact: true }).inputValue(), 'owner/paper');
  await page.getByRole('button', { name: 'ダウンロードして開く' }).tap();
  await page.locator('[data-paragraph]').first().waitFor();
  // The iPad and browser version reads the manuscript as text: it offers no PDF view.
  assert.equal(await page.locator('.view-toggle').getByRole('button', { name: 'PDF' }).count(), 0);
  await page.getByRole('button', { name: '本文', exact: true }).tap();
  // Figures are drawn from the repository on the device.
  await page.locator('.embedded-figure').first().scrollIntoViewIfNeeded();
  await page.locator('.embedded-figure canvas').first().waitFor();
  assert.equal(await page.locator('.figure-error').count(), 0);
  // Touching or hovering an equation reference / citation opens a nearby preview without flipping the sentence.
  const eqRef = page.locator('.tex-ref[data-ref-kind="equation"]').first();
  await eqRef.scrollIntoViewIfNeeded();
  await eqRef.dispatchEvent('pointerover', { pointerType: 'pen', bubbles: true });
  await page.locator('.ref-popover-equation .katex').waitFor();
  await eqRef.tap();
  await page.locator('.ref-popover-equation').waitFor();
  await page.screenshot({ path: 'artifacts/web-ipad-eq-popover.png' });
  const citeRef = page.locator('.tex-ref[data-ref-kind="cite"]').first();
  await citeRef.tap();
  await page.locator('.ref-popover-cite').waitFor();
  assert.match(await page.locator('.ref-popover-apa').innerText(), /Hockney, R\. W\., & Eastwood, J\. W\. \(1988\)/);
  await page.screenshot({ path: 'artifacts/web-ipad-cite-popover.png' });
  await page.locator('.ref-popover .icon-button').tap();
  await page.waitForFunction(() => !document.querySelector('.ref-popover'));
  await page.locator('.document-scroll').evaluate(node => { node.scrollTop = 0; });

  // Review without a keyboard: select, flip, read, flag and comment from the toolbar.
  const toolbar = page.getByRole('toolbar', { name: '選択した文の操作' });
  const sentence = index => page.locator('[data-paragraph]').first().locator(`[data-sentence="${index}"]`);
  await sentence(0).tap();
  await sentence(0).and(page.locator('[data-selected="true"]')).waitFor();
  await toolbar.getByRole('button', { name: '反転' }).tap();
  await page.locator('.sentence-flipped').waitFor();
  assert.match(await sentence(0).innerText(), /We examine/);
  // A long press flips back, and the click Safari may send after it does not undo it.
  const box = await sentence(0).boundingBox(), at = { pointerType: 'touch', isPrimary: true, pointerId: 7, clientX: box.x + 8, clientY: box.y + box.height / 2 };
  await sentence(0).dispatchEvent('pointerdown', at);
  await page.waitForTimeout(600);
  await sentence(0).dispatchEvent('pointerup', at);
  await sentence(0).dispatchEvent('mouseup', { button: 0, clientX: at.clientX, clientY: at.clientY });
  await page.waitForFunction(() => !document.querySelector('.sentence-flipped'));
  // Safari would start selecting text on the same long press, or jump the selection onto the bottom toolbar.
  assert.equal(await sentence(0).evaluate(node => getComputedStyle(node).webkitUserSelect), 'none');
  assert.equal(await toolbar.getByRole('button', { name: '反転' }).evaluate(node => getComputedStyle(node).webkitUserSelect), 'none');
  // Pinch zoom is off: zoomed in, Safari holds every tap for its own double tap and the manuscript's double tap stops working.
  assert.deepEqual(await page.evaluate(() => ['.document-scroll', '.review-context', '[data-sentence]'].map(selector => getComputedStyle(document.querySelector(selector)).touchAction)), Array(3).fill('pan-x pan-y'));
  // WebKit lacks overflow-clip-margin, so paragraph groups must not clip the right edge of prose.
  assert.equal(await page.locator('.paragraph-group').first().evaluate(node => CSS.supports('overflow-clip-margin', '48px') || getComputedStyle(node).contentVisibility !== 'auto'), true);
  // Root viewport is locked on touch screens so scrolling never pulls the top header out of place.
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).overflow), 'hidden');
  assert.equal(await page.locator('.app').evaluate(node => getComputedStyle(node).position), 'fixed');
  assert.equal(await page.locator('.app-header').evaluate(node => Math.round(node.getBoundingClientRect().top)), 0);
  assert.equal(await page.locator('.app-header').evaluate(node => getComputedStyle(node).touchAction), 'none');
  assert.equal(await page.locator('.header-project .repo-name').isVisible(), true);
  assert.equal(await page.locator('.header-project .path-dot').isVisible(), false);
  assert.equal(await page.locator('.header-project .branch-name').isVisible(), false);
  assert.equal(await page.locator('.header-project .git-distance').isVisible(), false);
  // Apple Pencil taps on header buttons emit sub-pixel touchmove jitter and must still switch JA/EN without losing click.
  const enBtn = page.getByRole('button', { name: 'EN English' }), jaBtn = page.getByRole('button', { name: 'JA 日本語' });
  const touchMoveBlocked = await enBtn.evaluate(node => {
    const r = node.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    const makeEvent = (type, points) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      const list = points.map(([cx, cy]) => ({ identifier: 11, target: node, clientX: cx, clientY: cy }));
      Object.defineProperty(event, 'touches', { value: list });
      Object.defineProperty(event, 'changedTouches', { value: list });
      return event;
    };
    node.dispatchEvent(makeEvent('touchstart', [[x, y]]));
    const jitterEvent = makeEvent('touchmove', [[x + 1, y + 1]]);
    node.dispatchEvent(jitterEvent);
    const dragEvent = makeEvent('touchmove', [[x, y + 20]]);
    node.dispatchEvent(dragEvent);
    node.dispatchEvent(makeEvent('touchend', [[x, y + 20]]));
    return { jitter: jitterEvent.defaultPrevented, drag: dragEvent.defaultPrevented };
  });
  assert.deepEqual(touchMoveBlocked, { jitter: false, drag: true });
  const enBox = await enBtn.boundingBox(), penAt = { pointerType: 'pen', isPrimary: true, pointerId: 12, clientX: enBox.x + enBox.width / 2, clientY: enBox.y + enBox.height / 2 };
  await enBtn.dispatchEvent('pointerdown', penAt);
  await enBtn.dispatchEvent('pointerup', penAt);
  await enBtn.and(page.locator('[aria-pressed="true"]')).waitFor();
  const jaBox = await jaBtn.boundingBox(), jaPen = { pointerType: 'pen', isPrimary: true, pointerId: 13, clientX: jaBox.x + jaBox.width / 2, clientY: jaBox.y + jaBox.height / 2 };
  await jaBtn.dispatchEvent('pointerdown', jaPen);
  await jaBtn.dispatchEvent('pointerup', jaPen);
  await jaBtn.and(page.locator('[aria-pressed="true"]')).waitFor();
  // Find bar input stays >= 16px (preventing iPadOS auto-zoom), searches without stalling, and stays editable mid-search.
  await page.getByRole('button', { name: '原稿内を検索' }).tap();
  const findInput = page.getByLabel('検索する文字');
  await findInput.waitFor();
  assert.ok(await findInput.evaluate(node => parseFloat(getComputedStyle(node).fontSize) >= 16));
  await findInput.fill('境界');
  await page.locator('.find-count').filter({ hasText: /^1\/\d+$/ }).waitFor();
  await page.locator('.find-highlight-current').first().waitFor();
  assert.ok(await page.locator('.find-highlight').count() >= 2);
  await page.screenshot({ path: 'artifacts/web-ipad-find.png' });
  await findInput.fill('粒子');
  await page.locator('.find-count').filter({ hasText: /^1\/\d+$/ }).waitFor();
  await page.locator('.find-highlight-current').first().waitFor();
  await page.getByRole('button', { name: '検索を閉じる' }).tap();
  assert.equal(await page.locator('.find-highlight').count(), 0);
  await page.locator('.document-scroll').evaluate(node => { node.scrollTop = 0; });
  // Even if a stray selection lands on the toolbar, it is cleared and tapping the manuscript still works.
  await page.evaluate(() => {
    const label = document.querySelector('.touch-toolbar button span');
    const range = document.createRange(); range.selectNodeContents(label);
    const picked = window.getSelection(); picked.removeAllRanges(); picked.addRange(range);
  });
  await page.waitForFunction(() => !window.getSelection()?.toString());
  await sentence(1).tap();
  await sentence(1).and(page.locator('[data-selected="true"]')).waitFor();
  await sentence(0).tap();
  await sentence(0).and(page.locator('[data-selected="true"]')).waitFor();
  await page.screenshot({ path: 'artifacts/web-ipad.png' });
  // Portrait: the outline moves behind a button, leaving the manuscript and the review panel side by side.
  await page.setViewportSize({ width: 834, height: 1194 });
  await page.getByRole('button', { name: '目次', exact: true }).tap();
  await page.waitForFunction(() => document.querySelector('.sidebar').getBoundingClientRect().left >= 0);
  await page.screenshot({ path: 'artifacts/web-ipad-portrait.png' });
  await page.locator('.outline button').first().tap();
  await page.waitForFunction(() => !document.querySelector('.workspace.outline-open'));
  await page.setViewportSize(devices['iPad Pro 11 landscape'].viewport);
  // A double tap on a sentence reads it and moves on, as the toolbar's read button (used on the iPhone below) does.
  await sentence(0).tap();
  await sentence(0).and(page.locator('[data-selected="true"]')).waitFor();
  await page.waitForTimeout(500);
  await sentence(0).tap(); await sentence(0).tap();
  await sentence(1).and(page.locator('[data-selected="true"]')).waitFor();
  assert.equal(await sentence(0).evaluate(node => node.classList.contains('sentence-unread')), false);
  // Safari may drop the click after a toolbar tap: the button acts on pointerup alone, and a late click does not undo it.
  const flagBtn = toolbar.getByRole('button', { name: 'フラグ', exact: true }), flagBox = await flagBtn.boundingBox();
  const flagAt = { pointerType: 'touch', isPrimary: true, pointerId: 14, clientX: flagBox.x + flagBox.width / 2, clientY: flagBox.y + flagBox.height / 2 };
  await flagBtn.dispatchEvent('pointerdown', flagAt);
  await flagBtn.dispatchEvent('pointerup', flagAt);
  await sentence(1).and(page.locator('.sentence-flagged')).waitFor();
  await toolbar.getByRole('button', { name: 'フラグを外す' }).dispatchEvent('click');
  assert.equal(await sentence(1).evaluate(node => node.classList.contains('sentence-flagged')), true);
  // Colour marks can be hidden by kind or all at once, and come back as they were.
  const markerButton = page.getByRole('button', { name: 'マーカーの表示' });
  await markerButton.tap();
  const markerAll = page.getByRole('checkbox', { name: 'マーカーを表示' }), markerFlags = page.getByRole('checkbox', { name: 'フラグ', exact: true });
  await markerFlags.tap();
  assert.equal(await page.locator('.sentence-flagged').count(), 0);
  await page.screenshot({ path: 'artifacts/web-ipad-markers.png' });
  assert.ok(await page.locator('.sentence-unread').count() > 0);
  await markerAll.tap();
  assert.equal(await page.locator('.sentence-unread').count(), 0);
  await markerAll.tap();
  assert.ok(await page.locator('.sentence-unread').count() > 0);
  assert.equal(await page.locator('.sentence-flagged').count(), 0);
  await markerFlags.tap();
  await sentence(1).and(page.locator('.sentence-flagged')).waitFor();
  await markerButton.tap();
  await page.locator('.marker-menu').waitFor({ state: 'detached' });
  // The panel starts closed, leaving the manuscript the whole width; the comment button overlays it without shifting prose.
  const workspace = page.locator('.workspace');
  assert.ok(await workspace.evaluate(node => node.classList.contains('review-closed')));
  const paperBefore = await page.locator('.paper').boundingBox();
  const sentenceBefore = await sentence(1).boundingBox();
  await toolbar.getByRole('button', { name: 'コメント' }).tap();
  const composer = page.getByLabel('添削コメント', { exact: true });
  await page.waitForFunction(() => !document.querySelector('.workspace.review-closed'));
  const paperAfter = await page.locator('.paper').boundingBox();
  const sentenceAfter = await sentence(1).boundingBox();
  assert.equal(Math.round(paperAfter.x), Math.round(paperBefore.x));
  assert.equal(Math.round(paperAfter.width), Math.round(paperBefore.width));
  assert.equal(Math.round(sentenceAfter.y), Math.round(sentenceBefore.y));
  assert.ok(await composer.evaluate(node => parseFloat(getComputedStyle(node).fontSize) >= 16));
  await composer.fill('目的を先に述べてください。');
  await page.getByRole('button', { name: 'コメントを追加', exact: true }).tap();
  await sentence(1).and(page.locator('.sentence-commented')).waitFor();
  await page.waitForFunction(() => !!document.querySelector('.workspace.review-closed'));
  await page.getByRole('button', { name: '対訳とコメントの欄を開く' }).tap();
  await page.locator('.review-panel .review-tabs').waitFor();
  assert.ok(await workspace.evaluate(node => node.classList.contains('review-overlay')));
  const paperDocked = await page.locator('.paper').boundingBox();
  assert.equal(Math.round(paperDocked.x), Math.round(paperBefore.x));
  assert.equal(Math.round(paperDocked.width), Math.round(paperBefore.width));
  await page.getByRole('button', { name: '対訳とコメントの欄を閉じる' }).tap();
  await page.waitForFunction(() => !!document.querySelector('.workspace.review-closed'));
  // A pen double tap reads the sentence back and forth even when the resting palm touches the page between the taps.
  const penPoint = async (index, type, pointerType, pointerId, isPrimary = true) => {
    const r = await sentence(index).boundingBox();
    await sentence(index).dispatchEvent(type, { pointerType, isPrimary, pointerId, clientX: r.x + 8, clientY: r.y + r.height / 2 });
  };
  for (const unread of [true, false]) {
    await penPoint(0, 'pointerdown', 'pen', 21); await penPoint(0, 'pointerup', 'pen', 21);
    await penPoint(1, 'pointerdown', 'touch', 22); await penPoint(1, 'pointerup', 'touch', 22);
    await penPoint(0, 'pointerdown', 'pen', 21); await penPoint(0, 'pointerup', 'pen', 21);
    await page.waitForFunction(unread => document.querySelector('[data-paragraph] [data-sentence="0"]')?.classList.contains('sentence-unread') === unread, unread);
    await page.waitForTimeout(500);
  }
  const sync = page.locator('.header-actions').getByRole('button', { name: /^Sync/ });
  assert.match(await sync.innerText(), /1/);

  // Offline: the app and the manuscript open from the device, and comments can still be written.
  await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistration())?.active);
  // Keep the install precache slim so iPadOS installs quickly without failing on 200+ PDF assets.
  const coreCount = await page.evaluate(async () => {
    const key = (await caches.keys()).find(name => /^transplate-\d/.test(name));
    return key ? (await (await caches.open(key)).keys()).length : 0;
  });
  assert.ok(coreCount > 5 && coreCount < 60, `unexpected core precache size: ${coreCount}`);
  await page.getByRole('button', { name: '設定と更新' }).tap();
  await page.getByText('オフライン利用の準備完了').waitFor();
  await page.getByRole('button', { name: '設定を閉じる' }).tap();
  online = false;
  await context.setOffline(true);
  await page.reload();
  await sentence(1).and(page.locator('.sentence-commented')).waitFor();
  await sentence(2).tap();
  await toolbar.getByRole('button', { name: 'コメント' }).tap();
  await composer.fill('圏外で書いたコメント。');
  await page.getByRole('button', { name: 'コメントを追加', exact: true }).tap();
  await sentence(2).and(page.locator('.sentence-commented')).waitFor();
  assert.equal(await page.getByText('を読み終えました').count(), 0);
  await sync.tap();
  await page.getByRole('alert').filter({ hasText: 'GitHub に接続できません' }).waitFor();
  await page.getByRole('button', { name: 'エラーを閉じる' }).tap();

  // Back online, a coauthor has pushed meanwhile; Sync merges under the local comments and commits them.
  fake.push('manuscript/sections/introduction.tex', `${fake.read('manuscript/sections/introduction.tex')}\n% coauthor note\n`, 'coauthor: note');
  online = true;
  await context.setOffline(false);
  await page.waitForFunction(() => navigator.onLine);
  await sync.tap();
  await page.getByText('同期しました', { exact: true }).waitFor();
  // Right after Sync (when selection was cleared), double-tapping a sentence still toggles read/unread immediately.
  const firstUnreadBefore = await sentence(0).evaluate(node => node.classList.contains('sentence-unread'));
  await sentence(0).tap(); await sentence(0).tap();
  await page.waitForFunction(before => document.querySelector('[data-paragraph] [data-sentence="0"]')?.classList.contains('sentence-unread') !== before, firstUnreadBefore);
  await page.waitForTimeout(500);
  // Selecting on the first tap can keep a slow device busy until after the second touch: the double tap still counts.
  await page.evaluate(() => addEventListener('mouseup', () => { const end = performance.now() + 600; while (performance.now() < end); }, { capture: true, once: true }));
  await sentence(0).tap(); await sentence(0).tap();
  await page.waitForFunction(before => document.querySelector('[data-paragraph] [data-sentence="0"]')?.classList.contains('sentence-unread') === before, firstUnreadBefore);
  // Pinch-zoomed, Safari keeps the first tap's pointer until its click commits and may send the second tap as not primary.
  await page.waitForTimeout(500);
  for (const [pointerId, isPrimary] of [[31, true], [32, false]]) {
    await penPoint(0, 'pointerdown', 'touch', pointerId, isPrimary); await penPoint(0, 'pointerup', 'touch', pointerId, isPrimary);
  }
  await page.waitForFunction(before => document.querySelector('[data-paragraph] [data-sentence="0"]')?.classList.contains('sentence-unread') !== before, firstUnreadBefore);
  const abstract = fake.read('manuscript/sections/abstract.tex');
  assert.ok(abstract.includes('%> 目的を先に述べてください。') && abstract.includes('%> 圏外で書いたコメント。'), abstract);
  assert.ok(fake.read('manuscript/sections/introduction.tex').includes('% coauthor note'));
  assert.deepEqual(fake.log().slice(0, 2), ['review: 原稿に添削コメントを追加', 'coauthor: note']);
  assert.doesNotMatch(await sync.innerText(), /\d/);

  // A coauthor commented at the same place: Sync stops at the conflict, and the comment is put back onto theirs.
  const abstractPath = 'manuscript/sections/abstract.tex';
  fake.push(abstractPath, fake.read(abstractPath).replace(/^本研究では/m, '%> coauthor on web\n本研究では'), 'coauthor: comment');
  await sentence(0).tap();
  await toolbar.getByRole('button', { name: 'コメント' }).tap();
  await composer.fill('競合の確認。');
  await page.getByRole('button', { name: 'コメントを追加', exact: true }).tap();
  await sentence(0).and(page.locator('.sentence-commented')).waitFor();
  await sync.tap();
  await page.getByRole('button', { name: 'コメントを付け直して取り込む' }).tap();
  await page.getByText('同期しました', { exact: true }).waitFor();
  const resolved = fake.read(abstractPath);
  assert.ok(resolved.includes('%> coauthor on web') && resolved.includes('%> 競合の確認。'), resolved);
  assert.deepEqual(errors, []);
  await checkPhone();
  // The iPad gets the comment written on the iPhone with its next Sync.
  await sync.tap();
  await page.getByText('同期しました', { exact: true }).waitFor();
  await page.getByRole('button', { name: '対訳とコメントの欄を開く' }).tap();
  await page.locator('.review-tabs button').filter({ hasText: 'コメント' }).tap();
  await page.locator('.comment-body').filter({ hasText: 'スマホから。' }).waitFor();
  // A trial version pushed to another branch can be read, and the reader goes back to main afterwards.
  fake.push(abstractPath, fake.read(abstractPath).replace(/^本研究では/m, '試しの書き出し。本研究では'), 'trial: another opening', 'trial');
  const switchTo = async name => {
    await page.getByRole('button', { name: '論文プロジェクトを切り替え' }).tap();
    await page.locator('.branch-choice').filter({ hasText: name }).tap();
    await page.getByText(`${name} に切り替えました`, { exact: true }).waitFor();
    assert.equal(await page.locator('.header-project .branch-name').textContent(), name);
  };
  await switchTo('trial');
  await page.locator('[data-paragraph]').filter({ hasText: '試しの書き出し' }).first().waitFor();
  // Changes since a tag are marked in the text, which can still be selected as usual.
  await page.getByRole('button', { name: '変更を比べる版' }).tap();
  await page.getByRole('menuitemradio').filter({ hasText: 'v1' }).tap();
  await page.locator('.revision-state').filter({ hasText: 'v1' }).waitFor();
  assert.equal(await page.locator('.diff-add').filter({ hasText: '試しの書き出し' }).count(), 1);
  assert.equal(await page.locator('.paragraph.diff-modified').count(), 1);
  await page.screenshot({ path: 'artifacts/web-ipad-diff.png' });
  const opening = page.locator('[data-paragraph]').filter({ hasText: '試しの書き出し' }).first().locator('[data-sentence="0"]');
  await opening.tap();
  await opening.and(page.locator('[data-selected="true"]')).waitFor();
  await page.getByRole('button', { name: '変更を比べる版' }).tap();
  await page.getByRole('menuitem', { name: '差分を表示しない' }).tap();
  assert.equal(await page.locator('.diff-add').count(), 0);
  await switchTo('main');
  await page.waitForFunction(() => ![...document.querySelectorAll('[data-paragraph]')].some(node => node.textContent.includes('試しの書き出し')));
  // A new deploy is noticed when the home-screen app comes back to the front, and a reload takes it in.
  deployed = '9.9.9';
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.getByText('新しいバージョン（9.9.9）があります').waitFor({ timeout: 20000 });
  await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: '再読み込み', exact: true }).tap()]);
  await page.locator('[data-paragraph]').first().waitFor();
  assert.equal(await page.getByText('新しいバージョン（9.9.9）があります').count(), 0);
  // The new page, not the previous version's still kept in its own cache.
  assert.equal(await page.evaluate(() => document.querySelector('meta[name="deployed"]')?.content), '9.9.9');
  assert.deepEqual(errors, []);
  console.log('Web smoke passed: GitHub open, touch review, offline comments, Sync, branch switching and update notice on iPad and iPhone. Screenshots: artifacts/web-ipad.png, artifacts/web-ipad-portrait.png, artifacts/web-iphone.png, artifacts/web-iphone-full.png');
} catch (error) {
  console.error('Page:', (await page.locator('body').innerText().catch(() => '')).slice(-800), errors);
  await page.screenshot({ path: 'artifacts/web-failure.png' }).catch(() => {});
  throw error;
} finally {
  await browser.close();
  await new Promise(resolve => server.httpServer.close(resolve));
}

/** iPhone, portrait: one column, a bottom sheet with the essential actions, and Sync. */
async function checkPhone() {
  const phone = await browser.newContext({ ...devices['iPhone 15'] });
  await phone.addInitScript(() => localStorage.setItem('transplate.githubApi', '/__github'));
  const page = await phone.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto('http://127.0.0.1:4174/');
    await page.getByRole('button', { name: 'GitHub のリポジトリを開く' }).tap();
    await page.getByLabel('アクセストークン').fill('github_pat_test');
    await page.getByRole('button', { name: '保存して一覧を読み込む' }).tap();
    await page.getByLabel('リポジトリ一覧', { exact: true }).selectOption('owner/paper');
    await page.getByRole('button', { name: 'ダウンロードして開く' }).tap();
    const sentence = index => page.locator('[data-paragraph]').nth(1).locator(`[data-sentence="${index}"]`);
    await sentence(0).waitFor();
    // One column: no outline beside the text, and the review panel is a sheet showing only the essentials.
    const sheet = page.locator('.review-panel');
    assert.equal(await sheet.getAttribute('data-sheet'), 'peek');
    assert.ok((await page.locator('.paper').boundingBox()).width > 340);
    await sentence(0).tap();
    await sentence(0).and(page.locator('[data-selected="true"]')).waitFor();
    await sheet.locator('.translation-card').waitFor();
    const toolbar = page.getByRole('toolbar', { name: '選択した文の操作' });
    await toolbar.getByRole('button', { name: '反転' }).tap();
    await page.locator('.sentence-flipped').waitFor();
    await toolbar.getByRole('button', { name: '反転' }).tap();
    await toolbar.getByRole('button', { name: '既読にして次へ' }).tap();
    await sentence(1).and(page.locator('[data-selected="true"]')).waitFor();
    await toolbar.getByRole('button', { name: 'フラグ', exact: true }).tap();
    await sentence(1).and(page.locator('.sentence-flagged')).waitFor();
    await page.screenshot({ path: 'artifacts/web-iphone.png' });
    await toolbar.getByRole('button', { name: 'コメント' }).tap();
    assert.equal(await sheet.getAttribute('data-sheet'), 'compose');
    await page.getByLabel('添削コメント', { exact: true }).fill('スマホから。');
    await page.getByRole('button', { name: 'コメントを追加', exact: true }).tap();
    await sentence(1).and(page.locator('.sentence-commented')).waitFor();
    await page.waitForFunction(() => document.querySelector('.review-panel')?.getAttribute('data-sheet') === 'peek');
    // Saving moves on; come back to the commented sentence and open the whole sheet.
    await sentence(1).tap();
    await page.getByRole('button', { name: '対訳とコメントを広げる' }).tap();
    await page.getByLabel('選択した文のコメント').waitFor();
    await page.screenshot({ path: 'artifacts/web-iphone-full.png' });
    await page.getByRole('button', { name: '小さくする' }).tap();
    await page.locator('.header-actions').getByRole('button', { name: /^Sync/ }).tap();
    await page.getByText('同期しました', { exact: true }).waitFor();
    assert.ok([...fake.files().keys()].some(file => fake.read(file)?.includes('%> スマホから。')));
    // The remaining features are in the menu; settings fill the screen.
    await page.getByRole('button', { name: 'メニュー' }).tap();
    await page.getByRole('menuitem', { name: '設定と更新' }).tap();
    const settings = page.getByRole('dialog', { name: '設定と更新' });
    assert.ok((await settings.boundingBox()).width >= 390);
    // Without the long-press flip, text can be selected for a quoted comment; Safari sends no mouseup for it.
    await settings.getByRole('switch', { name: '長押しで文を反転する' }).tap();
    await settings.getByRole('button', { name: '設定を閉じる' }).tap();
    await sentence(0).evaluate(node => { const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT); let text; while ((text = walker.nextNode()) && text.length < 4); const range = document.createRange(); range.setStart(text, 0); range.setEnd(text, 4); getSelection().removeAllRanges(); getSelection().addRange(range); });
    await page.locator('.selection-comment-action').waitFor();
    assert.deepEqual(errors, []);
  } catch (error) {
    await page.screenshot({ path: 'artifacts/web-iphone-failure.png' }).catch(() => {});
    throw error;
  } finally { await phone.close(); }
}

