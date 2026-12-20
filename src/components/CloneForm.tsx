import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, KeyRound, RefreshCw } from 'lucide-react';
import type { CloneRequest, DesktopAPI, GitHubRepositories } from '../shared/types';

const loadingMessages = {
  missing: 'GitHub CLI が見つかりません。URL を入力してクローンできます。',
  'signed-out': '一覧を使うには、ターミナルで gh auth login を実行してください。',
  error: 'GitHub の一覧を取得できませんでした。接続を確認するか、URL を入力してください。',
};
const visibleLimit = 100;

export function CloneForm({ api, busy, url, onURLChange, onClone }: {
  api: DesktopAPI; busy: boolean; url: string; onURLChange(url: string): void; onClone(request: CloneRequest): void;
}) {
  const [result, setResult] = useState<GitHubRepositories | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState('');
  const web = api.platform === 'web';
  const [token, setToken] = useState('');
  const [tokenError, setTokenError] = useState('');
  const [editingToken, setEditingToken] = useState(false);

  useEffect(() => {
    let active = true;
    void api.githubRepositories().then(repositories => {
      if (active) setResult(repositories);
    }, () => {
      if (active) setResult({ status: 'error' });
    });
    return () => { active = false; };
  }, [api, attempt]);

  const matches = useMemo(() => {
    const text = query.trim().toLowerCase();
    return result?.status === 'ready' ? result.repositories.filter(repo => repo.name.toLowerCase().includes(text)) : [];
  }, [query, result]);
  // The list always shows a repository as chosen (React highlights the first one when none matches),
  // so the chosen one follows what is shown: picking the highlighted one again fires no change.
  const chosen = matches.some(repo => repo.name === selected) ? selected : matches[0]?.name ?? '';
  const request: CloneRequest | undefined = url.trim() ? { url: url.trim() } : chosen ? { repository: chosen } : undefined;

  // The browser version reaches GitHub with a personal access token kept on this device.
  if (web && (result?.status === 'signed-out' || editingToken)) return <form className="clone-form" onSubmit={async event => {
    event.preventDefault();
    if (!token.trim()) return;
    setTokenError('');
    try { await api.githubToken!(token.trim()); setToken(''); setEditingToken(false); setResult(null); setAttempt(value => value + 1); }
    catch (error) { setTokenError((error as Error).message); }
  }}>
    <p className="muted">GitHub の個人用アクセストークン（fine-grained）を入力してください。対象のリポジトリに <strong>Contents の読み書き</strong>を許可したものを使います。トークンはこの端末にだけ保存します。</p>
    <label>アクセストークン<input type="password" autoComplete="off" value={token} placeholder="github_pat_…" onChange={event => setToken(event.target.value)} /></label>
    {tokenError && <p role="alert" className="setting-error">{tokenError}</p>}
    <p className="small muted">github.com → Settings → Developer settings → Personal access tokens → Fine-grained tokens で作成できます。</p>
    <button className="button-dark full" type="submit" disabled={!token.trim() || busy}><KeyRound size={15} />保存して一覧を読み込む</button>
    {editingToken && <button type="button" className="quiet" onClick={() => setEditingToken(false)}>やめる</button>}
    {editingToken && <button type="button" className="quiet" disabled={busy} onClick={async () => {
      if (!confirm('この端末に保存した GitHub のトークンを削除しますか？')) return;
      await api.githubToken!(''); setToken(''); setTokenError(''); setEditingToken(false); setResult(null); setAttempt(value => value + 1);
    }}>トークンをこの端末から削除</button>}
  </form>;

  return <form className="clone-form" onSubmit={event => {
    event.preventDefault();
    if (request && !busy) onClone(request);
  }}>
    <p className="muted">{web ? 'リポジトリを選ぶと、この端末に保存して開きます。電波のない場所でも読んだりコメントしたりできます。' : 'paperops のリポジトリを選ぶか、URL を入力してください。'}</p>
    <div className="clone-repo-picker">
      <div className="clone-repo-heading">
        <span>{result?.status === 'ready' ? `@${result.account} のリポジトリ` : 'GitHub のリポジトリ'}</span>
        <button type="button" className="icon-button" aria-label="リポジトリ一覧を更新" title="一覧を更新" disabled={!result || busy} onClick={() => {
          setSelected(''); setResult(null); setAttempt(value => value + 1);
        }}><RefreshCw size={14} /></button>
      </div>
      {!result ? <p role="status" className="small muted">一覧を読み込み中…</p>
        : result.status !== 'ready' ? <p role="status" className="small muted">{loadingMessages[result.status]}</p>
        : result.repositories.length ? <>
          <input type="search" aria-label="リポジトリを検索" placeholder="名前で絞り込む" value={query} disabled={busy} onChange={event => { setSelected(''); setQuery(event.target.value); }} />
          {matches.length ? <select aria-label="リポジトリ一覧" size={Math.min(6, Math.max(2, matches.length))} value={chosen} disabled={busy} onChange={event => {
            setSelected(event.target.value); onURLChange('');
          }}>{matches.slice(0, visibleLimit).map(repo => <option key={repo.name} value={repo.name}>{repo.name}{repo.visibility === 'private' ? ' · 非公開' : repo.visibility === 'internal' ? ' · 組織内' : ''}</option>)}</select>
            : <p className="small muted">一致するリポジトリがありません。</p>}
          {matches.length > visibleLimit && <p className="small muted">最初の {visibleLimit} 件を表示しています。名前で絞り込めます。</p>}
        </> : <p className="small muted">このアカウントで選べるリポジトリはありません。</p>}
    </div>
    <label>リポジトリ URL<input autoFocus={!web} placeholder="https://github.com/owner/paper-name" value={url} disabled={busy} onChange={event => { setSelected(''); onURLChange(event.target.value); }} /></label>
    <button className="button-dark full" type="submit" disabled={!request || busy}><ArrowDown size={15} />{web ? 'ダウンロードして開く' : 'クローンして開く'}</button>
    {web && <button type="button" className="quiet" onClick={() => setEditingToken(true)}><KeyRound size={13} />トークンを変更</button>}
  </form>;
}
