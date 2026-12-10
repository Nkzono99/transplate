import { memo, useLayoutEffect, useState, type ReactNode, type RefObject } from 'react';
import { MessageSquare, Plus } from 'lucide-react';
import type { Language } from '../shared/types';
import { shortcut } from '../shared/interaction';

/** Typing updates this small subtree; draft persistence does not rerender the workbench. */
export const CommentComposer = memo(function CommentComposer({ draft, draftKey, language, busy, inputRef, onDraft, onSave, onReturnToDocument, headingAction }: {
  draft: string; draftKey: string; language: Language; busy: boolean;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  onDraft(key: string, value: string): void; onSave(body: string): Promise<boolean>;
  onReturnToDocument?: () => void;
  headingAction?: ReactNode;
}) {
  const [value, setValue] = useState(draft);
  useLayoutEffect(() => setValue(draft), [draft]);
  async function save() {
    if (!value.trim() || busy) return;
    const submitted = value;
    if (await onSave(submitted)) setValue(current => current === submitted ? '' : current);
  }
  return <div className="comment-composer">
    <div className="composer-heading"><MessageSquare size={15} /><strong>添削コメント</strong><span>{language === 'ja' ? '日本語' : 'English'}に保存</span>{headingAction}</div>
    <textarea ref={inputRef} aria-label="添削コメント" placeholder="伝えたいこと、直したい表現を書く…" value={value}
      onChange={event => { setValue(event.target.value); onDraft(draftKey, event.target.value); }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (onReturnToDocument && !event.currentTarget.value && shortcut(event.nativeEvent) === 'ArrowLeft') {
          event.preventDefault();
          if (!event.repeat) onReturnToDocument();
        } else if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
          event.preventDefault();
          void save();
        }
      }} />
    <div className="composer-foot"><span><code>%&gt;</code> として TeX に保存</span><kbd>Ctrl ↵</kbd></div>
    <button className="button-green full" disabled={!value.trim() || busy} onClick={() => void save()}><Plus size={15} />コメントを追加</button>
  </div>;
});
