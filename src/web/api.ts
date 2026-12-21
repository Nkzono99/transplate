import { ProjectService } from '../../electron/project';
import type { CloneRequest, DesktopAPI, GitHubRepositories, Project, UpdateState } from '../shared/types';
import * as github from './github';
import { clone, reapply, rootOf } from './git';
import { checkout, checkouts, loadFiles, saveCheckout } from './store';
import { mount, workingCopy, WorkingCopy } from './vfs';
import { diffPatch } from 'node-diff3';

/** The DesktopAPI of the iPad/browser version: projects are GitHub repositories kept on the device. */
const service = new ProjectService();
const lastKey = 'transplate.webProject';
const version = import.meta.env.VITE_APP_VERSION ?? '';
let update: UpdateState = { version, background: false, phase: 'unsupported', offlineReady: false };
const updateListeners = new Set<(state: UpdateState) => void>();
function emitUpdate() { for (const listener of updateListeners) listener(update); }
/** The service worker has cached a new version; it is used once the page loads again. */
export function updateReady(availableVersion?: string) {
  update = { ...update, phase: 'downloaded', availableVersion, offlineReady: true };
  emitUpdate();
}
/** The service worker is active, so the app itself can open offline. */
export function setOfflineReady(ready: boolean) {
  if (update.offlineReady === ready) return;
  update = { ...update, offlineReady: ready };
  emitUpdate();
}
const noop = () => () => {};

async function activate(root: string): Promise<Project> {
  const meta = await checkout(root);
  if (!meta) throw new Error('この端末に保存されていないリポジトリです。GitHub から開き直してください。');
  mount(new WorkingCopy({ ...meta, lastOpened: Date.now() }, await loadFiles(root)));
  const project = await service.open(root);
  await saveCheckout({ ...meta, lastOpened: Date.now(), title: project.title });
  localStorage.setItem(lastKey, root);
  return project;
}

function repositoryOf(request: CloneRequest) {
  const text = 'repository' in request ? request.repository : request.url;
  const match = /(?:github\.com[/:])?([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(text.trim());
  if (!match) throw new Error('owner/name の形か、GitHub の URL を入力してください。');
  return { owner: match[1], repo: match[2] };
}

const decode = (data?: Uint8Array) => data ? new TextDecoder().decode(data) : '';

export const webApi: DesktopAPI = {
  platform: 'web',
  // A token is stored only after GitHub accepts it; an empty one removes it from this device.
  async githubToken(value) {
    const given = value.trim();
    if (given) await github.account(given);
    github.setToken(given);
  },
  updates: async () => update,
  updateBackground: async () => update,
  checkUpdate: async () => {},
  downloadUpdate: async () => {},
  installUpdate: async () => { location.reload(); },
  onUpdate: listener => { updateListeners.add(listener); return () => { updateListeners.delete(listener); }; },
  onUpdateSettings: noop,
  closeCommentWindow: async () => {},
  focusReviewWindow: async () => {},
  pinCommentWindow: async () => {},
  onCommentWindowClosed: noop,
  async initial() {
    const root = localStorage.getItem(lastKey);
    return root && await checkout(root) ? activate(root) : null;
  },
  async recent() {
    return (await checkouts()).sort((a, b) => b.lastOpened - a.lastOpened).map(meta => ({ root: meta.root, title: meta.title, lastOpened: meta.lastOpened }));
  },
  activate,
  open: async () => null,
  async githubRepositories(): Promise<GitHubRepositories> {
    if (!github.token()) return { status: 'signed-out' };
    try {
      const [login, repositories] = await Promise.all([github.account(), github.repositories()]);
      return { status: 'ready', account: login, repositories: repositories.map(repo => ({ name: repo.full_name, visibility: repo.visibility === 'internal' ? 'internal' : repo.private ? 'private' : 'public' })) };
    } catch (error) {
      return { status: error instanceof github.GitHubError && error.status === 401 ? 'signed-out' : 'error' };
    }
  },
  async clone(request) {
    const { owner, repo } = repositoryOf(request);
    // A repository already on this device is opened as it is; Sync brings it up to date.
    if (!await checkout(rootOf(owner, repo))) await clone(owner, repo);
    return activate(rootOf(owner, repo));
  },
  refresh: () => service.refresh(),
  pdf: language => service.pdf(language),
  figure: request => service.figure(request),
  select: request => service.select(request),
  comment: request => service.comment(request),
  removeComment: id => service.removeComment(id),
  updateComment: (id, body) => service.updateComment(id, body),
  build: async () => { throw new Error('iPad・ブラウザ版では TeX をビルドできません。PC でビルドした PDF をリポジトリに含めると表示できます。'); },
  pull: mode => service.pull(mode),
  async reapplyComments() {
    const result = await reapply(workingCopy().meta.root);
    return { project: await service.refresh(), ...result };
  },
  commit: (message, files) => service.commit(message, files),
  branches: fetch => service.branches(fetch),
  switchBranch: name => service.switchBranch(name),
  push: () => service.push(),
  revisions: () => service.revisions(),
  baseline: sha => service.baseline(sha),
  async diff(files) {
    const copy = workingCopy();
    return files.map(path => {
      const record = copy.files.get(path);
      const lines = (data?: Uint8Array) => decode(data).split('\n');
      const patch = diffPatch(lines(record?.base), lines(record?.work ?? undefined));
      return [`--- a/${path}`, `+++ b/${path}`, ...patch.flatMap(hunk => [
        `@@ -${hunk.buffer1.offset + 1},${hunk.buffer1.length} +${hunk.buffer2.offset + 1},${hunk.buffer2.length} @@`,
        ...hunk.buffer1.chunk.map(line => `-${line}`), ...hunk.buffer2.chunk.map(line => `+${line}`),
      ])].join('\n');
    }).join('\n').slice(0, 200000);
  },
};
