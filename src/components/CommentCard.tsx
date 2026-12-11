import { memo, useState } from 'react';
import { ArrowUpRight, Check, Pencil, Trash2 } from 'lucide-react';
import type { ReviewComment } from '../shared/types';

/** One saved `%>` comment. Comments written by the app can be edited in place or removed. */
export const CommentCard = memo(function CommentCard({ comment: c, busy, current = false, showQuote = true, onJump, onUpdate, onRemove }: {
  comment: ReviewComment; busy: boolean; current?: boolean; showQuote?: boolean;
  onJump?(comment: ReviewComment): void; onUpdate(id: string, body: string): Promise<boolean>; onRemove(id: string): void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  async function save() {
    if (draft === null || !draft.trim() || busy) return;
    if (draft.trim() === c.body.trim() || await onUpdate(c.id, draft)) setDraft(null);
  }
  const meta = <span className="comment-card-meta">
    <span className="language-badge">{c.language.toUpperCase()}</span>
    <span className="comment-filename" title={c.file}>{c.file.split('/').at(-1)}:{c.line}</span>
    {onJump && <ArrowUpRight size={12} />}
  </span>;
  const content = <>{meta}{showQuote && c.quote && <span className="comment-quote">{c.quote}</span>}
    {draft === null && <span className="comment-body">{c.body}</span>}</>;
  return <div className="comment-card" data-current={current || undefined}>
    {onJump ? <button className="comment-jump" title="原稿の該当箇所を表示" disabled={busy} onClick={() => onJump(c)}>{content}</button> : <div className="comment-jump">{content}</div>}
    {draft !== null ? <div className="comment-edit">
      <textarea aria-label="コメントを編集" autoFocus value={draft} onChange={event => setDraft(event.target.value)}
        onFocus={event => event.currentTarget.setSelectionRange(event.currentTarget.value.length, event.currentTarget.value.length)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setDraft(null); }
          else if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); void save(); }
        }} />
      <div className="comment-edit-actions"><button className="quiet" onClick={() => setDraft(null)}>取消</button><button className="button-green" disabled={!draft.trim() || busy} onClick={() => void save()}><Check size={13} />保存</button></div>
    </div> : <span className="saved-label"><Check size={11} />TeX に保存済み</span>}
    {c.managed && draft === null && <span className="comment-actions">
      <button className="icon-button" title="このコメントを編集" aria-label="このコメントを編集" disabled={busy} onClick={() => setDraft(c.body)}><Pencil size={12} /></button>
      <button className="icon-button" title="このコメントを削除" aria-label="このコメントを削除" disabled={busy} onClick={() => onRemove(c.id)}><Trash2 size={13} /></button>
    </span>}
  </div>;
});
