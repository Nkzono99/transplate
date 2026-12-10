import { BrowserWindow, screen, type Rectangle } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { commentWindowName } from '../src/shared/comment-window';

const initialSize = { width: 370, height: 325 };
const minimum = { width: 290, height: 250 };

export function attachCommentWindow(owner: BrowserWindow, preferences: string, hidden: boolean) {
  let editor: BrowserWindow | undefined;

  function bounds(): Rectangle {
    let saved: Rectangle | undefined;
    try {
      const value = JSON.parse(readFileSync(preferences, 'utf8'));
      if ([value.x, value.y, value.width, value.height].every(Number.isSafeInteger) && value.width > 0 && value.height > 0) saved = value;
    } catch { /* First use, or the previous placement is unavailable. */ }
    const work = screen.getDisplayMatching(saved ?? owner.getBounds()).workArea;
    const width = Math.min(work.width, Math.max(minimum.width, saved?.width ?? initialSize.width));
    const height = Math.min(work.height, Math.max(minimum.height, saved?.height ?? initialSize.height));
    return {
      width, height,
      x: Math.max(work.x, Math.min(saved?.x ?? work.x + work.width - width - 32, work.x + work.width - width)),
      y: Math.max(work.y, Math.min(saved?.y ?? work.y + Math.round((work.height - height) * .65), work.y + work.height - height)),
    };
  }

  function remember(window: BrowserWindow) {
    if (window.isDestroyed()) return;
    try { writeFileSync(preferences, JSON.stringify(window.getBounds()), 'utf8'); }
    catch { /* Placement is optional. The editor can still close. */ }
  }

  owner.webContents.setWindowOpenHandler(({ url, frameName }) => {
    if (url !== 'about:blank' || frameName !== commentWindowName || editor) return { action: 'deny' };
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        ...bounds(), minWidth: minimum.width, minHeight: minimum.height,
        parent: owner, show: !hidden, alwaysOnTop: true, skipTaskbar: true,
        maximizable: false, minimizable: false, fullscreenable: false, autoHideMenuBar: true,
        title: '添削コメント · Transplate', backgroundColor: '#F0F0F0',
      },
    };
  });
  owner.webContents.on('did-create-window', (child, { options }) => {
    editor = child;
    child.setMenu(null);
    // The native frame can change the initial bounds, especially at Windows display scaling.
    const { x, y, width, height } = options;
    child.setBounds({ x, y, width, height });
    child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    child.webContents.on('will-navigate', event => event.preventDefault());
    child.on('close', () => remember(child));
    child.on('closed', () => {
      editor = undefined;
      if (!owner.isDestroyed() && !owner.webContents.isDestroyed()) owner.webContents.send('comment-window:closed');
    });
  });
  owner.on('close', () => { if (editor) remember(editor); });

  return {
    close() { editor?.close(); },
    focus(target: 'document' | 'comment') {
      const window = target === 'document' ? owner : editor;
      if (window && !window.isDestroyed()) window.focus();
    },
    pin(pinned: boolean) {
      if (typeof pinned !== 'boolean') throw new Error('Invalid comment window preference');
      editor?.setAlwaysOnTop(pinned);
    },
  };
}
