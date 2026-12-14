import { _electron as electron } from 'playwright';
import electronPath from 'electron';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

const packagedIndex = process.argv.indexOf('--packaged');
const packaged = packagedIndex === -1 ? undefined : path.resolve(process.argv[packagedIndex + 1]);
const full = !!packaged || process.argv.includes('--full');

const base = await mkdtemp(path.join(os.tmpdir(), 'transplate-desktop-'));
const root = path.join(base, 'sample-paper');
await cp('examples/demo-paper', root, { recursive: true });
if (full) await preparePreview();
await mkdir(path.join(root, 'build/en'), { recursive: true });
const pdf = await PDFDocument.create();
const page = pdf.addPage([595, 842]);
const font = await pdf.embedFont(StandardFonts.TimesRoman);
page.drawText('Boundary conditions in particle simulations', { x: 50, y: 770, size: 21, font, color: rgb(.15, .18, .13) });
page.drawText('Abstract', { x: 50, y: 712, size: 16, font });
const lines = [
  'We examine the effect of boundary conditions on the results of particle simulations.',
  'We compare enlarging the computational domain with incorporating the response',
  'outside the domain into the boundary conditions. The latter approach reproduces',
  'the reference solution in a smaller domain.',
];
lines.forEach((text, i) => page.drawText(text, { x: 50, y: 675 - i * 20, size: 12, font }));
page.drawText('Introduction', { x: 50, y: 535, size: 16, font });
page.drawText('Particle simulations use fine grids to resolve small structures.', { x: 50, y: 500, size: 12, font });
page.drawText('However, electric fields that affect particle motion also extend beyond the computational domain.', { x: 50, y: 480, size: 12, font });
const continuation = pdf.addPage([595, 842]);
continuation.drawText('Conditions imposed at the domain boundary can therefore affect the results.', { x: 50, y: 770, size: 12, font });
continuation.drawText('Enlarging the domain reduces boundary effects but increases the computational cost.', { x: 50, y: 675, size: 12, font });
continuation.drawText('We ask whether incorporating the external response into the boundary conditions', { x: 50, y: 655, size: 12, font });
continuation.drawText('can provide the required accuracy in a smaller domain.', { x: 50, y: 635, size: 12, font });
await writeFile(path.join(root, 'build/en/main.pdf'), await pdf.save());
const git = args => execFileSync('git', args, { cwd: root, windowsHide: true, encoding: 'utf8' });
if (full) {
  await mkdir('artifacts', { recursive: true });
  git(['init']);
  git(['config', 'user.name', 'Desktop test']);
  git(['config', 'user.email', 'desktop@example.invalid']);
  git(['add', '.']);
  git(['commit', '-m', 'initial']);
  // A local bare remote lets Commit & Push run end to end.
  execFileSync('git', ['init', '--bare', path.join(base, 'remote.git')], { windowsHide: true });
  git(['remote', 'add', 'origin', path.join(base, 'remote.git')]);
}
const env = { ...process.env, TRANSPLATE_PROJECT: root, TRANSPLATE_SMOKE: '1' };
delete env.ELECTRON_RUN_AS_NODE;
delete env.TRANSPLATE_DEV_URL;
const app = await electron.launch({ executablePath: packaged ?? electronPath, args: [...(packaged ? [] : ['.']), `--user-data-dir=${path.join(base, 'user-data')}`, '--disable-features=CalculateNativeWinOcclusion'], env, timeout: 30000 });
const errors = [];
let window;
async function screenshot(file) {
  // capturePage requests a frame itself; hidden Electron windows can suspend rAF.
  await window.evaluate(async () => { await document.fonts.ready; });
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG().toString('base64'));
  await writeFile(file, Buffer.from(png, 'base64'));
}
async function setCommentFocus(enabled) {
  await window.getByRole('button', { name: '設定と更新', exact: true }).click();
  const settings = window.getByRole('dialog', { name: '設定と更新' });
  const toggle = settings.getByRole('switch', { name: '文の選択後にコメント欄へフォーカス', exact: true });
  if (await toggle.isChecked() !== enabled) await toggle.click();
  await window.waitForFunction(expected => localStorage.getItem('transplate.focusCommentOnSelect') === String(expected), enabled);
  await settings.getByRole('button', { name: '設定を閉じる' }).click();
}
async function setMouseMode(mode) {
  await window.getByRole('button', { name: '設定と更新', exact: true }).click();
  const settings = window.getByRole('dialog', { name: '設定と更新' });
  await settings.getByLabel('マウス操作', { exact: true }).selectOption(mode);
  await window.waitForFunction(mode => JSON.parse(localStorage.getItem('transplate.interaction')).mouse === mode, mode);
  await settings.getByRole('button', { name: '設定を閉じる' }).click();
}
try {
  window = await app.firstWindow();
  await window.setViewportSize({ width: 1480, height: 900 });
  window.setDefaultTimeout(15000);
  window.on('pageerror', error => errors.push(error.message));
  window.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await window.getByRole('heading', { name: 'Boundary conditions in particle simulations', exact: true }).first().waitFor();
  const header = window.locator('.app-header');
  await header.getByRole('group', { name: '原稿の表示形式' }).getByRole('button', { name: '本文', exact: true }).click();
  const zoom = header.getByRole('group', { name: '表示倍率' });
  await zoom.getByRole('button', { name: '拡大', exact: true }).click();
  await window.waitForFunction(() => Math.round(parseFloat(document.querySelector('.paper')?.style.getPropertyValue('--reader-scale')) * 100) === 115);
  await zoom.getByRole('button', { name: '縮小', exact: true }).click();
  const sentence = index => window.locator('[data-paragraph]').first().locator(`[data-sentence="${index}"]`);
  const reader = window.getByRole('region', { name: '原稿の選択操作', exact: true });
  if (full) await checkTextInteractions(sentence, reader);
  else await sentence(0).click({ button: 'right' });
  await window.locator('.sentence-flipped').waitFor();
  assert.match(await sentence(0).innerText(), /We examine/);
  const sourceQuote = await window.locator('.source-quote p').innerText();
  assert.match(sourceQuote, /^本研究では/);
  assert.ok(!sourceQuote.includes('We examine'));
  const composer = window.getByLabel('添削コメント', { exact: true });
  await composer.fill('境界条件を比較する目的を、冒頭で具体的に述べてください。');
  await composer.press('Control+Enter');
  await window.waitForFunction(() => document.querySelector('textarea[aria-label="添削コメント"]')?.value === '');
  await window.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '原稿の選択操作');
  await window.getByRole('status').waitFor();
  await sentence(0).and(window.locator('.sentence-commented')).waitFor();
  assert.equal(await sentence(1).and(window.locator('.sentence-commented')).count(), 0);
  // Saving moves on to the next sentence.
  await window.mouse.move(8, 8);
  await sentence(1).and(window.locator('[data-selected="true"]')).waitFor();
  assert.equal(await sentence(1).evaluate(node => getComputedStyle(node).outlineStyle), 'solid');
  await window.keyboard.press('ArrowUp');
  await sentence(0).and(window.locator('[data-selected="true"]')).waitFor();
  // The selected sentence lists its comments, which can be edited in place.
  const attached = window.getByLabel('選択した文のコメント', { exact: true });
  await attached.getByText('境界条件を比較する目的を、冒頭で具体的に述べてください。', { exact: true }).waitFor();
  await attached.locator('.comment-card').filter({ hasText: '冒頭で具体的に' }).getByRole('button', { name: 'このコメントを編集', exact: true }).click();
  const editor = attached.getByLabel('コメントを編集', { exact: true });
  await editor.fill('境界条件を比較する目的を、冒頭で述べてください。');
  await editor.press('Control+Enter');
  await editor.waitFor({ state: 'detached' });
  await attached.locator('.comment-body').filter({ hasText: '境界条件を比較する目的を、冒頭で述べてください。' }).waitFor();
  const edited = await readFile(path.join(root, 'manuscript/sections/abstract.tex'), 'utf8');
  assert.ok(edited.includes('%> 境界条件を比較する目的を、冒頭で述べてください。'), edited.slice(0, 600));
  await sentence(0).click();
  await checkFloatingComment(sentence, reader);
  const japanese = await readFile(path.join(root, 'manuscript/sections/abstract.tex'), 'utf8');
  assert.ok(japanese.includes('%> 境界条件を比較する目的を'));
  assert.ok(japanese.includes('%> 別ウィンドウから記入したコメント。'));
  if (full) await screenshot('artifacts/review-ja.png');
  // Switch to the actual selectable PDF and select English while viewing the Japanese counterpart.
  await window.getByRole('button', { name: 'EN English', exact: true }).click();
  await window.getByRole('button', { name: 'PDF', exact: true }).click();
  const text = window.locator('.textLayer span').filter({ hasText: 'We examine the effect' }).first();
  if (full) await checkPdfInteractions(text, reader);
  else await text.click({ button: 'right' });
  await window.locator('.pdf-sentence-flip').waitFor();
  assert.match(await window.locator('.pdf-flip-text').innerText(), /^本研究では/);
  await window.getByLabel('添削コメント', { exact: true }).fill('State which boundary conditions are compared.');
  if (full) await screenshot('artifacts/review-en-pdf.png');
  await window.getByRole('button', { name: 'コメントを追加', exact: true }).click();
  await window.waitForFunction(() => document.querySelector('textarea[aria-label="添削コメント"]')?.value === '');
  await window.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '原稿の選択操作');
  await window.locator('.pdf-comment-mark').first().waitFor();
  await window.waitForFunction(() => !document.querySelector('.busy-bar'));
  const english = await readFile(path.join(root, 'manuscript/en/sections/abstract.tex'), 'utf8');
  assert.ok(english.includes('%> State which boundary conditions are compared.'));
  assert.equal(await readFile(path.join(root, 'manuscript/sections/abstract.tex'), 'utf8'), japanese);
  if (full) {
    await checkGitReview();
    await checkSync();
    await checkPreview(reader);
    await checkDraftsAndSettings(reader);
  }
  await checkReaderFonts(sentence);
  await checkFind();
  await checkGitHubPicker();
  assert.deepEqual(errors, []);
  console.log(full ? 'Full desktop checks passed.' : 'Desktop smoke passed: text and PDF review, floating comments, and comment saves.');
  if (full) console.log('Screenshots: artifacts/review-ja.png, artifacts/review-en-pdf.png, artifacts/preview-figures.png, artifacts/update-settings.png');
  console.log(`Temporary project: ${root}`);
} catch (error) {
  if (window) console.error('Desktop state:', await window.evaluate(() => ({ viewport: [innerWidth, innerHeight] })), await window.locator('.error-banner').allTextContents(), await window.locator('.source-quote p').allTextContents(), 'PDF flips:', await window.locator('.pdf-sentence-flip').count(), errors);
  throw error;
} finally { await app.close(); }

async function checkFind() {
  // Ctrl+F finds across sentence markup, steps through matches and marks them beside the scrollbar.
  await window.locator('.paper').waitFor();
  await window.keyboard.press('Control+f');
  const find = window.getByRole('search', { name: '原稿内を検索' });
  await find.getByLabel('検索する文字').fill('boundary');
  const count = find.locator('.find-count');
  // Like a browser, the first match is the first one on screen.
  await window.waitForFunction(() => /^[1-9]\d*\/(?:[2-9]|[1-9]\d+)$/.test(document.querySelector('.find-count')?.textContent ?? ''));
  const [first, total] = (await count.innerText()).split('/').map(Number);
  await find.getByLabel('検索する文字').press('Enter');
  assert.equal(await count.innerText(), `${first % total + 1}/${total}`);
  assert.ok(await window.evaluate(() => CSS.highlights.get('find-match')?.size > 1 && CSS.highlights.get('find-current')?.size === 1));
  assert.ok(await window.locator('.find-track span').count() > 0);
  await find.getByLabel('検索する文字').press('Escape');
  await find.waitFor({ state: 'detached' });
  assert.equal(await window.evaluate(() => CSS.highlights.has('find-match')), false);
}

async function checkReaderFonts(sentence) {
  await window.getByRole('button', { name: 'JA 日本語', exact: true }).click();
  await window.getByRole('button', { name: '本文', exact: true }).click();
  await sentence(0).click({ button: 'right' });
  const flipped = sentence(0).locator('.sentence-translated-content');
  await flipped.waitFor();
  const paper = window.locator('.paper.manuscript-prose');
  const fontFamily = locator => locator.evaluate(node => getComputedStyle(node).fontFamily);
  const original = await fontFamily(paper);
  const settings = window.getByRole('dialog', { name: '設定と更新' });
  const settingsButton = window.getByRole('button', { name: '設定と更新', exact: true });
  await settingsButton.click();
  const japanese = settings.getByLabel('日本語の本文フォント', { exact: true });
  const english = settings.getByLabel('英語の本文フォント', { exact: true });
  await english.selectOption('cambria');
  assert.equal(await fontFamily(paper), original);
  assert.match(await fontFamily(flipped), /^Cambria[, ]/);
  assert.match(await fontFamily(window.locator('.translation-card')), /^Cambria[, ]/);
  const hasNoto = await japanese.locator('option[value="noto-serif"]').isEnabled();
  if (hasNoto) {
    await japanese.selectOption('noto-serif');
    assert.match(await fontFamily(paper), /^"?Noto Serif JP/);
    assert.equal(await paper.evaluate(node => getComputedStyle(node).fontWeight), '500');
    assert.match(await fontFamily(flipped), /^Cambria[, ]/);
  }
  await settings.getByRole('button', { name: '設定を閉じる' }).click();
  // Switching languages keeps the counterpart of the paragraph being read at the same height.
  const area = window.locator('.document-scroll');
  // Paragraphs pair by file and position within it; ids end in `sections/<file>:<ordinal>` in both languages.
  const counterpart = 'sections/introduction.tex:1';
  await area.evaluate((node, suffix) => {
    node.style.flex = 'none'; node.style.height = '240px';
    const paragraph = node.querySelector(`[data-paragraph$="${suffix}"]`);
    node.scrollTop += paragraph.getBoundingClientRect().top - node.getBoundingClientRect().top - 20;
  }, counterpart);
  await window.getByRole('button', { name: 'EN English', exact: true }).click();
  const offset = await area.evaluate((node, suffix) => {
    const top = node.querySelector(`[data-paragraph^="en:"][data-paragraph$="${suffix}"]`).getBoundingClientRect().top - node.getBoundingClientRect().top;
    node.style.flex = node.style.height = '';
    return top;
  }, counterpart);
  assert.ok(Math.abs(offset - 20) < 2, `English counterpart offset: ${offset}`);
  assert.match(await fontFamily(paper), /^Cambria[, ]/);
  await window.reload();
  // Wait for the project to replace the start screen, whose settings button would otherwise take the click.
  await paper.waitFor();
  await settingsButton.click();
  assert.equal(await english.inputValue(), 'cambria');
  assert.equal(await japanese.inputValue(), hasNoto ? 'noto-serif' : 'default');
  await settings.getByRole('button', { name: '設定を閉じる' }).click();
}

async function checkGitHubPicker() {
  const source = path.join(base, 'git-source');
  const saveIn = path.join(base, 'clones');
  const repo = 'review-team/paper-picker';
  const remote = `https://github.com/${repo}.git`;
  await cp('examples/demo-paper', source, { recursive: true });
  await mkdir(saveIn);
  const sourceGit = args => execFileSync('git', args, { cwd: source, windowsHide: true, encoding: 'utf8' });
  sourceGit(['init']);
  sourceGit(['add', '.']);
  sourceGit(['-c', 'user.name=Clone test', '-c', 'user.email=clone@example.invalid', 'commit', '-m', 'Sample paper']);
  await app.evaluate(({ ipcMain, dialog }, fixture) => {
    ipcMain.removeHandler('project:github-repositories');
    let requested = false;
    ipcMain.handle('project:github-repositories', () => {
      if (requested) return { status: 'signed-out' };
      requested = true;
      return { status: 'ready', account: 'reviewer', repositories: [
        { name: fixture.repo, visibility: 'private' }, { name: 'reviewer/another', visibility: 'public' },
      ] };
    });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [fixture.saveIn] });
    // The clone uses a real Git process and an exact local URL rewrite in this test app only.
    process.env.GIT_CONFIG_COUNT = '1';
    process.env.GIT_CONFIG_KEY_0 = `url.${fixture.sourceURL}.insteadOf`;
    process.env.GIT_CONFIG_VALUE_0 = fixture.remote;
  }, { repo, remote, saveIn, sourceURL: pathToFileURL(source).href });

  const open = window.getByRole('button', { name: 'GitHub からクローン', exact: true });
  const picker = window.getByRole('dialog', { name: 'GitHub からクローン' });
  const submit = picker.getByRole('button', { name: 'クローンして開く' });
  await open.click();
  await picker.getByText('@reviewer のリポジトリ', { exact: true }).waitFor();
  await picker.getByRole('searchbox', { name: 'リポジトリを検索' }).fill('picker');
  const list = picker.getByRole('listbox', { name: 'リポジトリ一覧' });
  assert.deepEqual(await list.getByRole('option').allTextContents(), [`${repo} · 非公開`]);
  await list.selectOption(repo);
  await submit.click();
  await picker.waitFor({ state: 'hidden' });
  const cloned = path.join(saveIn, 'paper-picker');
  const cloneGit = args => execFileSync('git', args, { cwd: cloned, windowsHide: true, encoding: 'utf8' });
  assert.equal(cloneGit(['config', '--get', 'remote.origin.url']).trim(), remote);
  assert.match(cloneGit(['config', '--local', '--get-all', 'credential.https://github.com.helper']), /!gh auth git-credential/);
  assert.ok((await readFile(path.join(cloned, 'paper.toml'), 'utf8')).includes('[paper]'));

  await open.click();
  await picker.getByRole('status').filter({ hasText: 'gh auth login' }).waitFor();
  await picker.getByLabel('リポジトリ URL', { exact: true }).fill(remote);
  assert.equal(await submit.isEnabled(), true);
  await picker.getByRole('button', { name: '閉じる', exact: true }).click();
  await checkReadingMode(source, cloned, sourceGit);
}

async function checkReadingMode(source, cloned, sourceGit) {
  await window.emulateMedia({ reducedMotion: 'no-preference' });
  await window.getByRole('button', { name: '設定と更新', exact: true }).click();
  const settings = window.getByRole('dialog', { name: '設定と更新' });
  const toggle = settings.getByRole('switch', { name: '読了モード（実験的）' });
  assert.equal(await toggle.isChecked(), false);
  await settings.getByLabel('原稿で選択・反転・フラグのキーを使う', { exact: true }).check();
  await toggle.check();
  await settings.getByRole('button', { name: '設定を閉じる' }).click();
  const reader = window.getByRole('region', { name: '原稿の選択操作' });
  const japanese = window.getByRole('button', { name: 'JA 日本語', exact: true });
  const english = window.getByRole('button', { name: 'EN English', exact: true });
  const paragraph = window.locator('[data-paragraph]').first();
  const sentence = index => paragraph.locator(`[data-sentence="${index}"]`);
  const unread = () => paragraph.locator('.sentence-unread').evaluateAll(nodes => nodes.map(node => Number(node.dataset.sentence)));
  const pulled = () => paragraph.locator('.sentence-pulled').evaluateAll(nodes => nodes.map(node => Number(node.dataset.sentence)));
  async function markCurrent(index) {
    await reader.press('Space');
    await paragraph.locator(`[data-sentence="${index}"].sentence-unread`).waitFor({ state: 'detached' });
  }
  async function mark(index, flip = false) {
    await sentence(index).click({ button: flip ? 'right' : 'left' });
    await markCurrent(index);
  }
  assert.deepEqual(await unread(), [0, 1, 2]);
  await mark(0, true);
  assert.deepEqual(await unread(), [1, 2]);
  await paragraph.locator('[data-sentence="1"][data-selected="true"]').waitFor();
  assert.equal(await paragraph.evaluate(node => node.getAnimations().some(animation => animation.id === 'paragraph-reading-complete')), false);
  await english.click();
  assert.deepEqual(await unread(), [0, 1, 2]);
  await mark(0);
  await japanese.click();
  assert.deepEqual(await unread(), [1, 2]);
  await mark(1);
  await paragraph.locator('[data-sentence="2"][data-selected="true"]').waitFor();
  const gauge = window.locator('.outline button').filter({ hasText: '要旨' }).locator('.reading-gauge');
  await Promise.all([
    gauge.and(window.locator('[data-celebrating="true"]')).waitFor({ state: 'attached' }),
    window.waitForFunction(() => document.querySelector('[data-paragraph]')?.getAnimations().some(animation => animation.id === 'paragraph-reading-complete'), undefined, { polling: 25 }),
    markCurrent(2),
  ]);
  await window.locator('[data-paragraph]').nth(1).locator('[data-sentence="0"][data-selected="true"]').waitFor();
  assert.equal(await gauge.locator('progress').evaluate(node => node.value), 3);
  await app.evaluate(async ({ app }, root) => { process.env.TRANSPLATE_PROJECT = root; return app.getPath('userData'); }, cloned);
  await window.reload();
  await gauge.locator('progress[value="3"][max="3"]').waitFor({ state: 'attached' });
  assert.equal(await gauge.getAttribute('data-celebrating'), 'false');
  assert.equal(await paragraph.evaluate(node => node.getAnimations().some(animation => animation.id === 'paragraph-reading-complete')), false);
  await sentence(1).click();
  await reader.press('Shift+Space');
  await paragraph.locator('[data-sentence="1"][data-selected="true"].sentence-unread').waitFor();
  assert.deepEqual(await unread(), [1]);
  await markCurrent(1);
  await gauge.locator('progress[value="3"][max="3"]').waitFor({ state: 'attached' });

  const file = path.join(source, 'manuscript/sections/abstract.tex');
  const before = await readFile(file, 'utf8');
  await writeFile(file, before.replace('本研究では、', '比較対象を先に定義する。\n本研究では、')
    .replace('計算領域を広げる方法と、', '計算領域を段階的に広げる方法と、'));
  const englishFile = path.join(source, 'manuscript/en/sections/abstract.tex');
  const englishBefore = await readFile(englishFile, 'utf8');
  await writeFile(englishFile, englishBefore.replace('compare enlarging', 'compare gradually enlarging'));
  sourceGit(['add', 'manuscript/sections/abstract.tex', 'manuscript/en/sections/abstract.tex']);
  sourceGit(['-c', 'user.name=Clone test', '-c', 'user.email=clone@example.invalid', 'commit', '-m', 'Revise one sentence and insert another']);
  await window.getByRole('button', { name: 'Pull', exact: true }).click();
  await paragraph.getByText('比較対象を先に定義する。', { exact: true }).waitFor();
  assert.deepEqual(await unread(), [0, 2]);
  await gauge.locator('progress[value="2"][max="4"]').waitFor({ state: 'attached' });
  assert.deepEqual(await pulled(), [0, 2]);
  await mark(0);
  assert.deepEqual(await pulled(), [2]);
  await sentence(2).click();
  await Promise.all([
    gauge.and(window.locator('[data-celebrating="true"]')).waitFor(),
    reader.press('f'),
  ]);
  await sentence(2).and(window.locator('.sentence-unread')).waitFor({ state: 'detached' });
  assert.deepEqual(await pulled(), []);
  assert.match(await sentence(2).getAttribute('class'), /sentence-flagged/);
  assert.equal(await gauge.locator('[data-kind="read"]').evaluate(node => node.style.flexGrow), '3');
  assert.equal(await gauge.locator('[data-kind="flagged"]').evaluate(node => node.style.flexGrow), '1');
  await english.click();
  assert.deepEqual(await pulled(), [1]);
  await japanese.click();
  assert.deepEqual(await pulled(), []);
  const outsideSection = window.locator('[data-paragraph]').nth(1).locator('[data-sentence="0"]');
  await outsideSection.click();
  await reader.press('Space');
  await outsideSection.evaluate(node => {
    if (node.classList.contains('sentence-unread')) throw new Error('The other section must have one read sentence');
  });
  await gauge.click({ button: 'right' });
  await window.getByRole('menu', { name: '章・節の読了操作' }).getByRole('menuitem', { name: 'この章・節を未読に戻す' }).click();
  await gauge.locator('progress[value="0"][max="4"]').waitFor({ state: 'attached' });
  assert.deepEqual(await unread(), [0, 1, 2, 3]);
  assert.deepEqual(await pulled(), [0, 2]);
  assert.ok(!(await outsideSection.getAttribute('class')).includes('sentence-unread'));
  await sentence(2).click();
  await reader.press('f');
  await sentence(2).and(window.locator('.sentence-flagged')).waitFor({ state: 'detached' });
  assert.deepEqual(await unread(), [0, 1, 2, 3]);
  assert.deepEqual(await pulled(), [0, 2]);
  await english.click();
  assert.deepEqual(await unread(), [1, 2]);
  await sentence(1).click();
  const comment = window.getByLabel('添削コメント', { exact: true });
  await comment.fill('Review the revised comparison.');
  await comment.press('Control+Enter');
  await sentence(1).and(window.locator('.sentence-commented')).waitFor();
  const englishGauge = window.locator('.outline button').filter({ hasText: 'Abstract' }).locator('.reading-gauge');
  await englishGauge.locator('[data-kind="commented"]').waitFor();
  assert.deepEqual(await unread(), [2]);
  assert.deepEqual(await pulled(), []);
  await paragraph.locator('[data-sentence="2"][data-selected="true"]').waitFor();
  await sentence(1).click();
  await reader.press('f');
  await englishGauge.locator('[data-kind="both"]').waitFor();
  assert.equal(await englishGauge.locator('progress').evaluate(node => node.value), 2);
  await japanese.click();
  assert.deepEqual(await pulled(), [0, 2]);

  // The flag sweep turns a local flag into a preset comment that is saved to TeX.
  await sentence(1).click();
  await reader.press('f');
  await sentence(1).and(window.locator('.sentence-flagged')).waitFor();
  await sentence(0).click();
  await window.getByRole('button', { name: 'フラグ残り 1 文' }).waitFor();
  await reader.press('n');
  await paragraph.locator('[data-sentence="1"][data-selected="true"]').waitFor();
  await reader.press('1');
  await sentence(1).and(window.locator('.sentence-commented')).waitFor();
  await sentence(1).and(window.locator('.sentence-flagged')).waitFor({ state: 'detached' });
  await window.getByRole('status').filter({ hasText: 'フラグをすべて消化しました' }).waitFor();
  assert.equal(await window.locator('.footer-flags').count(), 0);
  assert.match(await readFile(path.join(cloned, 'manuscript/sections/abstract.tex'), 'utf8'), /^%> 冗長です。簡潔にしてください。$/m);
}

async function checkFloatingComment(sentence, reader) {
  const mainInput = window.getByLabel('添削コメント', { exact: true });
  const draft = '別ウィンドウから記入したコメント。';
  const detach = window.getByRole('button', { name: '添削コメントを別ウィンドウで開く' });
  assert.equal(app.windows().length, 1, 'The comment editor starts docked');
  await mainInput.fill(draft);
  async function openEditor() {
    const [popup] = await Promise.all([app.waitForEvent('window', { timeout: 10000 }), detach.click()]);
    popup.setDefaultTimeout(15000);
    popup.on('pageerror', error => errors.push(error.message));
    const input = popup.getByLabel('添削コメント', { exact: true });
    assert.equal(await input.inputValue(), draft);
    await popup.waitForFunction(() => getComputedStyle(document.querySelector('.floating-comment')).display === 'flex');
    assert.equal(await mainInput.count(), 0, 'Only the detached editor should be editable');
    return { popup, input };
  }
  const { popup, input } = await openEditor();
  const nativePinned = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.getParentWindow())?.isAlwaysOnTop());
  assert.equal(await nativePinned(), true);
  const pin = popup.getByRole('button', { name: '最前面', exact: true });
  await pin.click();
  await popup.getByRole('button', { name: '最前面', exact: true, pressed: false }).waitFor();
  assert.equal(await nativePinned(), false);
  const bounds = await app.evaluate(({ BrowserWindow, screen }) => {
    const child = BrowserWindow.getAllWindows().find(win => win.getParentWindow());
    const work = screen.getDisplayMatching(child.getBounds()).workArea;
    child.setBounds({ x: work.x + 20, y: work.y + 20, width: 344, height: 310 });
    return child.getBounds();
  });
  await sentence(1).click();
  await popup.waitForFunction(() => document.querySelector('.floating-comment-quote')?.textContent.startsWith('計算領域を広げる'));
  assert.equal(await input.inputValue(), '');
  await reader.press('ArrowRight');
  await popup.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '添削コメント');
  await input.press('ArrowLeft');
  await window.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '原稿の選択操作');
  await sentence(0).click();
  assert.equal(await input.inputValue(), draft);
  await reader.press('ArrowRight');
  await input.press('Control+Shift+f');
  await window.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '原稿の選択操作');
  assert.equal(await input.inputValue(), draft);
  await popup.getByRole('button', { name: '右側に戻す', exact: true }).click();
  assert.equal(await mainInput.inputValue(), draft);
  assert.deepEqual(JSON.parse(await readFile(path.join(base, 'user-data', 'comment-window.json'), 'utf8')), bounds);
  const reopened = await openEditor();
  const restored = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.getParentWindow())?.getBounds());
  for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(restored[key] - bounds[key]) <= 4, `${key}: ${restored[key]} / ${bounds[key]}`);
  await reopened.input.press('Control+Enter');
  await reopened.popup.getByRole('status').filter({ hasText: '日本語の TeX にコメントを保存しました' }).waitFor();
  await window.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '原稿の選択操作');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.getParentWindow())?.close());
  assert.equal(await mainInput.inputValue(), '');
}

async function preparePreview() {
  await mkdir(path.join(root, 'figures'), { recursive: true });
  await writeFile(path.join(root, 'manuscript/preview-numbers.tex'), '\\newcommand{\\previewCurrent}{4.5}\n');
  const previewSource = String.raw`\section{Preview checks}\label{sec:preview}

Prefix. The deliberately long original sentence occupies several lines of the paragraph so that a shorter translation should preserve the entire original footprint and every following character should keep its original position. The following sentence stays exactly here.

The current is \previewCurrent{}~\textmu A/m$^2$, solar; $x+
y$ and \ensuremath{\alpha^2} are rendered.

\begin{figure}[ht]
\includegraphics[width=0.6\linewidth]{preview}
\caption{A sample boundary response $x^2$. A second PDF caption sentence.}
\end{figure}

\begin{figure}[ht]
\includegraphics[width=0.4\linewidth]{preview-image.svg}
\caption{A raster preview caption. A second raster caption.}
\end{figure}

\begin{equation}
z = x+y\label{eq:preview}
\end{equation}

Reference to Equation \eqref{eq:preview}, with number \ref{eq:preview}.

\begin{align}
a &= b\label{eq:align-first}\\
c &= d\notag\\
e &= f\label{eq:align-last}
\end{align}

\begin{enumerate}
\item \textsf{基準の値} $x^2$

\begin{itemize}
\item 内側の項目。
\end{itemize}
\item 最後の項目。
\end{enumerate}

\begin{description}
\item[\textsf{用語}] 説明文。
\end{description}

\subsection{Nested preview}
Nested section text.

\section*{Unnumbered preview}
Unnumbered section text.

\appendix
\section{Appendix preview}
Appendix section text.
`;
  const previewTarget = previewSource.replace('The deliberately long original sentence occupies several lines of the paragraph so that a shorter translation should preserve the entire original footprint and every following character should keep its original position.', 'Short.').replace('A sample boundary response $x^2$.', 'Translated boundary caption $y^2$.').replace('A raster preview caption.', 'Translated raster caption.').replace('A second PDF caption sentence.', 'Second translated PDF caption.').replace('A second raster caption.', 'Second translated raster caption.')
    .replace('基準の値', 'Baseline value').replace('内側の項目。', 'Nested item.').replace('最後の項目。', 'Final item.');
  await writeFile(path.join(root, 'manuscript/sections/preview-checks.tex'), previewSource);
  await writeFile(path.join(root, 'manuscript/en/sections/preview-checks.tex'), previewTarget);
  for (const language of ['ja','en']) {
    const main = path.join(root, language === 'ja' ? 'manuscript/main.tex' : 'manuscript/en/main.tex');
    const relative = language === 'ja' ? '' : '../';
    const content = (await readFile(main,'utf8')).replace('\\begin{document}', `\\input{${relative}preview-numbers}\n\\graphicspath{{${relative}../figures/}}\n\\begin{document}`).replace('\\end{document}', '\\input{sections/preview-checks}\n\\end{document}');
    await writeFile(main,content);
  }
  await writeFile(path.join(root, 'figures/preview-image.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="90"><rect width="240" height="90" fill="#E3F1EF"/><rect x="20" y="20" width="80" height="50" rx="5" fill="#2AA298"/><path d="M110 45h35m-10-10 10 10-10 10" stroke="#403F53" fill="none" stroke-width="3"/><rect x="155" y="20" width="65" height="50" rx="5" fill="#994CC3"/></svg>');
  const figure = await PDFDocument.create(); const figurePage = figure.addPage([400,180]);
  figurePage.drawRectangle({x:20,y:30,width:120,height:120,color:rgb(.16,.63,.6)});
  figurePage.drawLine({start:{x:160,y:90},end:{x:230,y:90},thickness:3,color:rgb(.25,.25,.32)});
  figurePage.drawRectangle({x:250,y:30,width:120,height:120,color:rgb(.6,.3,.76)});
  await writeFile(path.join(root,'figures/preview.pdf'),await figure.save());
}

async function checkTextInteractions(sentence, reader) {
  const headingTexts = await window.locator('.paper h2').allTextContents();
  assert.ok(headingTexts.includes('1 はじめに'));
  assert.ok(headingTexts.includes('3.1 Nested preview'));
  assert.ok(headingTexts.includes('Unnumbered preview'));
  assert.ok(headingTexts.includes('付録A Appendix preview'));
  assert.match(await window.locator('.outline').innerText(), /3\.1\s*Nested preview/);
  await sentence(0).click();
  await window.waitForFunction(() => document.querySelector('[data-sentence="0"]')?.getAttribute('data-selected') === 'true');
  assert.equal(await sentence(0).evaluate(element => getComputedStyle(element).outlineStyle), 'solid');
  assert.equal(await window.locator('.sentence-flipped').count(), 0);
  const initialScroll = await reader.evaluate(area => area.scrollTop);
  await reader.press('Control+ArrowDown');
  assert.ok(await reader.evaluate(area => area.scrollTop) >= initialScroll + 60);
  assert.equal(await sentence(0).getAttribute('data-selected'), 'true');
  await reader.press('Control+ArrowUp');
  assert.equal(await reader.evaluate(area => area.scrollTop), initialScroll);
  // Shift extends the selection from its anchor and shrinks it back.
  await reader.press('Shift+ArrowDown');
  await sentence(1).and(window.locator('[data-selected="true"]')).waitFor();
  assert.equal(await sentence(0).getAttribute('data-selected'), 'true');
  await reader.press('Shift+ArrowUp');
  await sentence(1).and(window.locator('[data-selected="false"]')).waitFor();
  assert.equal(await sentence(0).getAttribute('data-selected'), 'true');
  await reader.press('ArrowDown');
  await window.waitForFunction(() => document.querySelector('[data-sentence="1"]')?.getAttribute('data-selected') === 'true');
  await reader.press('Tab');
  await window.waitForFunction(() => document.querySelector('[data-sentence="1"]')?.getAttribute('data-flipped') === 'true');
  await reader.press('Tab');
  await window.waitForFunction(() => !document.querySelector('.sentence-flipped'));
  await reader.press('ArrowUp');
  await window.waitForFunction(() => document.querySelector('[data-sentence="0"]')?.getAttribute('data-selected') === 'true');
  await window.keyboard.press('ArrowRight');
  await window.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '添削コメント');
  await window.keyboard.type('Keyboard focus test.');
  await window.keyboard.press('ArrowLeft');
  assert.equal(await window.evaluate(() => document.activeElement?.selectionStart), 'Keyboard focus test.'.length - 1);
  assert.equal(await sentence(0).getAttribute('data-selected'), 'true', 'Editing a comment must not move the sentence cursor');
  await window.keyboard.press('Control+A'); await window.keyboard.press('Backspace');
  await window.keyboard.press('ArrowLeft');
  await window.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '原稿の選択操作');
  await sentence(0).click({ button: 'right' });
  await window.waitForFunction(() => document.querySelector('[data-sentence="0"]')?.getAttribute('data-flipped') === 'true');
  assert.notEqual(await window.evaluate(() => document.activeElement?.getAttribute('aria-label')), '添削コメント', 'Reading must retain focus when automatic comment focus is off');
  assert.match(await sentence(0).innerText(), /We examine/);
  assert.match(await sentence(1).innerText(), /計算領域/);
  await sentence(0).click({ button: 'right' });
  await window.waitForFunction(() => document.querySelector('[data-sentence="0"]')?.getAttribute('data-flipped') === 'false');
  assert.match(await sentence(0).innerText(), /本研究では/);
  // Several sentences can flip within one paragraph; switching paragraphs restores the old one.
  await sentence(0).click({ button: 'right' });
  await window.locator('.sentence-flipped').waitFor();
  await sentence(1).click({ button: 'right' });
  await window.waitForFunction(() => document.querySelectorAll('.sentence-flipped').length === 2);
  const nextParagraph = window.locator('[data-paragraph]').nth(1);
  await nextParagraph.locator('[data-sentence="0"]').click({ button: 'right' });
  await window.waitForFunction(() => document.querySelectorAll('.sentence-flipped').length === 1 && document.querySelectorAll('[data-paragraph]')[1].querySelectorAll('.sentence-flipped').length === 1);
  assert.equal(await window.locator('[data-paragraph]').first().locator('.sentence-flipped').count(), 0);
  await sentence(0).click({ button: 'right' });
  await window.waitForFunction(() => document.querySelectorAll('.sentence-flipped').length === 1 && document.querySelector('[data-paragraph]').querySelectorAll('.sentence-flipped').length === 1);
  assert.equal(await nextParagraph.locator('.sentence-flipped').count(), 0);
  assert.match(await sentence(1).innerText(), /計算領域/);
  await window.keyboard.press('Escape');
  assert.equal(await window.locator('.sentence-flipped').count(), 0);
  await sentence(0).click();
  assert.equal(await window.locator('.sentence-flipped').count(), 0);
  await setMouseMode('left-flip');
  await sentence(0).click();
  await window.locator('.sentence-flipped').waitFor();
  await sentence(0).click();
  await window.waitForFunction(() => !document.querySelector('.sentence-flipped'));
  await setMouseMode('right-flip');
  const first = window.locator('[data-paragraph] p').first();
  // Comment focus is optional and supports a plain click without flipping.
  await setCommentFocus(true);
  await sentence(0).click();
  await window.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '添削コメント');
  assert.equal(await window.locator('.sentence-flipped').count(), 0);
  assert.match(await window.locator('.source-quote p').innerText(), /^本研究では/);
  await window.keyboard.type('Typing immediately after a sentence click.');
  assert.equal(await window.getByLabel('添削コメント', { exact: true }).inputValue(), 'Typing immediately after a sentence click.');
  await window.keyboard.press('Control+A'); await window.keyboard.press('Backspace');
  await setMouseMode('left-flip');
  await sentence(0).click();
  await window.locator('.sentence-flipped').waitFor();
  await window.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '添削コメント');
  await window.keyboard.press('Escape');
  await setMouseMode('right-flip');
  await setCommentFocus(false);
  const point = await first.evaluate(element => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT); const node = walker.nextNode();
    const range = document.createRange(); range.setStart(node, 0); range.setEnd(node, 14);
    const r = range.getClientRects()[0]; return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
  // Plain selection offers a comment without changing either language.
  await window.mouse.move(point.x + 1, point.y + point.height / 2);
  await window.mouse.down();
  await window.mouse.move(point.x + point.width - 1, point.y + point.height / 2, { steps: 12 });
  await window.mouse.up();
  await window.locator('.selection-comment-action').waitFor();
  assert.equal(await window.locator('.sentence-flipped').count(), 0);
  await window.locator('.selection-comment-action').click();
  await window.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '添削コメント');
  await window.getByLabel('添削コメント', { exact: true }).fill('反転せずに追加したコメント。');
  await window.getByRole('button', { name: 'コメントを追加', exact: true }).click();
  await window.waitForFunction(() => document.querySelector('textarea[aria-label="添削コメント"]')?.value === '');
  await window.waitForFunction(() => !document.querySelector('.busy-bar'));
  assert.equal(await window.locator('.sentence-flipped').count(), 0);
  await window.keyboard.down('Shift');
  await window.mouse.move(point.x + 1, point.y + point.height / 2);
  await window.mouse.down();
  await window.mouse.move(point.x + point.width - 1, point.y + point.height / 2, { steps: 12 });
  await window.mouse.up(); await window.keyboard.up('Shift');
  await window.getByLabel('添削コメント', { exact: true }).waitFor();
}

async function checkPdfInteractions(text, reader) {
  await setCommentFocus(true);
  await text.click();
  await window.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '添削コメント');
  assert.equal(await window.locator('.pdf-sentence-flip').count(), 0);
  await text.click({ button: 'right' });
  await window.locator('.pdf-sentence-flip').waitFor();
  await window.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '添削コメント');
  await setCommentFocus(false);
  assert.match(await window.locator('.pdf-flip-text').innerText(), /^本研究では/);
  assert.ok(!(await window.locator('.pdf-flip-text').innerText()).includes('計算領域を広げる'));
  await window.locator('.pdf-flip-text').click({ button: 'right' });
  await window.waitForFunction(() => !document.querySelector('.pdf-sentence-flip'));
  await reader.press('ArrowDown');
  await window.waitForFunction(() => document.querySelector('.source-quote p')?.textContent.startsWith('We compare enlarging') && document.querySelectorAll('.pdf-selection-mark').length >= 2);
  assert.equal(await window.locator('.pdf-selection-mark').first().evaluate(node => getComputedStyle(node).outlineStyle), 'solid');
  await reader.press('Tab');
  await window.locator('.pdf-sentence-flip').waitFor();
  assert.match(await window.locator('.pdf-flip-text').innerText(), /^計算領域を広げる/);
  await reader.press('Tab');
  await window.waitForFunction(() => !document.querySelector('.pdf-sentence-flip'));
  // Clicking a line-wrapped second sentence selects only that complete sentence.
  await window.locator('.textLayer span').filter({ hasText: 'We compare enlarging' }).first().click({ button: 'right' });
  await window.locator('.pdf-sentence-flip').waitFor();
  assert.match(await window.locator('.pdf-flip-text').innerText(), /^計算領域を広げる/);
  assert.ok(!(await window.locator('.pdf-flip-text').innerText()).includes('後者を使うと'));
  assert.ok(await window.locator('.pdf-sentence-mark').count() >= 2);
  // PDF flips follow the source paragraph, including paragraphs continued on the next page.
  const introSentence = window.locator('.pdf-page[data-page="1"] .textLayer span').filter({ hasText: 'Particle simulations use fine grids' });
  await introSentence.click({ button: 'right' });
  await window.waitForFunction(() => document.querySelectorAll('.pdf-sentence-flip').length === 1 && document.querySelector('.pdf-flip-text')?.textContent.startsWith('粒子シミュレーション'));
  const secondPage = window.locator('.pdf-page[data-page="2"]');
  await secondPage.scrollIntoViewIfNeeded();
  await secondPage.locator('.textLayer span').filter({ hasText: 'Conditions imposed at the domain boundary' }).click({ button: 'right' });
  await window.waitForFunction(() => document.querySelectorAll('.pdf-sentence-flip').length === 2);
  assert.equal(await window.locator('.pdf-page[data-page="1"] .pdf-sentence-flip').count(), 1);
  await secondPage.locator('.textLayer span').filter({ hasText: 'Enlarging the domain reduces boundary effects' }).click({ button: 'right' });
  await window.waitForFunction(() => document.querySelectorAll('.pdf-sentence-flip').length === 1 && document.querySelector('.pdf-flip-text')?.textContent.startsWith('領域を十分に'));
  assert.equal(await window.locator('.pdf-page[data-page="1"] .pdf-sentence-flip').count(), 0);
  await introSentence.click({ button: 'right' });
  await window.waitForFunction(() => document.querySelectorAll('.pdf-sentence-flip').length === 1 && document.querySelector('.pdf-flip-text')?.textContent.startsWith('粒子シミュレーション'));
  assert.equal(await secondPage.locator('.pdf-sentence-flip').count(), 0, 'Returning to a paragraph must not resurrect its old sentence flips');
  await reader.press('ArrowDown');
  await window.waitForFunction(() => document.querySelector('.source-quote p')?.textContent.startsWith('However, electric fields'));
  await reader.press('ArrowDown');
  await window.waitForFunction(() => document.querySelector('.source-quote p')?.textContent.startsWith('Conditions imposed') && !!document.querySelector('.pdf-page[data-page="2"] .pdf-selection-mark'));
  assert.ok(await secondPage.locator('.pdf-selection-mark').first().evaluate(mark => {
    const view = mark.closest('.document-scroll').getBoundingClientRect();
    const y = mark.getBoundingClientRect().top - view.top;
    return y > view.height * .2 && y < view.height * .8;
  }), 'PDF keyboard navigation keeps the selected line away from the viewport edges');
  await reader.press('Tab');
  await window.waitForFunction(() => document.querySelectorAll('.pdf-sentence-flip').length === 2);
  await reader.press('ArrowDown');
  await window.waitForFunction(() => document.querySelector('.source-quote p')?.textContent.startsWith('Enlarging the domain'));
  await reader.press('Tab');
  await window.waitForFunction(() => document.querySelectorAll('.pdf-sentence-flip').length === 1 && document.querySelector('.pdf-flip-text')?.textContent.startsWith('領域を十分に'));
  await window.keyboard.press('Escape');
  await window.waitForFunction(() => !document.querySelector('.pdf-sentence-flip'));
  await text.scrollIntoViewIfNeeded();
  const box = await text.boundingBox(); assert.ok(box);
  await window.keyboard.down('Shift');
  await window.mouse.move(box.x + 1, box.y + box.height / 2);
  await window.mouse.down();
  await window.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 15 });
  await window.mouse.up(); await window.keyboard.up('Shift');
  await window.getByLabel('添削コメント', { exact: true }).waitFor();
}

async function checkGitReview() {
  // Review the real diff and commit through the GUI.
  await window.getByRole('button', { name: /Commit & Push/ }).click();
  await window.getByRole('button', { name: '選択ファイルの差分を見る', exact: true }).click();
  await window.locator('.diff-output').waitFor();
  assert.ok((await window.locator('.diff-output').textContent()).includes('%>'));
  // By default the dialog commits and pushes in one step.
  await window.getByRole('dialog', { name: 'Commit & Push' }).getByRole('button', { name: 'Commit & Push', exact: true }).click();
  await window.getByText('変更はすべてコミット済みです。', { exact: true }).waitFor();
  await window.getByText('コミットして Push しました').waitFor();
  assert.match(git(['log', '-1', '--format=%s']), /review:/);
  assert.equal(git(['rev-parse', '@{u}']), git(['rev-parse', 'HEAD']));
  await window.getByRole('button', { name: '閉じる', exact: true }).click();
}

async function checkSync() {
  // Sync commits reviewed files, rebases onto a diverged remote by itself, then pushes.
  const other = path.join(base, 'other');
  execFileSync('git', ['clone', path.join(base, 'remote.git'), other], { windowsHide: true, stdio: 'ignore' });
  const remote = args => execFileSync('git', args, { cwd: other, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  remote(['config', 'user.name', 'Coauthor']); remote(['config', 'user.email', 'coauthor@example.invalid']);
  await writeFile(path.join(other, 'NOTES.md'), 'Coauthor note\n');
  remote(['add', 'NOTES.md']); remote(['commit', '-m', 'coauthor: add notes']); remote(['push']);
  const reviewed = path.join(root, 'manuscript/sections/abstract.tex');
  await writeFile(reviewed, `${await readFile(reviewed, 'utf8')}\n%> sync check\n`);
  const toggle = async enabled => {
    await window.getByRole('button', { name: '設定と更新', exact: true }).click();
    const settings = window.getByRole('dialog', { name: '設定と更新' });
    const option = settings.getByRole('switch', { name: 'Git を Sync ボタンにまとめる' });
    if (await option.isChecked() !== enabled) await option.click();
    await settings.getByRole('button', { name: '設定を閉じる' }).click();
  };
  await toggle(true);
  // F5 runs Sync from anywhere in the window.
  await window.keyboard.press('F5');
  await window.getByText('同期しました', { exact: true }).waitFor();
  assert.equal(git(['rev-list', '--merges', '--count', 'HEAD']).trim(), '0');
  assert.equal(git(['status', '--porcelain']).trim(), '');
  assert.equal(git(['rev-parse', '@{u}']), git(['rev-parse', 'HEAD']));
  assert.match(git(['log', '--format=%s', '-4']), /coauthor: add notes[\s\S]*review:|review:[\s\S]*coauthor: add notes/);
  await toggle(false);
  // Commit & Push also brings in a remote that moved on, instead of having the push refused.
  remote(['pull', '--rebase']);
  await writeFile(path.join(other, 'NOTES.md'), 'Coauthor note, revised\n');
  remote(['commit', '-am', 'coauthor: revise notes']); remote(['push']);
  await writeFile(reviewed, `${await readFile(reviewed, 'utf8')}%> commit and push check\n`);
  await window.getByRole('button', { name: '再読込み', exact: true }).or(window.getByRole('button', { name: '原稿を再読込み' })).first().click();
  await window.locator('.header-actions').getByRole('button', { name: /^Commit & Push/ }).click();
  await window.getByRole('dialog', { name: 'Commit & Push' }).getByRole('button', { name: 'Commit & Push', exact: true }).click();
  await window.getByText('コミットして Push しました', { exact: true }).waitFor();
  assert.equal(git(['rev-parse', '@{u}']), git(['rev-parse', 'HEAD']));
  assert.match(git(['log', '--format=%s', '-3']), /coauthor: revise notes/);
  await window.getByRole('button', { name: '閉じる', exact: true }).click();

  // A coauthor commented on the same sentence and rewrote it: the pull conflicts and is undone, and this
  // side's comment can be put back onto their version.
  remote(['pull', '--rebase']);
  const theirs = path.join(other, 'manuscript/sections/abstract.tex');
  await writeFile(theirs, (await readFile(theirs, 'utf8')).replace(/^本研究では(.*)影響を調べた。/m, '%\n%> [selection] 本研究では$1影響を調べた。\n%> coauthor comment\n本研究では$1影響を詳しく調べた。'));
  remote(['commit', '-am', 'coauthor: rewrite abstract']); remote(['push']);
  const mine = await readFile(reviewed, 'utf8');
  await writeFile(reviewed, mine.replace(/^本研究では/m, '%\n%> [selection] 本研究では、境界条件が粒子シミュレーションの計算結果に与える影響を調べた。\n%> conflict check\n本研究では'));
  await window.keyboard.press('F5');
  const reapply = window.getByRole('button', { name: 'コメントを付け直して取り込む', exact: true });
  await reapply.click();
  await window.getByText('同期しました', { exact: true }).waitFor();
  const abstract = git(['show', '@{u}:manuscript/sections/abstract.tex']);
  assert.ok(abstract.includes('影響を詳しく調べた。') && abstract.includes('%> conflict check') && abstract.includes('%> coauthor comment'), abstract);
  assert.equal(git(['rev-parse', '@{u}']), git(['rev-parse', 'HEAD']));
  assert.equal(git(['status', '--porcelain']).trim(), '');
}

async function checkPreview(reader) {
  // Macros, text units and both PDF/image figures render in the text preview.
  await window.getByRole('button', { name: 'JA 日本語', exact: true }).click();
  await window.getByRole('button', { name: '本文', exact: true }).click();
  const layout = window.locator('[data-paragraph]').filter({ hasText: 'The deliberately long original sentence' });
  await layout.scrollIntoViewIfNeeded();
  const follower = layout.locator('[data-sentence="2"]');
  const before = await follower.boundingBox();
  await layout.locator('[data-sentence="1"]').click({ button: 'right' });
  await window.waitForFunction(() => [...document.querySelectorAll('.sentence-flipped')].some(e => e.getAttribute('data-layout') === 'preserved'));
  const after = await follower.boundingBox();
  assert.ok(Math.abs(before.x - after.x) < .75 && Math.abs(before.y - after.y) < .75, `Following text moved: ${JSON.stringify({ before, after })}`);
  const units = window.locator('[data-paragraph]').filter({ hasText: 'The current is' });
  assert.match(await units.innerText(), /4\.5/);
  assert.match(await units.innerText(), /µ A\/m/);
  assert.equal(await window.locator('.katex-error').count(), 0);
  assert.ok(!(await window.locator('.outline').innerText()).includes('labelsec:'));
  const figureHost = window.locator('.paper .embedded-figure[data-figure="preview"]');
  const rasterHost = window.locator('.paper .embedded-figure[data-figure="preview-image.svg"]');
  await figureHost.scrollIntoViewIfNeeded();
  await window.locator('.embedded-figure[data-figure="preview"] canvas').waitFor();
  await window.locator('.embedded-figure img').waitFor();
  await window.waitForFunction(() => [...document.querySelectorAll('.embedded-figure img')].every(img => img.complete && img.naturalWidth > 0));
  assert.ok(await window.locator('.embedded-figure canvas').evaluate(canvas => canvas.width > 0 && canvas.height > 0));
  assert.equal(await window.locator('.figure-error').count(), 0);
  await window.waitForFunction(() => document.querySelector('.paper .embedded-figure canvas')?.width > 0);
  await window.evaluate(() => {
    const canvas = document.querySelector('.paper .embedded-figure canvas'), image = document.querySelector('.paper .embedded-figure img');
    window.figureProbe = { canvas, image, changes: 0 };
    const observer = new MutationObserver(records => { window.figureProbe.changes += records.length; });
    observer.observe(canvas, { attributes: true, attributeFilter: ['width', 'height'] });
    observer.observe(image, { attributes: true, attributeFilter: ['src'] });
    window.figureProbe.observer = observer;
  });
  const figureParagraph = window.locator('.paper [data-paragraph]').filter({ has: window.locator('.embedded-figure[data-figure="preview"]') });
  await figureParagraph.locator('.figure-prose').filter({ hasText: 'A sample boundary response' }).click({ button: 'right' });
  await window.waitForFunction(() => document.querySelector('.paper')?.textContent.includes('Translated boundary caption'));
  assert.equal(await figureParagraph.locator('canvas').count(), 1, 'Caption flip duplicated the figure');
  assert.equal(await window.locator('.translation-card .embedded-figure').count(), 0);
  assert.ok(await figureHost.locator('canvas').evaluate(canvas => canvas === window.figureProbe.canvas));
  await figureParagraph.locator('.figure-prose').filter({ hasText: 'Translated boundary caption' }).click({ button: 'right' });
  await figureParagraph.locator('[data-sentence="1"]').click();
  await window.waitForFunction(() => document.querySelector('.source-quote p')?.textContent === 'A second PDF caption sentence.');
  assert.equal(await figureParagraph.locator('[data-sentence="0"]').getAttribute('data-selected'), 'false');
  assert.equal(await figureParagraph.locator('[data-sentence="1"]').getAttribute('data-selected'), 'true');
  await reader.press('Tab');
  await window.waitForFunction(() => document.querySelector('.paper')?.textContent.includes('Second translated PDF caption'));
  assert.match(await figureParagraph.innerText(), /A sample boundary response/);
  assert.ok(await figureHost.locator('canvas').evaluate(canvas => canvas === window.figureProbe.canvas));
  await reader.press('Tab');
  const rasterParagraph = window.locator('.paper [data-paragraph]').filter({ has: window.locator('.embedded-figure[data-figure="preview-image.svg"]') });
  await rasterParagraph.locator('.figure-prose').filter({ hasText: 'A raster preview caption' }).click({ button: 'right' });
  await window.waitForFunction(() => document.querySelector('.paper')?.textContent.includes('Translated raster caption'));
  assert.ok(await rasterHost.locator('img').evaluate(image => image === window.figureProbe.image));
  await rasterParagraph.locator('.figure-prose').filter({ hasText: 'Translated raster caption' }).click({ button: 'right' });
  const equation = window.locator('.paper [data-paragraph]').filter({ hasText: 'Reference to Equation' });
  assert.match(await equation.innerText(), /Reference to Equation \(2\), with number 2/);
  assert.deepEqual(await window.locator('.paper .equation-tags').allTextContents(), ['(1)', '(2)', '(3)(4)']);
  const list = window.locator('.paper ol.tex-list');
  assert.equal(await list.locator(':scope > li').count(), 2);
  assert.equal(await list.locator('.tex-sans').textContent(), '基準の値');
  assert.equal(await list.locator('.inline-math').count(), 1);
  assert.equal(await window.locator('.paper dl.tex-description dt').textContent(), '用語');
  const nested = list.locator('ul li [data-sentence]');
  await nested.click({ button: 'right' });
  await window.waitForFunction(() => document.querySelector('.source-quote p')?.textContent === '内側の項目。');
  assert.match(await nested.innerText(), /Nested item\./);
  assert.equal(await list.locator(':scope > li').count(), 2, 'Flipping an item preserves the list structure');
  await window.keyboard.press('Escape');
  await window.getByTitle('TeX ソース', { exact: true }).click();
  assert.match(await window.locator('.source-paper pre').filter({ hasText: '\\begin{enumerate}' }).textContent(), /\\item \\textsf\{基準の値\}/);
  await window.getByRole('button', { name: '本文', exact: true }).click();
  await window.locator('.paper').evaluate(paper => {
    const distance = document.createElement('div'); distance.dataset.figureTestDistance = 'true'; distance.style.height = '4000px'; paper.prepend(distance);
  });
  for (let pass = 0; pass < 2; pass++) {
    await window.locator('.document-scroll').evaluate(area => { area.scrollTop = 0; });
    await window.waitForFunction(() => !window.figureProbe.canvas.isConnected && !window.figureProbe.image.isConnected);
    await figureHost.scrollIntoViewIfNeeded();
    await window.waitForFunction(() => window.figureProbe.canvas.isConnected && window.figureProbe.image.isConnected);
    assert.ok(await figureHost.locator('canvas').evaluate(canvas => canvas === window.figureProbe.canvas && canvas.width > 0));
    assert.ok(await rasterHost.locator('img').evaluate(image => image === window.figureProbe.image && image.complete && image.naturalWidth > 0));
  }
  assert.equal(await window.evaluate(() => window.figureProbe.changes), 0, 'Reusing a figure must retain its pixels and source');
  await window.evaluate(() => window.figureProbe.observer.disconnect());
  await window.locator('[data-figure-test-distance]').evaluate(element => element.remove());
  await layout.locator('[data-sentence="1"]').click({ button: 'right' });
  await window.waitForFunction(() => [...document.querySelectorAll('.sentence-flipped')].some(e => e.getAttribute('data-layout') === 'preserved'));
  assert.equal(await window.locator('.document-area .document-toolbar,.document-area .reading-bar').count(), 0);
  // Offscreen containment must preserve the original paragraph geometry and controls.
  const originalScroll = await window.locator('.document-scroll').evaluate(el => el.scrollTop);
  async function geometry() {
    return window.evaluate(async () => {
      const area = document.querySelector('.document-scroll');
      const groups = [...document.querySelectorAll('.paragraph-group')];
      const result = [];
      for (let pass = 0; pass < 2; pass++) for (const group of groups) {
        group.scrollIntoView({ behavior: 'instant', block: 'center' });
        await new Promise(resolve => setTimeout(resolve, 20));
        if (pass === 0) continue;
        const paragraph = group.querySelector('.paragraph'), text = paragraph.querySelector('p,pre');
        const rect = text.getBoundingClientRect(), button = paragraph.querySelector('.paragraph-action');
        const action = button.getBoundingClientRect();
        if (!button.contains(document.elementFromPoint(action.x + action.width / 2, action.y + action.height / 2))) throw new Error('Paragraph action is clipped');
        result.push({ x: rect.x, y: rect.y + area.scrollTop, width: rect.width, height: rect.height });
      }
      return result;
    });
  }
  const contained = await geometry();
  const reference = await window.addStyleTag({ content: '.paragraph-group{content-visibility:visible!important;contain-intrinsic-block-size:none!important;margin:0!important}.paragraph-group>h2{margin-top:27px!important}.paragraph-group>.paragraph{margin-bottom:15px!important}' });
  const uncontained = await geometry();
  await reference.evaluate(node => node.remove());
  assert.equal(contained.length, uncontained.length);
  contained.forEach((rect, index) => {
    for (const property of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(rect[property] - uncontained[index][property]) < .75, `Reader geometry changed: ${index} ${property}: ${rect[property]} / ${uncontained[index][property]}`);
  });
  await window.locator('.document-scroll').evaluate((el, top) => { el.scrollTop = top; }, originalScroll);
  assert.equal(await layout.locator('[data-sentence="1"]').getAttribute('data-flipped'), 'true', 'Scrolling must retain the flipped sentence');
  await screenshot('artifacts/preview-figures.png');
}

async function checkDraftsAndSettings(reader) {
  const secondRoot = path.join(base, 'second-paper');
  await cp('examples/demo-paper', secondRoot, { recursive: true });
  await writeFile(path.join(secondRoot, 'paper.toml'), (await readFile(path.join(secondRoot, 'paper.toml'), 'utf8')).replace('Boundary conditions in particle simulations', 'Second manuscript project'));
  // Project switching retains unsaved comments and the reader view independently.
  await window.getByLabel('添削コメント', { exact: true }).fill('First project draft, not saved.');
  // Even on a short display with long context, writing controls stay in place.
  await window.setViewportSize({ width: 1020, height: 640 });
  const composerBefore = await window.getByLabel('添削コメント', { exact: true }).boundingBox();
  await window.locator('.review-context').evaluate(context => {
    const extra = document.createElement('div'); extra.dataset.testLongContext = 'true'; extra.style.height = '1600px'; extra.textContent = 'Long source and translation context'; context.append(extra); context.scrollTop = context.scrollHeight;
  });
  const composerAfter = await window.getByLabel('添削コメント', { exact: true }).boundingBox();
  assert.ok(Math.abs(composerBefore.y - composerAfter.y) < 1, 'Context scrolling moved the composer');
  assert.ok(composerAfter.y >= 0 && composerAfter.y + composerAfter.height < 640, 'Composer requires scrolling');
  const addButton = await window.getByRole('button', { name: 'コメントを追加', exact: true }).boundingBox();
  assert.ok(addButton.y + addButton.height < 640, 'Save button is outside the visible panel');
  await window.locator('[data-test-long-context]').evaluate(node => node.remove());
  await window.setViewportSize({ width: 1480, height: 900 });
  const scrollAnchor = await window.evaluate(() => {
    const area = document.querySelector('.document-scroll'), top = area.getBoundingClientRect().top;
    const group = [...area.querySelectorAll('.paragraph-group')].find(group => group.getBoundingClientRect().bottom > top);
    const paragraph = group.querySelector('[data-paragraph]');
    return { id: paragraph.dataset.paragraph, offset: paragraph.getBoundingClientRect().top - top };
  });
  await app.evaluate(({ dialog }, selected) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selected] }); }, secondRoot);
  await window.getByRole('button', { name: '開く', exact: true }).click();
  await window.getByRole('heading', { name: 'Second manuscript project', exact: true }).first().waitFor();
  await window.getByRole('button', { name: '段落 1 を添削', exact: true }).first().click();
  await window.getByLabel('添削コメント', { exact: true }).fill('Second project draft, not saved.');
  await window.getByRole('button', { name: '論文プロジェクトを切り替え', exact: true }).click();
  await window.locator('.project-menu>button').filter({ hasText: 'Boundary conditions in particle simulations' }).click();
  await window.waitForFunction(() => document.querySelector('textarea[aria-label="添削コメント"]')?.value === 'First project draft, not saved.');
  // The position is restored after the next frame, so wait for it rather than reading it once.
  await window.waitForFunction(anchor => Math.abs(document.getElementById(anchor.id).getBoundingClientRect().top - document.querySelector('.document-scroll').getBoundingClientRect().top - anchor.offset) < 2, scrollAnchor, { timeout: 3000 }).catch(() => {});
  const restoredOffset = await window.evaluate(anchor => document.getElementById(anchor.id).getBoundingClientRect().top - document.querySelector('.document-scroll').getBoundingClientRect().top, scrollAnchor);
  assert.ok(Math.abs(restoredOffset - scrollAnchor.offset) < 2, `Reading position moved: ${scrollAnchor.offset} / ${restoredOffset}`);
  const recent = await window.evaluate(() => window.transplate.recent());
  assert.equal(recent.length, 2);
  // Restarting/reloading restores drafts and preferences without enabling update networking.
  await window.getByRole('button', { name: '設定と更新', exact: true }).click();
  const settings = window.getByRole('dialog', { name: '設定と更新' });
  await settings.getByRole('button', { name: '選択した文を反転のキー', exact: true }).click();
  await window.keyboard.press('ArrowUp');
  await settings.getByRole('alert').filter({ hasText: '別の操作' }).waitFor();
  await window.keyboard.press('t');
  await settings.getByRole('button', { name: '原稿とコメントのフォーカス切替のキー', exact: true }).click();
  await window.keyboard.press('Alt+c');
  await settings.getByRole('switch', { name: '文の選択後にコメント欄へフォーカス', exact: true }).click();
  await settings.getByRole('switch', { name: 'バックグラウンドで自動更新' }).click();
  await window.waitForFunction(async () => (await window.transplate.updates()).background);
  assert.equal((await window.evaluate(() => window.transplate.updates())).phase, 'unsupported');
  await screenshot('artifacts/update-settings.png');
  await settings.getByRole('button', { name: '設定を閉じる' }).click();
  // Reload before the debounced autosave; beforeunload must flush the newest edit.
  await window.getByLabel('添削コメント', { exact: true }).fill('Draft written immediately before reload.');
  await window.reload();
  await window.waitForFunction(() => document.querySelector('textarea[aria-label="添削コメント"]')?.value === 'Draft written immediately before reload.');
  assert.equal((await window.evaluate(() => window.transplate.updates())).background, true);
  await window.getByLabel('添削コメント', { exact: true }).focus();
  await window.keyboard.press('Alt+c');
  await window.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '原稿の選択操作');
  await window.keyboard.press('t');
  await window.waitForFunction(() => !!document.querySelector('.sentence-flipped'));
  await window.keyboard.press('t');
  await window.waitForFunction(() => !document.querySelector('.sentence-flipped'));
  await window.setViewportSize({ width: 1020, height: 640 });
  assert.ok(await window.locator('.project-title').isVisible(), 'project title must survive a short display');
  await window.getByRole('button', { name: '設定と更新', exact: true }).click();
  await window.getByRole('dialog', { name: '設定と更新' }).waitFor();
  assert.equal(await window.getByRole('switch', { name: '文の選択後にコメント欄へフォーカス', exact: true }).isChecked(), true);
  assert.equal(await window.getByRole('button', { name: '選択した文を反転のキー', exact: true }).innerText(), 'T');
  assert.equal(await window.getByRole('button', { name: '原稿とコメントのフォーカス切替のキー', exact: true }).innerText(), 'Alt＋C');
  await window.getByRole('button', { name: '操作設定を初期値に戻す', exact: true }).click();
  await window.getByLabel('原稿で選択・反転・フラグのキーを使う', { exact: true }).uncheck();
  await window.getByRole('button', { name: '設定を閉じる' }).click();
  const selectedBeforeDisabledKeys = await window.locator('.source-quote p').innerText();
  await reader.press('ArrowDown');
  assert.equal(await window.locator('.source-quote p').innerText(), selectedBeforeDisabledKeys);
}
