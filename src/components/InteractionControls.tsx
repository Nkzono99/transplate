import { useState } from 'react';
import { defaultInteraction, shortcut, shortcutLabel, validShortcut, type InteractionSettings } from '../shared/interaction';

const names = { previous: '前の文を選択', next: '次の文を選択', flip: '選択した文を反転', flag: 'あとで確認を切替', nextFlag: '次のフラグへ移動', focus: '原稿とコメントのフォーカス切替' };
export function InteractionControls({ value, onChange }: { value: InteractionSettings; onChange: (value: InteractionSettings) => void }) {
  const [recording, setRecording] = useState<keyof typeof names | null>(null);
  const [error, setError] = useState('');
  return <div className="interaction-settings"><h3>マウス・キーボード操作</h3>
    <label>マウス操作<select aria-label="マウス操作" value={value.mouse} onChange={event => onChange({ ...value, mouse: event.target.value as InteractionSettings['mouse'] })}>
      <option value="right-flip">左：選択 ／ 右：反転</option><option value="left-flip">左：反転 ／ 右：選択</option><option value="shift-flip">クリック：選択 ／ Shift＋クリック：反転</option>
    </select></label>
    <label className="keyboard-preference"><input type="checkbox" checked={value.keyboard} onChange={event => onChange({ ...value, keyboard: event.target.checked })} />原稿で選択・反転・フラグのキーを使う</label>
    <p className="small muted">原稿では Ctrl＋↑／↓でスクロール、Shift＋↑／↓で同じ段落の文を続けて選択、→でコメント欄へ移動できます。空のコメント欄では←で原稿へ戻れます。</p>
    <p className="small muted">キー表示をクリックして、新しいキーを押すと変更できます。</p>
    {Object.entries(names).map(([key, label]) => <div className="key-binding" key={key}><span>{label}</span><button className="button-outline" aria-label={`${label}のキー`} data-recording={recording === key} onClick={() => { setRecording(key as keyof typeof names); setError(''); }} onBlur={() => setRecording(null)} onKeyDown={event => {
      if (recording !== key) return;
      event.preventDefault(); event.stopPropagation();
      if (event.key === 'Escape') { setRecording(null); return; }
      const binding = shortcut(event.nativeEvent); if (!binding) return;
      if (!validShortcut(binding, key === 'focus')) { setError(key === 'focus' && !event.ctrlKey && !event.altKey && !event.metaKey ? 'フォーカス切替には Ctrl・Alt・Meta のいずれかを含めてください。' : 'このキーは割り当てられません。別のキーを選んでください。'); return; }
      if (Object.entries(names).some(([other]) => other !== key && value[other as keyof typeof names] === binding)) { setError('このキーは別の操作に割り当てられています。'); return; }
      onChange({ ...value, [key]: binding }); setRecording(null); setError('');
    }}>{recording === key ? 'キーを押してください…' : shortcutLabel(value[key as keyof typeof names]) || '未割り当て'}</button></div>)}
    {error && <p role="alert" className="update-error">{error}</p>}
    <button className="quiet" onClick={() => { onChange({ ...defaultInteraction }); setError(''); setRecording(null); }}>操作設定を初期値に戻す</button>
  </div>;
}
