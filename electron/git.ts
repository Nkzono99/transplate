import { execFile } from 'node:child_process';
import type { GitBranch, GitRevision, GitStatus, PullMode } from '../src/shared/types';
import { pullModes } from '../src/shared/types';
import { run } from './process';

const gitEnv = () => ({ ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' });
export const git = (root: string, args: string[]) => run('git', args, root, gitEnv());

export async function status(root: string): Promise<GitStatus> {
  try {
    const output = await git(root, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']);
    const records = output.split('\0');
    const result: GitStatus = { available: true, branch: '', ahead: 0, behind: 0, files: [] };
    for (let i = 0; i < records.length; i++) {
      const record = records[i];
      if (record.startsWith('# branch.head ')) result.branch = record.slice(14);
      else if (record.startsWith('# branch.upstream ')) result.upstream = record.slice(18);
      else if (record.startsWith('# branch.ab ')) { const m = /\+(\d+) -(\d+)/.exec(record); if (m) { result.ahead = +m[1]; result.behind = +m[2]; } }
      else if (record.startsWith('1 ') || record.startsWith('2 ')) {
        const count = record[0] === '1' ? 8 : 9;
        const parts = record.split(' ');
        result.files.push({ status: parts[1], path: parts.slice(count).join(' ') });
        if (record[0] === '2') i++;
      } else if (record.startsWith('? ')) result.files.push({ path: record.slice(2), status: '??' });
      else if (record.startsWith('u ')) result.files.push({ path: record.split(' ').slice(10).join(' '), status: 'UU' });
    }
    try {
      const remote = (await git(root, ['remote', 'get-url', 'origin'])).trim();
      result.remote = remote.replace(/(https?:\/\/)[^/@]+@/i, '$1');
    } catch { /* local repository */ }
    return result;
  } catch { return { available: false, branch: '', ahead: 0, behind: 0, files: [] }; }
}

export async function commit(root: string, message: string, files: string[]) {
  if (!message.trim()) throw new Error('コミットメッセージを入力してください。');
  if (message.length > 4000) throw new Error('コミットメッセージが長すぎます。');
  const current = await status(root);
  if (!current.available) throw new Error('Git リポジトリではありません。');
  if (current.files.some(f => f.status.includes('U'))) throw new Error('Git の競合を解消してからコミットしてください。');
  const changed = new Set(current.files.map(f => f.path));
  const selected = [...new Set(files)];
  if (!selected.length || selected.some(f => !changed.has(f))) throw new Error('変更ファイルを選び直してください。');
  // Literal pathspecs prevent filenames from becoming Git pathspec expressions.
  const paths = selected.map(f => `:(literal)${f}`);
  await git(root, ['add', '--', ...paths]);
  // --only leaves unrelated staged changes out of this commit.
  return git(root, ['commit', '--only', '-m', message.trim(), '--', ...paths]);
}

/**
 * Fast-forwards when possible. When local and remote histories have diverged, `ff` reports it so the user can
 * choose `merge` (always a merge commit) or `rebase`; either is aborted on conflict and leaves the branch unchanged.
 */
export async function pull(root: string, mode: PullMode = 'ff'): Promise<{ output: string; diverged?: { ahead: number; behind: number }; conflict?: { files: string[] } }> {
  if (!pullModes.includes(mode)) throw new Error('Pull の方法が正しくありません。');
  const current = await status(root);
  if (!current.available || !current.upstream) throw new Error('追跡先のある Git ブランチを開いてください。');
  if (current.files.length) throw new Error('変更をコミットしてから Pull してください。');
  let output = await git(root, ['fetch']);
  const [ahead, behind] = (await git(root, ['rev-list', '--left-right', '--count', 'HEAD...@{upstream}'])).trim().split(/\s+/).map(Number);
  if (!behind) return { output: output + 'Already up to date.\n' };
  if (!ahead) return { output: output + await git(root, ['merge', '--ff-only', '@{upstream}']) };
  if (mode === 'ff') return { output, diverged: { ahead, behind } };
  try {
    output += await git(root, mode === 'merge' ? ['merge', '--no-ff', '--no-edit', '@{upstream}'] : ['rebase', '@{upstream}']);
    return { output };
  } catch (error) {
    const files = (await git(root, ['diff', '--name-only', '--diff-filter=U']).catch(() => '')).split('\n').map(file => file.trim()).filter(Boolean);
    await git(root, [mode, '--abort']).catch(() => '');
    if (files.length) return { output: `${output}${(error as Error).message}\n`, conflict: { files } };
    throw new Error(`${mode === 'merge' ? 'マージ' : 'リベース'}できなかったため中止し、Pull 前の状態に戻しました。\n${(error as Error).message}`);
  }
}

export async function push(root: string) {
  const current = await status(root);
  if (!current.available || !current.remote) throw new Error('origin リモートが設定されていません。');
  if (!current.branch || current.branch === '(detached)') throw new Error('ブランチをチェックアウトしてください。');
  try {
    if (current.upstream) return await git(root, ['push']);
    return await git(root, ['push', '--set-upstream', 'origin', current.branch]);
  } catch (error) {
    const message = (error as Error).message;
    if (/non-fast-forward|\[rejected\]|fetch first/.test(message)) throw new Error(`リモートに新しいコミットがあるため Push できませんでした。未コミットの変更が残っていると先に取り込めません。残りの変更もコミットしてから、もう一度 Sync（F5）か Commit & Push を実行してください。\n${message}`);
    throw error;
  }
}

/**
 * Local branches and those only on origin, most recently committed first. A fetch also removes the local copies of
 * branches deleted on origin, when they hold nothing that was not pushed; the others stay, marked `gone`.
 */
export async function branches(root: string, fetch = false): Promise<GitBranch[]> {
  if (fetch && (await git(root, ['remote'])).split('\n').includes('origin')) {
    const before = new Map((await git(root, ['for-each-ref', '--format=%(refname)%00%(objectname)', 'refs/remotes/origin'])).split('\n').filter(Boolean).map(line => line.split('\0') as [string, string]));
    await git(root, ['fetch', '--prune', 'origin']);
    for (const line of (await git(root, ['for-each-ref', '--format=%(refname)%00%(HEAD)%00%(upstream)%00%(upstream:track,nobracket)', 'refs/heads'])).split('\n')) {
      const [ref, head, upstream, track] = line.split('\0');
      const last = before.get(upstream);
      if (track !== 'gone' || head === '*' || !last) continue;
      // Its tip was on origin, so deleting it loses nothing the remote did not have.
      if (await git(root, ['merge-base', '--is-ancestor', ref, last]).then(() => true, () => false)) await git(root, ['branch', '-D', ref.slice(11)]);
    }
  }
  const output = await git(root, ['for-each-ref', '--sort=-committerdate', '--format=%(refname)%00%(HEAD)%00%(committerdate:unix)%00%(upstream:track,nobracket)%00%(contents:subject)', 'refs/heads', 'refs/remotes/origin']);
  const all: GitBranch[] = [];
  for (const line of output.split('\n')) {
    const [ref, head, date, track, subject] = line.split('\0');
    if (subject === undefined) continue;
    const remote = ref.startsWith('refs/remotes/origin/');
    if (ref === 'refs/remotes/origin/HEAD' || (!remote && !ref.startsWith('refs/heads/'))) continue;
    all.push({ name: ref.slice(remote ? 20 : 11), current: head === '*', remote, ...(track === 'gone' ? { gone: true } : {}), subject, date: Number(date) * 1000 });
  }
  const local = new Set(all.filter(branch => !branch.remote).map(branch => branch.name));
  return all.filter(branch => !branch.remote || !local.has(branch.name));
}

/** Review comments are uncommitted edits of tracked files; they must not move to another branch unnoticed. */
export async function switchBranch(root: string, name: string) {
  const current = await status(root);
  if (!current.available) throw new Error('Git リポジトリではありません。');
  if (current.files.some(file => file.status !== '??')) throw new Error('未コミットの変更があります。コメントなどをコミット（Sync）してからブランチを切り替えてください。');
  const target = (await branches(root)).find(branch => branch.name === name);
  if (!target) throw new Error(`ブランチが見つかりません: ${name}`);
  if (target.current) return '';
  return git(root, target.remote ? ['switch', '--track', `origin/${name}`] : ['switch', '--no-guess', name]);
}

/** Tags, newest first, then the last commits of the branch: what the preview can show changes against. */
export async function revisions(root: string): Promise<GitRevision[]> {
  const result: GitRevision[] = [];
  const tags = await git(root, ['for-each-ref', '--sort=-creatordate', '--count=100', '--format=%(refname:short)%00%(objectname)%00%(*objectname)%00%(creatordate:unix)%00%(contents:subject)', 'refs/tags']).catch(() => '');
  for (const line of tags.split('\n')) {
    const [name, object, peeled, date, subject] = line.split('\0');
    if (subject === undefined || !name) continue;
    result.push({ kind: 'tag', name, sha: peeled || object, subject, date: Number(date) * 1000 });
  }
  const commits = await git(root, ['log', '-n', '60', '--format=%H%x00%ct%x00%s', 'HEAD']).catch(() => '');
  for (const line of commits.split('\n')) {
    const [sha, date, subject] = line.split('\0');
    if (subject === undefined || !/^[0-9a-f]{40}$/.test(sha)) continue;
    result.push({ kind: 'commit', name: sha.slice(0, 7), sha, subject, date: Number(date) * 1000 });
  }
  return result;
}

/** A file of the project as it was at a commit; `file` is relative to the project folder, which may sit inside the repository. */
export function fileAt(root: string, sha: string, file: string): Promise<string> {
  if (!/^[0-9a-f]{40}$/.test(sha)) return Promise.reject(new Error('比較するコミットが正しくありません。'));
  return new Promise((resolve, reject) => {
    execFile('git', ['cat-file', 'blob', `${sha}:./${file}`], { cwd: root, env: gitEnv(), encoding: 'buffer', maxBuffer: 64_000_000, windowsHide: true }, (error, stdout) => {
      if (error) reject(new Error(`${file} は ${sha.slice(0, 7)} にありません。`));
      else resolve(new TextDecoder().decode(stdout));
    });
  });
}
