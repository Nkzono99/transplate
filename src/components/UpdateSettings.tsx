import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BookOpen, Check, Download, GitBranch, Keyboard, MessageSquare, RefreshCw, RotateCcw, Search, Settings, X } from 'lucide-react';
import type { UpdateState } from '../shared/types';
import { defaultInteraction, type InteractionSettings } from '../shared/interaction';
import { defaultQuickComments } from '../shared/quick-comments';
import type { ReaderFontSettings } from '../shared/reader-fonts';
import { KeyBindings, keyNames } from './InteractionControls';
import { ReaderFontChoice } from './ReaderFontControls';
import { QuickCommentControls } from './QuickCommentControls';

const labels: Record<UpdateState['phase'], string> = {
  unsupported: 'インストーラー版で利用できます', idle: '更新を確認できます', checking: '更新を確認中…',
  available: '新しいバージョンがあります', downloading: 'バックグラウンドでダウンロード中…',
  downloaded: '更新の準備ができました', error: '更新を完了できませんでした',
};

const sections = [
  { id: 'reading', label: '表示と読書', icon: BookOpen },
  { id: 'controls', label: '操作', icon: Keyboard },
  { id: 'comments', label: 'コメント', icon: MessageSquare },
  { id: 'git', label: 'Git', icon: GitBranch },
  { id: 'updates', label: '更新', icon: Download },
] as const;
type Section = typeof sections[number]['id'];

/** One setting: searchable by its title, description and keywords; marked when it differs from the initial value. */
interface Item { id: string; section: Section; title: string; description?: string; keywords?: string; modified?: boolean; reset?(): void; toggle?: { checked: boolean; disabled?: boolean; onChange(checked: boolean): void }; control?: ReactNode }

function Toggle({ title, description, toggle }: { title: string; description?: string; toggle: NonNullable<Item['toggle']> }) {
  return <label className="setting-toggle"><input type="checkbox" role="switch" aria-label={title} checked={toggle.checked} disabled={toggle.disabled} onChange={event => toggle.onChange(event.target.checked)} /><span>{description}</span></label>;
}

export function UpdateSettings({ state, close, prepare, busy, focusCommentOnSelect, onFocusCommentChange, interaction, onInteractionChange, fonts, onFontChange, quickComments, onQuickCommentsChange, readingMode, onReadingModeChange, gitSync, onGitSyncChange, syncRebase, onSyncRebaseChange, longPressFlip, onLongPressFlipChange, pushAfterCommit, onPushAfterCommitChange }: {
  state: UpdateState | null; close: () => void; prepare: () => void; busy: boolean;
  focusCommentOnSelect: boolean; onFocusCommentChange: (enabled: boolean) => void;
  interaction: InteractionSettings; onInteractionChange: (value: InteractionSettings) => void;
  fonts: ReaderFontSettings; onFontChange(value: ReaderFontSettings): void;
  quickComments: string[]; onQuickCommentsChange(value: string[]): void;
  readingMode: boolean; onReadingModeChange(enabled: boolean): void;
  gitSync: boolean; onGitSyncChange(enabled: boolean): void;
  syncRebase: boolean; onSyncRebaseChange(enabled: boolean): void;
  /** Only on touch screens. */
  longPressFlip?: boolean; onLongPressFlipChange(enabled: boolean): void;
  pushAfterCommit: boolean; onPushAfterCommitChange(enabled: boolean): void;
}) {
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState<Section>('reading');
  const search = useRef<HTMLInputElement>(null), pane = useRef<HTMLDivElement>(null);
  const api = window.transplate;
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.activeElement?.getAttribute('data-recording') === 'true') return;
      event.stopImmediatePropagation();
      // Like VS Code, Esc first clears the search.
      if (document.activeElement === search.current && search.current?.value) setQuery('');
      else close();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [close]);
  async function run(action: () => Promise<unknown>) {
    setSaving(true); setError('');
    try { await action(); } catch (error) { setError((error as Error).message); } finally { setSaving(false); }
  }

  const keysChanged = Object.keys(keyNames).some(key => interaction[key as keyof typeof keyNames] !== defaultInteraction[key as keyof typeof keyNames]);
  const items: Item[] = [
    { id: 'font-ja', section: 'reading', title: '日本語の本文フォント', description: '本文・対訳・コメント欄の日本語に使う書体です。インストールされていない書体は選べません。', keywords: 'font 書体 明朝',
      modified: fonts.ja !== 'default', reset: () => onFontChange({ ...fonts, ja: 'default' }), control: <ReaderFontChoice language="ja" value={fonts} onChange={onFontChange} /> },
    { id: 'font-en', section: 'reading', title: '英語の本文フォント', description: '本文・対訳・コメント欄の英語に使う書体です。', keywords: 'font 書体 english',
      modified: fonts.en !== 'default', reset: () => onFontChange({ ...fonts, en: 'default' }), control: <ReaderFontChoice language="en" value={fonts} onChange={onFontChange} /> },
    { id: 'reading-mode', section: 'reading', title: '読了モード（実験的）', description: '本文で未読の文に色を付けます。Space で既読にして次の文へ、Shift＋Space で未読に戻せます。', keywords: '未読 既読 reading',
      modified: readingMode, reset: () => onReadingModeChange(false), toggle: { checked: readingMode, onChange: onReadingModeChange } },
    { id: 'mouse', section: 'controls', title: 'マウス操作', description: '文の選択と反転（対訳の表示）に使うボタンです。', keywords: 'mouse click クリック 右クリック',
      modified: interaction.mouse !== defaultInteraction.mouse, reset: () => onInteractionChange({ ...interaction, mouse: defaultInteraction.mouse }),
      control: <select aria-label="マウス操作" value={interaction.mouse} onChange={event => onInteractionChange({ ...interaction, mouse: event.target.value as InteractionSettings['mouse'] })}>
        <option value="right-flip">左：選択 ／ 右：反転</option><option value="left-flip">左：反転 ／ 右：選択</option><option value="shift-flip">クリック：選択 ／ Shift＋クリック：反転</option>
      </select> },
    { id: 'keyboard', section: 'controls', title: '原稿で選択・反転・フラグのキーを使う', description: '原稿にフォーカスがあるとき、下のキーで文の選択・反転・フラグを操作します。Ctrl＋↑／↓でスクロール、Shift＋↑／↓で同じ段落の文を続けて選択、→でコメント欄へ移動できます。',
      keywords: 'keyboard キーボード ショートカット', modified: !interaction.keyboard, reset: () => onInteractionChange({ ...interaction, keyboard: true }),
      toggle: { checked: interaction.keyboard, onChange: keyboard => onInteractionChange({ ...interaction, keyboard }) } },
    { id: 'keys', section: 'controls', title: 'キーの割り当て', description: 'キー表示をクリックして、新しいキーを押すと変更できます。Esc で取り消します。', keywords: `keyboard shortcut ショートカット ${Object.values(keyNames).join(' ')}`,
      modified: keysChanged, control: <><KeyBindings value={interaction} onChange={onInteractionChange} />
        <button className="setting-link" onClick={() => onInteractionChange({ ...defaultInteraction })}><RotateCcw size={12} />操作設定を初期値に戻す</button></> },
    ...(longPressFlip === undefined ? [] : [{ id: 'long-press-flip', section: 'controls' as const, title: '長押しで文を反転する', description: '本文の文を長押しすると反転します。オフにすると、長押しで文字の範囲を選び、その部分を引用してコメントできます。', keywords: 'touch タッチ 長押し 反転 選択 引用 ipad iphone',
      modified: !longPressFlip, reset: () => onLongPressFlipChange(true), toggle: { checked: longPressFlip, onChange: onLongPressFlipChange } }]),
    { id: 'focus-comment', section: 'controls', title: '文の選択後にコメント欄へフォーカス', description: '本文や PDF で文を選ぶと、そのままコメントを入力できます。矢印キーで移動している間は原稿にフォーカスを保ちます。', keywords: 'focus フォーカス 入力',
      modified: focusCommentOnSelect, reset: () => onFocusCommentChange(false), toggle: { checked: focusCommentOnSelect, onChange: onFocusCommentChange } },
    { id: 'quick-comments', section: 'comments', title: '定型コメント', description: '原稿で文を選んで数字キーを押すと、その文へのコメントとして TeX に保存し、次の文へ進みます。コメント欄では Alt＋数字で入力欄に挿入できます。空欄のキーは何もしません。',
      keywords: `quick 定型 数字 ${quickComments.join(' ')}`, modified: quickComments.some((text, index) => text !== defaultQuickComments[index]),
      control: <><QuickCommentControls value={quickComments} onChange={onQuickCommentsChange} />
        <button className="setting-link" onClick={() => onQuickCommentsChange([...defaultQuickComments])}><RotateCcw size={12} />定型コメントを初期値に戻す</button></> },
    { id: 'push-after-commit', section: 'git', title: 'コミット後に続けて Push する', description: 'Commit & Push の画面で、コミットに続けて Push まで行います。オフにすると Commit と Push を別々に実行します。', keywords: 'git commit push コミット',
      modified: !pushAfterCommit, reset: () => onPushAfterCommitChange(true), toggle: { checked: pushAfterCommit, onChange: onPushAfterCommitChange } },
    { id: 'git-sync', section: 'git', title: 'Git を Sync ボタンにまとめる', description: 'Pull と Commit & Push の代わりに Sync を表示します。添削した原稿と対応情報をコミットし、取り込んでから Push します。履歴が分かれたときは取り込み方を選べます。', keywords: 'git sync pull push 同期',
      modified: gitSync, reset: () => onGitSyncChange(false), toggle: { checked: gitSync, onChange: onGitSyncChange } },
    { id: 'sync-rebase', section: 'git', title: 'Sync で履歴が分かれたら自動でリベースする', description: 'ローカルとリモートの両方に新しいコミットがあるとき、Sync がそのままリベースして Push します。競合したらリベースを中止して元に戻します。オフにすると、毎回マージかリベースかを選びます。', keywords: 'git sync rebase merge リベース マージ 競合 conflict',
      modified: !syncRebase, reset: () => onSyncRebaseChange(true), toggle: { checked: syncRebase, onChange: onSyncRebaseChange } },
    { id: 'update-status', section: 'updates', title: 'バージョン', keywords: 'update version 更新 バージョン ダウンロード',
      control: <div className={`update-status ${state?.phase === 'error' ? 'update-error' : ''}`} role="status">
        <p className="update-version">Transplate <strong>{state?.version ?? '…'}</strong><span>{state?.phase === 'unsupported' ? '開発版・フォルダー版' : 'Windows · ユーザー用インストール'}</span></p>
        <strong>{state ? labels[state.phase] : '読込み中…'}</strong>{state?.availableVersion && <span>バージョン {state.availableVersion}</span>}
        {state?.phase === 'downloading' && <><progress max={100} value={state.percent ?? 0} /><small>{Math.floor(state.percent ?? 0)}%</small></>}
        {state?.phase === 'downloaded' && <p>{state.background ? 'アプリを終了すると適用します。今すぐ再起動することもできます。' : '「再起動して更新」で適用できます。'}</p>}
        {state?.message && <p>{state.message}</p>}{state?.checkedAt && <small>最終確認: {new Date(state.checkedAt).toLocaleString()}</small>}
        <div className="update-actions"><button className="button-outline" disabled={!api || !state || saving || ['unsupported', 'checking', 'downloading', 'downloaded'].includes(state.phase)} onClick={() => void run(() => api!.checkUpdate())}><RefreshCw size={14} />更新を確認</button>{state?.availableVersion && ['available', 'error'].includes(state.phase) && <button className="button-green" disabled={saving} onClick={() => void run(() => api!.downloadUpdate())}><Download size={14} />ダウンロード</button>}{state?.phase === 'downloaded' && <button className="button-green" disabled={saving || busy} onClick={() => void run(async () => { prepare(); await api!.installUpdate(); })}><Check size={14} />再起動して更新</button>}</div>
        <small>更新元: github.com/Nkzono99/transplate · GitHub Releases</small>
      </div> },
    { id: 'update-background', section: 'updates', title: 'バックグラウンドで自動更新', description: '起動後と6時間ごとに確認し、更新をダウンロードします。通常の終了時に適用し、次回から新しいバージョンで起動します。作業中に自動で再起動することはありません。', keywords: 'update auto 自動',
      toggle: { checked: state?.background ?? false, disabled: !state || saving || !api, onChange: enabled => void run(() => api!.updateBackground(enabled)) } },
  ];

  // The browser version is updated by reloading, and its commits are pushed at once.
  if (api?.platform === 'web') {
    const hidden = new Set(['update-background', 'push-after-commit', 'sync-rebase']);
    items.splice(0, items.length, ...items.filter(item => !hidden.has(item.id)).map(item => item.id !== 'update-status' ? item : { ...item,
      control: <div className="update-status" role="status"><p className="update-version">Transplate <strong>{state?.version ?? '…'}</strong><span>iPad・ブラウザ版</span></p>
        <strong>{state?.offlineReady ? 'オフライン利用の準備完了（ネットがなくても開けます）' : 'オフライン利用の準備中…（通常タブまたはホーム画面からオンラインで一度開くと保存されます）'}</strong>
        <p>新しい版は、電波のあるときに裏で読み込み、画面上部でお知らせします。再読み込みすると切り替わります。原稿とコメントはこの端末に保存しています。</p>
        {state?.phase === 'downloaded' && <div className="update-actions"><button className="button-green" disabled={busy} onClick={() => { prepare(); void api!.installUpdate(); }}><Check size={14} />再読み込みして更新{state.availableVersion ? `（${state.availableVersion}）` : ''}</button></div>}</div> }));
  }
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = useMemo(() => words.length ? items.filter(item => {
    const text = `${item.title} ${item.description ?? ''} ${item.keywords ?? ''} ${sections.find(section => section.id === item.section)!.label}`.toLowerCase();
    return words.every(word => text.includes(word));
  }) : items, [items, words.join(' ')]);
  const counts = new Map(sections.map(section => [section.id, shown.filter(item => item.section === section.id).length]));

  function jump(section: Section) {
    const target = pane.current?.querySelector<HTMLElement>(`[data-section="${section}"]`);
    if (target && pane.current) pane.current.scrollTo({ top: target.offsetTop - pane.current.offsetTop - 8, behavior: 'smooth' });
    setActive(section);
  }
  function follow() {
    const root = pane.current; if (!root) return;
    const top = root.getBoundingClientRect().top + 40;
    let current = active;
    for (const header of root.querySelectorAll<HTMLElement>('[data-section]')) if (header.getBoundingClientRect().top <= top) current = header.dataset.section as Section;
    if (root.scrollTop + root.clientHeight >= root.scrollHeight - 2) current = [...root.querySelectorAll<HTMLElement>('[data-section]')].at(-1)?.dataset.section as Section ?? current;
    setActive(current);
  }

  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) close(); }}>
    <section className="modal settings-dialog" role="dialog" aria-modal="true" aria-label="設定と更新">
      <header className="settings-header">
        <h2><Settings size={18} />設定と更新</h2>
        <label className="settings-search"><Search size={14} /><input ref={search} type="search" placeholder="設定を検索" aria-label="設定を検索" value={query} onChange={event => setQuery(event.target.value)} />
          {query && <span className="settings-found">{shown.length} 件</span>}</label>
        <button autoFocus className="icon-button" aria-label="設定を閉じる" onClick={close}><X size={18} /></button>
      </header>
      <div className="settings-body">
        <nav className="settings-nav" aria-label="設定の分類">{sections.map(section => {
          const Icon = section.icon, count = counts.get(section.id)!;
          return <button key={section.id} className={active === section.id && !words.length ? 'active' : ''} disabled={!count} onClick={() => jump(section.id)}><Icon size={14} />{section.label}{words.length > 0 && <span>{count}</span>}</button>;
        })}</nav>
        <div className="settings-pane" ref={pane} onScroll={follow}>
          {!shown.length && <p className="settings-empty">「{query}」に一致する設定はありません。</p>}
          {sections.map(section => {
            const list = shown.filter(item => item.section === section.id);
            return list.length > 0 && <section key={section.id} aria-label={section.label}>
              <h3 data-section={section.id}>{section.label}</h3>
              {list.map(item => <div key={item.id} className={`setting-item${item.modified ? ' modified' : ''}`}>
                <div className="setting-title"><span className="setting-category">{section.label}: </span>{item.title}
                  {item.modified && item.reset && <button className="setting-reset" title="初期値に戻す" aria-label={`${item.title}を初期値に戻す`} onClick={item.reset}><RotateCcw size={11} /></button>}</div>
                {item.toggle ? <Toggle title={item.title} description={item.description} toggle={item.toggle} /> : <>
                  {item.description && <p className="setting-description">{item.description}</p>}
                  <div className="setting-control">{item.control}</div>
                </>}
              </div>)}
            </section>;
          })}
          {error && <p role="alert" className="setting-error">{error}</p>}
          <p className="settings-footnote">設定はこの PC に保存します。入力途中のコメントもこの PC に保持します。</p>
        </div>
      </div>
    </section>
  </div>;
}
