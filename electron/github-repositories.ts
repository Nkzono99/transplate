import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { GitHubRepositories, GitHubRepository } from '../src/shared/types';

const exec = promisify(execFile);
const fullName = /^[\w-]+\/[\w.-]+$/;

async function ghApi(args: string[]) {
  const { stdout } = await exec('gh', ['api', '--hostname', 'github.com', ...args], {
    windowsHide: true, encoding: 'utf8', timeout: 20_000, maxBuffer: 2 * 1024 * 1024,
    env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_DEBUG: '' },
  });
  return stdout;
}

export async function fetchGitHubRepositories(api = ghApi): Promise<GitHubRepositories> {
  try {
    const account = (await api(['user', '--jq', '.login'])).trim();
    if (!/^[\w-]+$/.test(account)) return { status: 'error' };
    const rows = await api(['user/repos?per_page=100&sort=pushed', '--paginate', '--jq', '.[] | [.full_name, .visibility] | @tsv']);
    const repositories = new Map<string, GitHubRepository>();
    for (const row of rows.split(/\r?\n/)) {
      const [name, visibility] = row.split('\t');
      if (fullName.test(name) && (visibility === 'public' || visibility === 'private' || visibility === 'internal')) {
        repositories.set(name.toLowerCase(), { name, visibility });
      }
    }
    return { status: 'ready', account, repositories: [...repositories.values()] };
  } catch (error) {
    const failure = error as { code?: unknown; stderr?: string };
    if (failure.code === 'ENOENT') return { status: 'missing' };
    if (/gh auth login|HTTP 401\b/i.test(failure.stderr ?? '')) return { status: 'signed-out' };
    return { status: 'error' };
  }
}

let loading: Promise<GitHubRepositories> | undefined;
export function githubRepositories() {
  return loading ??= fetchGitHubRepositories().finally(() => { loading = undefined; });
}

export function cloneTarget(request: unknown) {
  const invalid = 'GitHub のリポジトリを選ぶか、HTTPS または SSH URL を入力してください。';
  if (!request || typeof request !== 'object') throw new Error(invalid);
  if ('repository' in request && typeof request.repository === 'string' && fullName.test(request.repository)) {
    const name = request.repository.split('/')[1];
    validateFolderName(name);
    // GitHub HTTPS operations in this checkout can reuse the active gh account.
    return { name, url: `https://github.com/${request.repository}.git`, config: [
      '--config', 'credential.https://github.com.helper=',
      '--config', 'credential.https://github.com.helper=!gh auth git-credential',
    ] };
  }
  if ('url' in request && typeof request.url === 'string' && /^(?:https:\/\/github\.com\/|git@github\.com:)[\w.-]+\/[\w.-]+\/?$/.test(request.url)) {
    const name = request.url.replace(/\/$/, '').split('/').at(-1)!.replace(/\.git$/, '');
    validateFolderName(name);
    return { name, url: request.url, config: [] };
  }
  throw new Error(invalid);
}

function validateFolderName(name: string) {
  if (!name || name.endsWith('.') || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) {
    throw new Error('このリポジトリ名はクローン先のフォルダー名に使えません。');
  }
}
