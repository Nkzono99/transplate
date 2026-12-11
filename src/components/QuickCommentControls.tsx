import { defaultQuickComments } from '../shared/quick-comments';

export function QuickCommentControls({ value, onChange }: { value: string[]; onChange(value: string[]): void }) {
  return <div className="interaction-settings quick-comment-settings"><h3>定型コメント</h3>
    <p className="small muted">原稿で文を選んで数字キーを押すと、その文へのコメントとして TeX に保存し、次の文へ進みます。コメント欄では Alt＋数字で入力欄に挿入できます。空欄のキーは何もしません。</p>
    {value.map((text, slot) => <label className="quick-comment" key={slot}><kbd>{slot + 1}</kbd>
      <input aria-label={`定型コメント ${slot + 1}`} value={text} maxLength={400} placeholder="未割り当て"
        onChange={event => onChange(value.map((current, index) => index === slot ? event.target.value.replace(/[\r\n]+/g, ' ') : current))} /></label>)}
    <button className="quiet" onClick={() => onChange([...defaultQuickComments])}>定型コメントを初期値に戻す</button>
  </div>;
}
