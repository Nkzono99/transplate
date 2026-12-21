/** GitHub REST calls the browser version needs. The token stays in this device's storage. */
const tokenKey = 'transplate.githubToken';
export const token = () => localStorage.getItem(tokenKey) ?? '';
export const setToken = (value: string) => value ? localStorage.setItem(tokenKey, value.trim()) : localStorage.removeItem(tokenKey);

export class GitHubError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

/** Tests point this at a fake GitHub on the app's own origin; only a local preview honours it. */
const fakeApi = '/__github';
const api = () => ['127.0.0.1', 'localhost'].includes(location.hostname) && localStorage.getItem('transplate.githubApi') === fakeApi ? fakeApi : 'https://api.github.com';
type RequestOptions = RequestInit & { raw?: boolean; token?: string };
async function request(path: string, { raw, token: given, ...init }: RequestOptions = {}): Promise<Response> {
  const auth = given ?? token();
  if (!auth) throw new GitHubError('GitHub のトークンを設定してください。', 401);
  let response: Response;
  try {
    response = await fetch(`${api()}${path}`, {
      ...init,
      cache: 'no-store',
      headers: {
        Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
        Authorization: `Bearer ${auth}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
    });
  } catch { throw new GitHubError('GitHub に接続できません。電波のある場所で、もう一度お試しください。', 0); }
  if (!response.ok) {
    const detail = await response.json().catch(() => ({})) as { message?: string };
    const message = response.status === 401 ? 'GitHub のトークンが無効です。設定し直してください。'
      : response.status === 403 || response.status === 404 ? 'リポジトリにアクセスできません。トークンの権限（Contents の読み書き）を確認してください。'
      : `GitHub がエラーを返しました（${response.status}）: ${detail.message ?? ''}`;
    throw new GitHubError(message, response.status);
  }
  return response;
}
const json = async <T,>(path: string, init?: RequestOptions) => (await request(path, init)).json() as Promise<T>;
const repoPath = (owner: string, repo: string) => `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

/** The account the token belongs to; a token to check can be given before it is stored. */
export async function account(given?: string) { return (await json<{ login: string }>('/user', { token: given })).login; }
export async function repositories() {
  const result: { full_name: string; private: boolean; visibility?: string }[] = [];
  for (let page = 1; page <= 5; page++) {
    const batch = await json<typeof result>(`/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member&page=${page}`);
    result.push(...batch);
    if (batch.length < 100) break;
  }
  return result;
}
export async function defaultBranch(owner: string, repo: string) { return (await json<{ default_branch: string }>(repoPath(owner, repo))).default_branch; }
export async function branches(owner: string, repo: string) {
  const result: { name: string }[] = [];
  for (let page = 1; page <= 5; page++) {
    const batch = await json<typeof result>(`${repoPath(owner, repo)}/branches?per_page=100&page=${page}`);
    result.push(...batch);
    if (batch.length < 100) break;
  }
  return result.map(branch => branch.name);
}
export async function tags(owner: string, repo: string) {
  return json<{ name: string; commit: { sha: string } }[]>(`${repoPath(owner, repo)}/tags?per_page=100`);
}
export async function commits(owner: string, repo: string, branch: string) {
  return json<{ sha: string; commit: { message: string; committer?: { date?: string } } }[]>(`${repoPath(owner, repo)}/commits?sha=${encodeURIComponent(branch)}&per_page=60`);
}
export async function head(owner: string, repo: string, branch: string) {
  return (await json<{ object: { sha: string } }>(`${repoPath(owner, repo)}/git/ref/heads/${encodeURIComponent(branch)}`)).object.sha;
}
export async function commitTree(owner: string, repo: string, commit: string) {
  return (await json<{ tree: { sha: string } }>(`${repoPath(owner, repo)}/git/commits/${commit}`)).tree.sha;
}
export interface TreeEntry { path: string; mode: string; type: 'blob' | 'tree' | 'commit'; sha: string; size?: number }
export async function tree(owner: string, repo: string, sha: string) {
  const result = await json<{ tree: TreeEntry[]; truncated: boolean }>(`${repoPath(owner, repo)}/git/trees/${sha}?recursive=1`);
  if (result.truncated) throw new GitHubError('リポジトリのファイルが多すぎて取得できません。', 0);
  return result.tree.filter(entry => entry.type === 'blob');
}
export async function blob(owner: string, repo: string, sha: string) {
  return new Uint8Array(await (await request(`${repoPath(owner, repo)}/git/blobs/${sha}`, { raw: true })).arrayBuffer());
}
function base64(data: Uint8Array) {
  let binary = '';
  for (let i = 0; i < data.length; i += 0x8000) binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(binary);
}
export async function createBlob(owner: string, repo: string, data: Uint8Array) {
  return (await json<{ sha: string }>(`${repoPath(owner, repo)}/git/blobs`, { method: 'POST', body: JSON.stringify({ content: base64(data), encoding: 'base64' }) })).sha;
}
export async function createTree(owner: string, repo: string, base: string, entries: { path: string; mode: string; type: 'blob'; sha: string | null }[]) {
  return (await json<{ sha: string }>(`${repoPath(owner, repo)}/git/trees`, { method: 'POST', body: JSON.stringify({ base_tree: base, tree: entries }) })).sha;
}
export async function createCommit(owner: string, repo: string, message: string, tree: string, parent: string) {
  return (await json<{ sha: string }>(`${repoPath(owner, repo)}/git/commits`, { method: 'POST', body: JSON.stringify({ message, tree, parents: [parent] }) })).sha;
}
/** A fast-forward only; GitHub refuses it with 422 when someone pushed in between. */
export async function updateBranch(owner: string, repo: string, branch: string, sha: string) {
  await json(`${repoPath(owner, repo)}/git/refs/heads/${encodeURIComponent(branch)}`, { method: 'PATCH', body: JSON.stringify({ sha, force: false }) });
}
