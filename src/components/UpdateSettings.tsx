import { useEffect, useState } from 'react';
import { Check, Download, RefreshCw, Settings, X } from 'lucide-react';
import type { UpdateState } from '../shared/types';
import type { InteractionSettings } from '../shared/interaction';
import { InteractionControls } from './InteractionControls';
import { ReaderFontControls } from './ReaderFontControls';
import { QuickCommentControls } from './QuickCommentControls';
import type { ReaderFontSettings } from '../shared/reader-fonts';

const labels: Record<UpdateState['phase'], string> = {
  unsupported: 'インストーラー版で利用できます', idle: '更新を確認できます', checking: '更新を確認中…',
  available: '新しいバージョンがあります', downloading: 'バックグラウンドでダウンロード中…',
  downloaded: '更新の準備ができました', error: '更新を完了できませんでした',
};
export function UpdateSettings({ state, close, prepare, busy, focusCommentOnSelect, onFocusCommentChange, interaction, onInteractionChange, fonts, onFontChange, quickComments, onQuickCommentsChange, readingMode, onReadingModeChange, gitSync, onGitSyncChange }: {
  state: UpdateState | null; close: () => void; prepare: () => void; busy: boolean;
  focusCommentOnSelect: boolean; onFocusCommentChange: (enabled: boolean) => void;
  interaction: InteractionSettings; onInteractionChange: (value: InteractionSettings) => void;
  fonts: ReaderFontSettings; onFontChange(value: ReaderFontSettings): void;
  quickComments: string[]; onQuickCommentsChange(value: string[]): void;
  readingMode: boolean; onReadingModeChange(enabled: boolean): void;
  gitSync: boolean; onGitSyncChange(enabled: boolean): void;
}) {
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const api = window.transplate;
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape' && document.activeElement?.getAttribute('data-recording') !== 'true') { event.stopImmediatePropagation(); close(); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [close]);
  async function run(action: () => Promise<unknown>) {
    setSaving(true); setError('');
    try { await action(); } catch (error) { setError((error as Error).message); } finally { setSaving(false); }
  }
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) close(); }}>
    <section className="modal update-settings" role="dialog" aria-modal="true" aria-label="設定と更新">
      <div className="modal-heading"><h2><Settings size={20} />設定と更新</h2><button autoFocus className="icon-button" aria-label="設定を閉じる" onClick={close}><X size={18} /></button></div>
      <p className="update-version">Transplate <strong>{state?.version ?? '…'}</strong><span>{state?.phase === 'unsupported' ? '開発版・フォルダー版' : 'Windows · ユーザー用インストール'}</span></p>
      <ReaderFontControls value={fonts} onChange={onFontChange} />
      <label className="update-preference"><span><strong>読了モード（実験的）</strong><small>本文で未読の文に色を付けます。Space で既読にして次の文へ、Shift＋Space で未読に戻せます。</small></span><input type="checkbox" role="switch" aria-label="読了モード（実験的）" checked={readingMode} onChange={event => onReadingModeChange(event.target.checked)} /></label>
      <InteractionControls value={interaction} onChange={onInteractionChange} />
      <QuickCommentControls value={quickComments} onChange={onQuickCommentsChange} />
      <label className="update-preference"><span><strong>文の選択後にコメント欄へフォーカス</strong><small>本文や PDF で文を選ぶと、そのままコメントを入力できます。矢印キーで移動している間は原稿にフォーカスを保ちます。</small></span><input type="checkbox" role="switch" aria-label="文の選択後にコメント欄へフォーカス" checked={focusCommentOnSelect} onChange={event => onFocusCommentChange(event.target.checked)} /></label>
      <label className="update-preference"><span><strong>Git を Sync ボタンにまとめる</strong><small>Pull と Commit & Push の代わりに Sync を表示します。添削した原稿と対応情報をコミットし、取り込んでから Push します。履歴が分かれたときは取り込み方を選べます。</small></span><input type="checkbox" role="switch" aria-label="Git を Sync ボタンにまとめる" checked={gitSync} onChange={event => onGitSyncChange(event.target.checked)} /></label>
      <label className="update-preference"><span><strong>バックグラウンドで自動更新</strong><small>起動後と6時間ごとに確認し、更新をダウンロードします。通常の終了時に適用し、次回から新しいバージョンで起動します。</small></span><input type="checkbox" role="switch" aria-label="バックグラウンドで自動更新" checked={state?.background ?? false} disabled={!state || saving || !api} onChange={event => void run(() => api!.updateBackground(event.target.checked))} /></label>
      <p className="small muted">作業中に自動で再起動することはありません。入力途中のコメントはこのPCに保持します。</p>
      <div className={`update-status ${state?.phase === 'error' ? 'update-error' : ''}`} role="status"><strong>{state ? labels[state.phase] : '読込み中…'}</strong>{state?.availableVersion && <span>バージョン {state.availableVersion}</span>}{state?.phase === 'downloading' && <><progress max={100} value={state.percent ?? 0} /><small>{Math.floor(state.percent ?? 0)}%</small></>}{state?.phase === 'downloaded' && <p>{state.background ? 'アプリを終了すると適用します。今すぐ再起動することもできます。' : '「再起動して更新」で適用できます。'}</p>}{state?.message && <p>{state.message}</p>}{state?.checkedAt && <small>最終確認: {new Date(state.checkedAt).toLocaleString()}</small>}</div>
      {error && <p role="alert" className="update-error">{error}</p>}
      <div className="update-actions"><button className="button-outline" disabled={!api || !state || saving || ['unsupported', 'checking', 'downloading', 'downloaded'].includes(state.phase)} onClick={() => void run(() => api!.checkUpdate())}><RefreshCw size={14} />更新を確認</button>{state?.availableVersion && ['available', 'error'].includes(state.phase) && <button className="button-green" disabled={saving} onClick={() => void run(() => api!.downloadUpdate())}><Download size={14} />ダウンロード</button>}{state?.phase === 'downloaded' && <button className="button-green" disabled={saving || busy} onClick={() => void run(async () => { prepare(); await api!.installUpdate(); })}><Check size={14} />再起動して更新</button>}</div>
      <p className="small muted">更新元: github.com/Nkzono99/transplate · GitHub Releases</p>
    </section>
  </div>;
}
