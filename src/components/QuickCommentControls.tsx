export function QuickCommentControls({ value, onChange }: { value: string[]; onChange(value: string[]): void }) {
  return <div className="quick-comments">
    {value.map((text, slot) => <label className="quick-comment" key={slot}><kbd>{slot + 1}</kbd>
      <input aria-label={`定型コメント ${slot + 1}`} value={text} maxLength={400} placeholder="未割り当て"
        onChange={event => onChange(value.map((current, index) => index === slot ? event.target.value.replace(/[\r\n]+/g, ' ') : current))} /></label>)}
  </div>;
}
