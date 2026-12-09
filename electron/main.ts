import { app, BrowserWindow, dialog, ipcMain, Menu } from 'electron';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { readFile, writeFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { ProjectService } from './project';
import { git } from './git';
import type { RecentProject } from '../src/shared/types';

const here = path.dirname(fileURLToPath(import.meta.url));
const service = new ProjectService();
let window: BrowserWindow;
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
    const trusted = event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame && (dev ? new URL(url).origin === dev : url === new URL('../dist/index.html', import.meta.url).href);
    if (!trusted) throw new Error('Untrusted IPC sender');
    return mutation ? service.exclusive(async () => action(...args)) : action(...args);
  });
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'ファイル', submenu: [{ role: 'quit' }] },
    { label: '編集', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: '表示', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { role: 'resetZoom' }] },
  ]));
  window = new BrowserWindow({ width: 1480, height: 960, minWidth: 1020, minHeight: 680, backgroundColor: '#FBFBFB', title: 'Transplate', show: !process.env.TRANSPLATE_SMOKE, webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: process.env.TRANSPLATE_SMOKE !== '1' } });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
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
  handle('project:clone', async (url: string) => {
    if (typeof url !== 'string' || !/^(?:https:\/\/github\.com\/|git@github\.com:)[\w.-]+\/[\w.-]+(?:\.git)?\/?$/.test(url)) throw new Error('GitHub の HTTPS または SSH URL を入力してください。');
    const name = url.replace(/\/$/, '').split(/[/:]/).at(-1)!.replace(/\.git$/, '');
    const result = await dialog.showOpenDialog(window, { properties: ['openDirectory'], title: 'クローン先の親フォルダーを選択' });
    if (result.canceled) return null;
    const destination = path.join(result.filePaths[0], name);
    if (await stat(destination).then(() => true, () => false)) throw new Error('同名のフォルダーが存在します。別の保存先を選んでください。');
    await git(result.filePaths[0], ['clone', '--', url, destination]);
    return open(destination);
  }, true);
  handle('project:refresh', () => service.refresh(), true);
  handle('project:pdf', language => service.pdf(language));
  handle('project:figure', request => service.figure(request));
  handle('review:select', request => service.select(request));
  handle('review:comment', request => service.comment(request), true);
  handle('review:remove', id => service.removeComment(id), true);
  handle('review:align', (source, target) => service.align(source, target), true);
  handle('project:build', language => service.build(language), true);
  handle('git:pull', () => service.pull(), true);
  handle('git:commit', (message, files) => service.commit(message, files), true);
  handle('git:push', () => service.push(), true);
  handle('git:diff', files => service.diff(files));
  if (dev) await window.loadURL(dev); else await window.loadFile(path.join(here, '../dist/index.html'));
});
app.on('window-all-closed', () => app.quit());
