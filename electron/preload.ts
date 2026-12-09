import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopAPI } from '../src/shared/types';

const api: DesktopAPI = {
  updates: () => ipcRenderer.invoke('update:state'),
  updateBackground: enabled => ipcRenderer.invoke('update:background', enabled),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onUpdate: listener => {
    const handler = (_event: Electron.IpcRendererEvent, state: Parameters<typeof listener>[0]) => listener(state);
    ipcRenderer.on('update:changed', handler);
    return () => ipcRenderer.removeListener('update:changed', handler);
  },
  onUpdateSettings: listener => {
    ipcRenderer.on('update:open', listener);
    return () => ipcRenderer.removeListener('update:open', listener);
  },
  initial: () => ipcRenderer.invoke('project:initial'),
  recent: () => ipcRenderer.invoke('project:recent'),
  activate: root => ipcRenderer.invoke('project:activate', root),
  open: () => ipcRenderer.invoke('project:open'),
  clone: url => ipcRenderer.invoke('project:clone', url),
  refresh: () => ipcRenderer.invoke('project:refresh'),
  pdf: language => ipcRenderer.invoke('project:pdf', language),
  figure: request => ipcRenderer.invoke('project:figure', request),
  select: request => ipcRenderer.invoke('review:select', request),
  comment: request => ipcRenderer.invoke('review:comment', request),
  removeComment: id => ipcRenderer.invoke('review:remove', id),
  align: (source, target) => ipcRenderer.invoke('review:align', source, target),
  build: language => ipcRenderer.invoke('project:build', language),
  pull: () => ipcRenderer.invoke('git:pull'),
  commit: (message, files) => ipcRenderer.invoke('git:commit', message, files),
  push: () => ipcRenderer.invoke('git:push'),
  diff: files => ipcRenderer.invoke('git:diff', files),
};
contextBridge.exposeInMainWorld('transplate', api);
