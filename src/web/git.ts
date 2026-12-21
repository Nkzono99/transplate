import { merge } from 'node-diff3';
import type { GitBranch, GitRevision, GitStatus, PullMode } from '../shared/types';
import * as github from './github';
import { saveFiles, type CheckoutMeta, type FileRecord } from './store';
import { equal, workingCopy, type WorkingCopy } from './vfs';
import { mergeAlignments, reapplyComments } from '../../electron/reapply';

/**
 * Git for the browser version, in place of electron/git.ts. Commits go straight to GitHub, so nothing is ever
 * ahead; remote changes are brought in under local edits by a three-way merge of each file, as a rebase would.
 * A conflict leaves everything as it was.
 */
const largest = 60_000_000;
const text = new TextDecoder('utf-8', { fatal: true });

async function download(owner: string, repo: string, entries: github.TreeEntry[], onProgress?: (done: number, total: number) => void) {
  const result = new Map<string, Uint8Array | undefined>();
  let next = 0, done = 0;
  async function worker() {
    while (next < entries.length) {
      const entry = entries[next++];
      result.set(entry.path, (entry.size ?? 0) > largest ? undefined : await github.blob(owner, repo, entry.sha));
      onProgress?.(++done, entries.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, entries.length) }, worker));
  return result;
}

export function rootOf(owner: string, repo: string) { return `/github/${owner}/${repo}`; }

/** Downloads a branch for offline use. */
export async function clone(owner: string, repo: string, onProgress?: (done: number, total: number) => void): Promise<CheckoutMeta> {
  const branch = await github.defaultBranch(owner, repo);
  const commit = await github.head(owner, repo, branch), tree = await github.commitTree(owner, repo, commit);
  const entries = await github.tree(owner, repo, tree);
  const data = await download(owner, repo, entries, onProgress);
  const meta: CheckoutMeta = { root: rootOf(owner, repo), owner, repo, branch, commit, tree, remoteHead: commit, title: repo, lastOpened: Date.now(), fetchedAt: Date.now() };
  await saveFiles(meta.root, entries.map(entry => [entry.path, { base: data.get(entry.path), baseSha: entry.sha }]), meta);
  return meta;
}

/** Local edits merged onto the remote version of a file; undefined when they conflict. */
export function mergeFile(base: Uint8Array | undefined, local: Uint8Array, remote: Uint8Array) {
  if (equal(local, remote)) return remote;
  if (!base) return;
  try {
    const lines = (data: Uint8Array) => text.decode(data).split(/(?<=\n)/);
    const merged = merge(lines(local), lines(base), lines(remote), { excludeFalseConflicts: true });
    return merged.conflict ? undefined : new TextEncoder().encode(merged.result.join(''));
  } catch { return; }
}

/**
 * Brings the branch's remote head into the working copy. With `reapply`, files whose lines conflict get the
 * remote version with this device's review comments put back, as the desktop version offers after a conflict.
 */
async function integrate(copy: WorkingCopy, reapply = false) {
  const { owner, repo, branch, root } = copy.meta;
  const remote = await github.head(owner, repo, branch).catch(async error => {
    if (error instanceof github.GitHubError && error.status === 404 && !(await github.branches(owner, repo)).includes(branch)) throw new Error(`開いているブランチ ${branch} は GitHub で削除されています。左上のメニューから別のブランチに切り替えてください。`);
    throw error;
  });
  if (remote === copy.meta.commit) {
    copy.meta = { ...copy.meta, remoteHead: remote, fetchedAt: Date.now() };
    await saveFiles(root, [], copy.meta);
    return { output: 'Already up to date.\n', changed: [] as string[], conflicts: [] as string[], approximate: [] as string[] };
  }
  const tree = await github.commitTree(owner, repo, remote);
  const entries = await github.tree(owner, repo, tree);
  const incoming = entries.filter(entry => copy.files.get(entry.path)?.baseSha !== entry.sha);
  const data = await download(owner, repo, incoming);
  const updates = new Map<string, FileRecord | undefined>(), conflicts: string[] = [], approximate: string[] = [];
  for (const entry of incoming) {
    const record = copy.files.get(entry.path), remoteData = data.get(entry.path);
    const next: FileRecord = { base: remoteData, baseSha: entry.sha };
    if (record?.work !== undefined) {
      let merged = record.work && remoteData ? mergeFile(record.base, record.work, remoteData) : undefined;
      if (!merged && reapply && record.work && remoteData && record.base) {
        const [base, local, remote] = [record.base, record.work, remoteData].map(bytes => new TextDecoder().decode(bytes));
        const content = /(^|\/)alignment\.json$/.test(entry.path) ? mergeAlignments(local, remote) : (() => {
          const result = reapplyComments(base, local, remote, entry.path, 'ja');
          if (result) approximate.push(...result.approximate);
          return result?.content;
        })();
        if (content !== undefined) merged = new TextEncoder().encode(content);
      }
      if (!merged) { conflicts.push(entry.path); continue; }
      if (!equal(merged, remoteData!)) { next.work = merged; next.modified = Date.now(); }
    }
    updates.set(entry.path, next);
  }
  const present = new Set(entries.map(entry => entry.path));
  for (const [path, record] of copy.files) {
    if (!record.baseSha || present.has(path)) continue;
    if (record.work) conflicts.push(path);
    else updates.set(path, undefined);
  }
  if (conflicts.length) return { output: '', changed: [], conflicts, approximate };
  copy.meta = { ...copy.meta, commit: remote, tree, remoteHead: remote, fetchedAt: Date.now() };
  for (const [path, record] of updates) record ? copy.files.set(path, record) : copy.files.delete(path);
  await saveFiles(root, updates, copy.meta);
  return { output: `Updated to ${remote.slice(0, 7)}: ${updates.size} files\n`, changed: [...updates.keys()], conflicts, approximate };
}

export async function status(root: string): Promise<GitStatus> {
  const copy = workingCopy(root), { owner, repo, branch, commit, remoteHead } = copy.meta;
  return { available: true, branch, upstream: `origin/${branch}`, remote: `https://github.com/${owner}/${repo}`, ahead: 0, behind: remoteHead && remoteHead !== commit ? 1 : 0, files: copy.changes() };
}

const conflictMessage = (files: string[]) => `リモートの変更と競合したため取り込みを中止し、元の状態に戻しました。競合したファイル: ${files.slice(0, 5).join(', ')}`;

export async function pull(root: string, _mode?: PullMode): Promise<{ output: string; diverged?: { ahead: number; behind: number }; conflict?: { files: string[] } }> {
  const result = await integrate(workingCopy(root));
  return result.conflicts.length ? { output: `${conflictMessage(result.conflicts)}\n`, conflict: { files: result.conflicts } } : { output: result.output };
}

/** The remote version with this device's comments put back, for files that conflict. */
export async function reapply(root: string) {
  const result = await integrate(workingCopy(root), true);
  if (result.conflicts.length) throw new Error(`コメント以外の変更が競合しているため付け直せません: ${result.conflicts.slice(0, 5).join(', ')}。PC の Git クライアントで解消してください。`);
  return { output: result.output, approximate: result.approximate };
}

export async function commit(root: string, message: string, files: string[], retried = false): Promise<string> {
  if (!message.trim()) throw new Error('コミットメッセージを入力してください。');
  if (message.length > 4000) throw new Error('コミットメッセージが長すぎます。');
  const copy = workingCopy(root);
  const selected = [...new Set(files)];
  const changed = new Set(copy.changes().map(change => change.path));
  if (!selected.length || selected.some(file => !changed.has(file))) throw new Error('変更ファイルを選び直してください。');
  // Commit on top of the remote head, as Sync's rebase does.
  const integrated = await integrate(copy);
  if (integrated.conflicts.length) throw new Error(`${conflictMessage(integrated.conflicts)}。Sync を実行すると、コメントを付け直して取り込めます。`);
  const { owner, repo, branch } = copy.meta;
  const entries = await Promise.all(selected.map(async path => {
    const work = copy.files.get(path)?.work;
    return { path, mode: '100644', type: 'blob' as const, sha: work ? await github.createBlob(owner, repo, work) : null };
  }));
  const tree = await github.createTree(owner, repo, copy.meta.tree, entries);
  const sha = await github.createCommit(owner, repo, message.trim(), tree, copy.meta.commit);
  try { await github.updateBranch(owner, repo, branch, sha); }
  catch (error) {
    // Someone pushed between the merge and the update: take their commit in and try once more.
    if (error instanceof github.GitHubError && error.status === 422 && !retried) return commit(root, message, files, true);
    throw error;
  }
  const updates = new Map<string, FileRecord | undefined>();
  for (const entry of entries) {
    const record = copy.files.get(entry.path)!;
    updates.set(entry.path, entry.sha ? { base: record.work!, baseSha: entry.sha } : undefined);
  }
  copy.meta = { ...copy.meta, commit: sha, tree, remoteHead: sha, fetchedAt: Date.now() };
  for (const [path, record] of updates) record ? copy.files.set(path, record) : copy.files.delete(path);
  await saveFiles(root, updates, copy.meta);
  return `[${branch} ${sha.slice(0, 7)}] ${message.trim()}\n ${entries.length} file(s) changed\n`;
}

/** Commits are already on GitHub. */
export async function push(_root: string) { return 'Everything up-to-date\n'; }
export async function git(): Promise<string> { throw new Error('ブラウザ版では git コマンドを使えません。'); }

/** Branches on GitHub; without `fetch`, only the one on this device, which needs no network. */
export async function branches(root: string, fetch = false): Promise<GitBranch[]> {
  const { owner, repo, branch } = workingCopy(root).meta;
  const names = fetch ? await github.branches(owner, repo) : [branch];
  // The branch open here may have been deleted on GitHub; it stays listed so the reader can see where they are.
  return [...names.map(name => ({ name, current: name === branch, remote: false })), ...(names.includes(branch) ? [] : [{ name: branch, current: true, remote: false, gone: true }])];
}

/** Downloads the other branch's files in place of this one's; as on the desktop, uncommitted edits must be synced first. */
export async function switchBranch(root: string, name: string) {
  const copy = workingCopy(root), previous = copy.meta;
  if (name === previous.branch) return '';
  if (copy.changes().some(change => change.status !== '??')) throw new Error('未コミットの変更があります。コメントなどをコミット（Sync）してからブランチを切り替えてください。');
  if (!(await github.branches(previous.owner, previous.repo)).includes(name)) throw new Error(`ブランチが見つかりません: ${name}`);
  copy.meta = { ...previous, branch: name };
  try {
    const result = await integrate(copy);
    if (result.conflicts.length) throw new Error(`切り替え先にも同じ名前のファイルがあるため切り替えられません: ${result.conflicts.slice(0, 5).join(', ')}`);
    return result.output;
  } catch (error) { copy.meta = previous; throw error; }
}

/** Tags and the branch's recent commits on GitHub. */
export async function revisions(root: string): Promise<GitRevision[]> {
  const { owner, repo, branch } = workingCopy(root).meta;
  const [tags, commits] = await Promise.all([github.tags(owner, repo), github.commits(owner, repo, branch)]);
  return [
    ...tags.map(tag => ({ kind: 'tag' as const, name: tag.name, sha: tag.commit.sha, subject: '' })),
    ...commits.map(item => ({ kind: 'commit' as const, name: item.sha.slice(0, 7), sha: item.sha, subject: item.commit.message.split('\n')[0], date: Date.parse(item.commit.committer?.date ?? '') || undefined })),
  ];
}

/** Each commit's file list is fetched once; a file this device already has in that version is not downloaded again. */
const snapshots = new Map<string, Promise<Map<string, string>>>();
export async function fileAt(root: string, sha: string, file: string): Promise<string> {
  const copy = workingCopy(root), { owner, repo } = copy.meta, key = `${owner}/${repo}@${sha}`;
  let snapshot = snapshots.get(key);
  if (!snapshot) {
    snapshot = github.commitTree(owner, repo, sha).then(tree => github.tree(owner, repo, tree)).then(entries => new Map(entries.map(entry => [entry.path, entry.sha])));
    snapshots.set(key, snapshot);
    snapshot.catch(() => snapshots.delete(key));
  }
  const blob = (await snapshot).get(file);
  if (!blob) throw new Error(`${file} は ${sha.slice(0, 7)} にありません。`);
  const local = [...copy.files.values()].find(record => record.baseSha === blob && record.base);
  return new TextDecoder().decode(local?.base ?? await github.blob(owner, repo, blob));
}
