// Installs/uninstalls only on an ephemeral Windows CI runner, never the developer's PC.
import assert from 'node:assert/strict';
import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import path from 'node:path';
import os from 'node:os';

if (process.env.CI !== 'true' || process.platform !== 'win32') throw new Error('Run this installation test only on an ephemeral Windows CI runner.');
const require = createRequire(import.meta.url);
const asar = require('@electron/asar');
const version = require('../package.json').version;
const exec = promisify(execFile);
const baseline = path.resolve('artifacts/update-baseline/Transplate-Setup-0.0.0-x64.exe');
const output = path.resolve('release');
const base = await mkdtemp(path.join(os.tmpdir(), 'transplate-upgrade-'));
const installDir = path.join(base, 'installed');
const project = path.join(base, 'paper');
const userData = path.join(base, 'profile');
await cp('examples/demo-paper', project, { recursive: true });
await mkdir('artifacts', { recursive: true });
const files = new Set((await readdir(output)).filter(name => /(?:\.exe|\.blockmap|\.yml)$/.test(name)));
const requests = [];
const server = createServer(async (request, response) => {
  try {
    const name = decodeURIComponent(new URL(request.url, 'http://localhost').pathname.slice(1));
    requests.push(name);
    if (!files.has(name)) { response.writeHead(404).end(); return; }
    const file = path.join(output, name); const size = (await stat(file)).size;
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
    if (range) {
      const start = Number(range[1]), end = range[2] ? Number(range[2]) : size - 1;
      response.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes' });
      createReadStream(file, { start, end }).pipe(response);
    } else { response.writeHead(200, { 'Content-Length': size, 'Accept-Ranges': 'bytes' }); createReadStream(file).pipe(response); }
  } catch (error) { response.writeHead(500).end(String(error)); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const feed = `http://127.0.0.1:${server.address().port}/`;
const env = { ...process.env, TRANSPLATE_SMOKE: '1', TRANSPLATE_PROJECT: project, TRANSPLATE_TEST_UPDATE_FEED: feed };
delete env.ELECTRON_RUN_AS_NODE;
const launch = () => electron.launch({ executablePath: path.join(installDir, 'Transplate.exe'), args: [`--user-data-dir=${userData}`], env, timeout: 60000 });
const installedVersion = () => {
  const archive = path.join(installDir, 'resources/app.asar');
  try {
    // The installer replaces this path. Cached header sizes/offsets belong to the
    // old archive and can truncate package.json when the version gains a digit.
    asar.uncache(archive);
    return JSON.parse(asar.extractFile(archive, 'package.json').toString()).version;
  } catch { return undefined; }
};
async function until(predicate, label) {
  const end = Date.now() + 120000;
  while (Date.now() < end) { if (await predicate()) return; await new Promise(resolve => setTimeout(resolve, 500)); }
  throw new Error(`Timed out: ${label}`);
}
let app;
const diagnostics = [];
function observe(application, page) {
  application.process().stdout?.on('data', data => diagnostics.push(String(data)));
  application.process().stderr?.on('data', data => diagnostics.push(String(data)));
  page.on('pageerror', error => diagnostics.push(error.stack));
}
try {
  // Inspect the compiled executable manifests as well as the configuration.
  for (const executable of [baseline, path.join(output, `Transplate-Setup-${version}-x64.exe`)]) {
    const manifest = [...(await readFile(executable)).toString('utf8').matchAll(/<requestedExecutionLevel[^>]*>/g)].map(match => match[0]);
    assert.equal(manifest.length, 1, 'installer must contain an execution-level manifest');
    assert.match(manifest[0], /level="asInvoker"/, 'installer must not request administrator privileges');
  }
  await exec(baseline, ['/S', `/D=${installDir}`], { timeout: 120000, windowsHide: true });
  assert.equal(installedVersion(), '0.0.0');
  assert.ok(!(await readdir(path.join(installDir, 'resources'))).includes('elevate.exe'));
  app = await launch(); let page = await app.firstWindow();
  observe(app, page);
  await page.setViewportSize({ width: 1480, height: 900 });
  await page.getByRole('button', { name: '本文', exact: true }).click();
  await page.getByRole('button', { name: '段落 1 を添削', exact: true }).first().click();
  await page.getByLabel('添削コメント', { exact: true }).fill('Unfinished note survives background update.');
  await page.evaluate(() => window.transplate.updateBackground(true));
  await until(async () => {
    const state = await page.evaluate(() => window.transplate.updates());
    if (state.phase === 'error') throw new Error(state.message);
    return state.phase === 'downloaded';
  }, 'update download');
  assert.equal(installedVersion(), '0.0.0', 'download must not replace a running app');
  await app.close(); app = undefined;
  await until(() => installedVersion() === version, 'silent apply on normal exit');
  // Check it did not relaunch itself, then open it normally using the same profile.
  const running = await exec('powershell.exe', ['-NoProfile', '-Command', `(Get-Process Transplate -ErrorAction SilentlyContinue | Where-Object Path -eq '${path.join(installDir, 'Transplate.exe').replaceAll("'", "''")}').Count`], { windowsHide: true });
  assert.equal(Number(running.stdout.trim()), 0, 'background apply must not force a restart');
  app = await launch(); page = await app.firstWindow();
  observe(app, page);
  await page.setViewportSize({ width: 1480, height: 900 });
  await page.waitForFunction(() => document.querySelector('textarea[aria-label="添削コメント"]')?.value === 'Unfinished note survives background update.');
  const state = await page.evaluate(() => window.transplate.updates());
  assert.equal(state.version, version); assert.equal(state.background, true);
  await page.evaluate(() => window.transplate.updateBackground(false));
  await page.getByRole('button', { name: '設定と更新', exact: true }).click();
  const capture = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG().toString('base64'));
  await writeFile('artifacts/installed-update.png', Buffer.from(capture, 'base64'));
  await app.close(); app = undefined;
  assert.ok(requests.includes('latest.yml')); assert.ok(requests.some(name => name.endsWith('.exe')));
  console.log(`Installed update passed: 0.0.0 -> ${version}; download while editing, silent exit-time installation, no forced relaunch, draft and preferences restored.`);
} catch (error) {
  if (app) {
    const page = await app.firstWindow();
    diagnostics.push(await page.locator('body').innerText());
    diagnostics.push(JSON.stringify(await app.evaluate(({ app, BrowserWindow }) => ({ version: app.getVersion(), project: process.env.TRANSPLATE_PROJECT, profile: app.getPath('userData'), document: BrowserWindow.getAllWindows()[0]?.webContents.getURL() }))));
    await page.screenshot({ path: 'artifacts/installed-update-failure.png' }).catch(() => {});
  }
  console.error(diagnostics.join('\n').slice(-20000));
  throw error;
} finally {
  if (app) await app.close();
  await new Promise(resolve => server.close(resolve));
  await writeFile('artifacts/update-requests.json', JSON.stringify(requests, null, 2));
  await exec(path.join(installDir, 'Uninstall Transplate.exe'), ['/S'], { timeout: 120000, windowsHide: true }).catch(error => console.error('Test uninstall:', error.message));
}
