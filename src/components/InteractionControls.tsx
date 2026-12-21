import { useState } from 'react';
import { shortcut, shortcutLabel, validShortcut, type InteractionSettings } from '../shared/interaction';

export const keyNames = { previous: '前の文を選択', next: '次の文を選択', flip: '選択した文を反転', flag: 'あとで確認を切替', nextFlag: '次のフラグへ移動', markers: 'マーカーの表示を切替', focus: '原稿とコメントのフォーカス切替', sync: 'Sync（コミット・取り込み・Push）' };
type Key = keyof typeof keyNames;

/** Click a key, then press the new one; Esc cancels. */
export function KeyBindings({ value, onChange }: { value: InteractionSettings; onChange: (value: InteractionSettings) => void }) {
  const [recording, setRecording] = useState<Key | null>(null);
  const [error, setError] = useState('');
  return <div className="key-bindings">
    {Object.entries(keyNames).map(([key, label]) => <div className="key-binding" key={key}><span>{label}</span><button className="key-button" aria-label={`${label}のキー`} data-recording={recording === key} onClick={() => { setRecording(key as Key); setError(''); }} onBlur={() => setRecording(null)} onKeyDown={event => {
      if (recording !== key) return;
      event.preventDefault(); event.stopPropagation();
      if (event.key === 'Escape') { setRecording(null); return; }
      const binding = shortcut(event.nativeEvent); if (!binding) return;
      if (!validShortcut(binding, key === 'focus')) { setError(key === 'focus' && !event.ctrlKey && !event.altKey && !event.metaKey ? 'フォーカス切替には Ctrl・Alt・Meta のいずれかを含めてください。' : 'このキーは割り当てられません。別のキーを選んでください。'); return; }
      if (Object.keys(keyNames).some(other => other !== key && value[other as Key] === binding)) { setError('このキーは別の操作に割り当てられています。'); return; }
      onChange({ ...value, [key]: binding }); setRecording(null); setError('');
    }}>{recording === key ? 'キーを押してください…' : shortcutLabel(value[key as Key]) || '未割り当て'}</button></div>)}
    {error && <p role="alert" className="setting-error">{error}</p>}
  </div>;
}
