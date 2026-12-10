import { useState, type ReactNode } from 'react';
import { PanelRightClose, Pin } from 'lucide-react';
import { commentWindowName } from '../shared/comment-window';
import { shortcut } from '../shared/interaction';

export function openCommentHost(): HTMLElement | null {
  const popup = window.open('about:blank', commentWindowName);
  if (!popup) return null;
  const doc = popup.document;
  doc.title = '添削コメント · Transplate';
  doc.documentElement.lang = 'ja';
  doc.body.className = 'floating-comment-body';
  for (const stylesheet of document.querySelectorAll<HTMLStyleElement | HTMLLinkElement>('style, link[rel="stylesheet"]')) {
    const copy = stylesheet.cloneNode(true) as typeof stylesheet;
    if (stylesheet instanceof HTMLLinkElement) (copy as HTMLLinkElement).href = stylesheet.href;
    doc.head.append(copy);
  }
  const container = doc.createElement('div');
  container.className = 'floating-comment-root';
  doc.body.append(container);
  return container;
}

export function FloatingComment({ quote, error, status, focusKey, onReturn, onDock, onPin, children }: {
  quote?: string; error?: string; status?: string; focusKey?: string;
  onReturn(): void; onDock(): void; onPin(pinned: boolean): Promise<void>; children: ReactNode;
}) {
  const [pinned, setPinned] = useState(true);
  const [pinError, setPinError] = useState('');
  async function togglePin() {
    try { await onPin(!pinned); setPinned(!pinned); setPinError(''); }
    catch { setPinError('最前面の設定を変更できませんでした。'); }
  }
  return <section className="floating-comment" aria-label="添削コメントの別ウィンドウ" onKeyDown={event => {
    if (!focusKey || event.nativeEvent.isComposing || event.keyCode === 229 || shortcut(event.nativeEvent) !== focusKey) return;
    event.preventDefault();
    if (!event.repeat) onReturn();
  }}>
    <div className="floating-comment-actions">
      <button className="button-outline floating-pin" aria-pressed={pinned} onClick={() => void togglePin()}><Pin size={13} />最前面</button>
      <button className="quiet" onClick={onDock}><PanelRightClose size={13} />右側に戻す</button>
    </div>
    {quote && <div className="floating-comment-quote" title={quote}>{quote}</div>}
    {children ?? <p className="floating-comment-empty">原稿で添削する文を選んでください。</p>}
    {(error || pinError) ? <p className="floating-comment-error" role="alert">{error || pinError}</p> : status && <p className="floating-comment-status" role="status">{status}</p>}
  </section>;
}
