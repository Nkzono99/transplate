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
  closeCommentWindow: () => ipcRenderer.invoke('comment-window:close'),
  focusReviewWindow: target => ipcRenderer.invoke('comment-window:focus', target),
  pinCommentWindow: pinned => ipcRenderer.invoke('comment-window:pin', pinned),
  onCommentWindowClosed: listener => {
    const handler = () => listener();
    ipcRenderer.on('comment-window:closed', handler);
    return () => ipcRenderer.removeListener('comment-window:closed', handler);
  },
  initial: () => ipcRenderer.invoke('project:initial'),
  recent: () => ipcRenderer.invoke('project:recent'),
  activate: root => ipcRenderer.invoke('project:activate', root),
  open: () => ipcRenderer.invoke('project:open'),
  githubRepositories: () => ipcRenderer.invoke('project:github-repositories'),
  clone: request => ipcRenderer.invoke('project:clone', request),
  refresh: () => ipcRenderer.invoke('project:refresh'),
  pdf: language => ipcRenderer.invoke('project:pdf', language),
  figure: request => ipcRenderer.invoke('project:figure', request),
  select: request => ipcRenderer.invoke('review:select', request),
  comment: request => ipcRenderer.invoke('review:comment', request),
  removeComment: id => ipcRenderer.invoke('review:remove', id),
  updateComment: (id, body) => ipcRenderer.invoke('review:update', id, body),
  build: language => ipcRenderer.invoke('project:build', language),
  pull: (mode?: string) => ipcRenderer.invoke('git:pull', mode),
  reapplyComments: () => ipcRenderer.invoke('git:reapply'),
  commit: (message, files) => ipcRenderer.invoke('git:commit', message, files),
  push: () => ipcRenderer.invoke('git:push'),
  diff: files => ipcRenderer.invoke('git:diff', files),
  branches: fetch => ipcRenderer.invoke('git:branches', fetch === true),
  revisions: () => ipcRenderer.invoke('git:revisions'),
  baseline: sha => ipcRenderer.invoke('git:baseline', sha),
  switchBranch: name => ipcRenderer.invoke('git:switch', name),
};
contextBridge.exposeInMainWorld('transplate', api);
