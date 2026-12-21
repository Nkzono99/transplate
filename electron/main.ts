import { app, BrowserWindow, dialog, ipcMain, Menu, powerMonitor, protocol, shell } from 'electron';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { readFile, writeFile, stat, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { ProjectService } from './project';
import { git } from './git';
import { LazyUpdater } from './lazy-updater';
import { UpdateController } from './update-controller';
import type { CloneRequest, RecentProject } from '../src/shared/types';
import { PdfSources } from './pdf-source';
import { attachCommentWindow } from './comment-window';
import { cloneTarget, githubRepositories } from './github-repositories';

protocol.registerSchemesAsPrivileged([{ scheme: 'transplate-pdf', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);

const here = path.dirname(fileURLToPath(import.meta.url));
const guideUrl = 'https://github.com/Nkzono99/transplate/blob/main/docs/guide.md';
const service = new ProjectService();
const pdfSources = new PdfSources();
let window: BrowserWindow;
let updates: UpdateController;
const dev = process.env.TRANSPLATE_DEV_URL;
if (dev && dev !== 'http://127.0.0.1:5173') throw new Error('Invalid development origin');
// Keep existing review history and browser preferences when upgrading the early name.
if (!process.env.TRANSPLATE_SMOKE && !process.argv.some(arg => arg.startsWith('--user-data-dir'))) {
  const legacyData = path.join(app.getPath('appData'), 'transpalate');
  if (existsSync(legacyData) && !existsSync(app.getPath('userData'))) app.setPath('userData', legacyData);
}
const rememberFile = () => path.join(app.getPath('userData'), 'recent-project.json');
async function recent(): Promise<RecentProject[]> {
  try {
    const saved = JSON.parse(await readFile(rememberFile(), 'utf8'));
    if (Array.isArray(saved.projects)) return saved.projects.filter((p: any) => p && typeof p.root === 'string' && typeof p.title === 'string').slice(0, 20);
    if (typeof saved.root === 'string') return [{ root: saved.root, title: path.basename(saved.root), lastOpened: 0 }];
  } catch { /* no recent project */ }
  return [];
}
async function open(root: string) {
  const project = await service.open(root);
  const projects = [{ root: project.root, title: project.title, lastOpened: Date.now() }, ...(await recent()).filter(p => p.root !== project.root)].slice(0, 20);
  await writeFile(rememberFile(), JSON.stringify({ root: project.root, projects }));
  return project;
}
function handle(channel: string, action: (...args: any[]) => unknown, mutation = false) {
  ipcMain.handle(channel, (event, ...args) => {
    const url = event.senderFrame?.url ?? '';
    // Chromium and Node can spell the same installed Windows short path differently.
    // Navigation is blocked; only this window's current local main document owns IPC.
    const trusted = event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame && (dev ? new URL(url).origin === dev : url.startsWith('file:') && url === window.webContents.getURL());
    if (!trusted) throw new Error('Untrusted IPC sender');
    return mutation ? service.exclusive(async () => action(...args)) : action(...args);
  });
}

const primaryInstance = !app.isPackaged || process.env.TRANSPLATE_SMOKE === '1' || app.requestSingleInstanceLock();
if (!primaryInstance) app.quit();
app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.show(); window.focus(); } });
if (primaryInstance) app.whenReady().then(async () => {
  protocol.handle('transplate-pdf', request => pdfSources.respond(request));
  if (process.platform === 'win32') app.setAppUserModelId('io.transplate.desktop');
  const preferences = path.join(app.getPath('userData'), 'updates.json');
  const background = await readFile(preferences, 'utf8').then(text => JSON.parse(text).background === true, () => false).catch(() => false);
  // A test feed is accepted only in the isolated smoke process, and only on loopback.
  const testFeed = process.env.TRANSPLATE_SMOKE === '1' ? process.env.TRANSPLATE_TEST_UPDATE_FEED : undefined;
  if (testFeed) {
    const url = new URL(testFeed);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw new Error('Test update feed must use loopback');
  }
  const supported = process.platform === 'win32' && app.isPackaged && existsSync(path.join(process.resourcesPath, 'transplate-installed')) && (!process.env.TRANSPLATE_SMOKE || !!testFeed);
  updates = new UpdateController(new LazyUpdater(testFeed), {
    version: app.getVersion(), supported, background,
    reason: '自動更新は Windows インストーラー版で利用できます。開発版・フォルダー版の更新は配布ページから行ってください。',
    save: async enabled => { await writeFile(`${preferences}.tmp`, JSON.stringify({ background: enabled })); await rename(`${preferences}.tmp`, preferences); },
    changed: state => { if (window && !window.isDestroyed()) window.webContents.send('update:changed', state); },
  });
  // Background checks: shortly after start, then every 6 hours. A PC waking from sleep has no network yet,
  // so the overdue check waits a minute after resume instead of failing at once.
  let checkTimer: NodeJS.Timeout | undefined;
  const scheduleCheck = (delay: number) => {
    clearTimeout(checkTimer);
    checkTimer = setTimeout(() => { if (updates.snapshot().background) void updates.check(); scheduleCheck(6 * 60 * 60 * 1000); }, delay);
    checkTimer.unref();
  };
  if (supported) {
    scheduleCheck(20_000);
    powerMonitor.on('suspend', () => clearTimeout(checkTimer));
    powerMonitor.on('resume', () => scheduleCheck(60_000));
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'ファイル', submenu: [{ role: 'quit' }] },
    { label: '編集', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: '表示', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { role: 'resetZoom' }] },
    { label: 'ヘルプ', submenu: [
      { label: '使い方ガイド', click: () => {
        void shell.openExternal(guideUrl).catch(() => {
          dialog.showErrorBox('使い方ガイド', `ブラウザーで開けませんでした。\n${guideUrl}`);
        });
      } },
      { type: 'separator' },
      { label: '更新を確認', click: () => { window.webContents.send('update:open'); void updates.check(); } },
    ] },
  ]));
  window = new BrowserWindow({ width: 1480, height: 960, minWidth: 1020, minHeight: 680, backgroundColor: '#FBFBFB', title: 'Transplate', icon: path.join(here, process.platform === 'win32' ? '../dist/app-icon.ico' : '../dist/app-icon.png'), show: !process.env.TRANSPLATE_SMOKE, webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: process.env.TRANSPLATE_SMOKE !== '1' } });
  if (process.env.TRANSPLATE_SMOKE === '1') {
    // A hidden window renders about one frame per second, which made every test action wait on requestAnimationFrame.
    // Show it off screen without focus or a taskbar button so that it renders at the normal rate.
    window.setSkipTaskbar(true);
    window.setPosition(-30000, -30000);
    window.showInactive();
  }
  const commentWindow = attachCommentWindow(window, path.join(app.getPath('userData'), 'comment-window.json'), process.env.TRANSPLATE_SMOKE === '1');
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  handle('comment-window:close', () => commentWindow.close());
  handle('comment-window:focus', target => commentWindow.focus(target));
  handle('comment-window:pin', pinned => commentWindow.pin(pinned));
  handle('update:state', () => updates.snapshot());
  handle('update:background', enabled => updates.setBackground(enabled));
  handle('update:check', () => updates.check());
  handle('update:download', () => updates.download());
  handle('update:install', () => { updates.install(); }, true);
  handle('project:initial', async () => {
    const explicit = process.env.TRANSPLATE_PROJECT;
    if (explicit) return open(explicit);
    try { const saved = JSON.parse(await readFile(rememberFile(), 'utf8')); return await open(saved.root); } catch { return null; }
  });
  handle('project:recent', () => recent());
  handle('project:activate', async (root: string) => {
    if (!(await recent()).some(p => p.root === root)) throw new Error('最近のプロジェクト一覧から選択してください。');
    return open(root);
  }, true);
  handle('project:open', async () => {
    const result = await dialog.showOpenDialog(window, { properties: ['openDirectory'], title: 'paper.toml があるプロジェクトを開く' });
    return result.canceled ? null : open(result.filePaths[0]);
  }, true);
  handle('project:github-repositories', githubRepositories);
  handle('project:clone', async (request: CloneRequest) => {
    const { name, url, config } = cloneTarget(request);
    const result = await dialog.showOpenDialog(window, { properties: ['openDirectory'], title: 'クローン先の親フォルダーを選択' });
    if (result.canceled) return null;
    const destination = path.join(result.filePaths[0], name);
    if (await stat(destination).then(() => true, () => false)) throw new Error('同名のフォルダーが存在します。別の保存先を選んでください。');
    await git(result.filePaths[0], ['clone', ...config, '--', url, destination]);
    return open(destination);
  }, true);
  handle('project:refresh', () => service.refresh(), true);
  handle('project:pdf', async language => {
    const root = service.root;
    if (service.project?.root !== root) return null;
    const file = await service.pdfFile(language);
    if (service.root !== root) return null;
    return file ? pdfSources.add(root, path.relative(root, file)) : null;
  });
  handle('project:figure', request => service.figure(request));
  handle('review:select', request => service.select(request));
  handle('review:comment', request => service.comment(request), true);
  handle('review:remove', id => service.removeComment(id), true);
  handle('review:update', (id, body) => service.updateComment(id, body), true);
  handle('project:build', language => service.build(language), true);
  handle('git:pull', mode => service.pull(mode), true);
  handle('git:reapply', () => service.reapplyComments(), true);
  handle('git:commit', (message, files) => service.commit(message, files), true);
  handle('git:push', () => service.push(), true);
  handle('git:diff', files => service.diff(files));
  handle('git:branches', fetch => service.branches(fetch === true));
  handle('git:revisions', () => service.revisions());
  handle('git:baseline', sha => { if (typeof sha !== 'string' || !/^[0-9a-f]{40}$/.test(sha)) throw new Error('比較するコミットが正しくありません。'); return service.baseline(sha); });
  handle('git:switch', name => { if (typeof name !== 'string' || !name || name.length > 250) throw new Error('ブランチ名が不正です。'); return service.switchBranch(name); }, true);
  if (dev) await window.loadURL(dev); else await window.loadFile(path.join(here, '../dist/index.html'));
});
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => updates?.applyOnQuit());
