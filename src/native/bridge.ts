import { invoke, isTauri } from '@tauri-apps/api/core';
import type { DesktopAPI, Project, RecentProject, UpdateState } from '../shared/types';

if (isTauri()) {
  const worker = new Worker(new URL('./analysis.worker.ts', import.meta.url), { type: 'module' });
  let sequence = 0;
  const pending = new Map<number, { resolve(value: any): void; reject(error: Error): void }>();
  worker.onerror = event => {
    for (const promise of pending.values()) promise.reject(new Error(event.message || '原稿解析を開始できませんでした。'));
    pending.clear();
  };
  worker.onmessage = async ({ data }) => {
    if (data.native) {
      try {
        const binary = data.operation === 'read' && !data.args[1];
        let result = binary
          ? new Uint8Array(await invoke<ArrayBuffer>('native_read_binary', { file: data.args[0] }))
          : await invoke<any>('native_request', { operation: data.operation, args: data.args });
        worker.postMessage({ nativeResult: data.native, result }, result instanceof Uint8Array ? [result.buffer] : []);
      } catch (error: any) {
        const detail = typeof error === 'object' ? error : { message: String(error) };
        worker.postMessage({ nativeResult: data.native, error: detail });
      } return;
    }
    const promise = pending.get(data.id); pending.delete(data.id);
    if (data.error) promise?.reject(new Error(data.error.message)); else promise?.resolve(data.result);
  };
  const call = (method: string, ...args: unknown[]): Promise<any> => new Promise((resolve, reject) => {
    const id = ++sequence; pending.set(id, { resolve, reject }); worker.postMessage({ id, method, args });
  });
  const boot = invoke<{ home: string; environment: Record<string, string>; root?: string; version: string }>('bootstrap')
    .then(async value => { await call('initialize', value); return value; });
  const openRoot = async (root: string): Promise<Project> => {
    await boot;
    const project: Project = await call('open', root);
    await invoke('remember', { root: project.root, title: project.title }); return project;
  };
  let initial: Promise<Project | null> | undefined;
  const state = async (): Promise<UpdateState> => ({ version: (await boot).version, background: false, phase: 'unsupported', message: 'Tauri 比較版です。自動更新は通常の配布版を利用してください。' });
  const api: DesktopAPI = {
    updates: state, updateBackground: state, checkUpdate: async () => {}, downloadUpdate: async () => {}, installUpdate: async () => {},
    onUpdate: () => () => {}, onUpdateSettings: () => () => {},
    initial: () => initial ??= boot.then(value => value.root ? openRoot(value.root).catch(() => null) : null),
    recent: () => invoke<RecentProject[]>('recent'),
    activate: async root => { await invoke('authorize_recent', { root }); return openRoot(root); },
    open: async () => { const root = await invoke<string | null>('choose_folder'); return root ? openRoot(root) : null; },
    clone: async url => { const root = await invoke<string | null>('clone_project', { url }); return root ? openRoot(root) : null; },
    refresh: () => call('refresh'), pdf: language => call('pdf', language), figure: request => call('figure', request),
    select: request => call('select', request), comment: request => call('comment', request), removeComment: id => call('removeComment', id),
    align: (source, target) => call('align', source, target), build: language => call('build', language),
    pull: () => call('pull'), commit: (message, files) => call('commit', message, files), push: () => call('push'), diff: files => call('diff', files),
  };
  window.transplate = api;
}
