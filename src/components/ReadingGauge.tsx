import { Check } from 'lucide-react';
import type { ReadingCount } from '../shared/reading-progress';

export function ReadingGauge({ count, label, celebrating = false, cleared = false }: { count: ReadingCount; label: string; celebrating?: boolean; cleared?: boolean }) {
  const segments = {
    read: count.read - count.flagged - count.commented - count.both,
    flagged: count.flagged,
    commented: count.commented,
    both: count.both,
  };
  let description = `${label} · ${count.read}/${count.total} 文既読`;
  if (count.flagged || count.both) description += ` · フラグ ${count.flagged + count.both} 文`;
  if (count.commented || count.both) description += ` · コメント ${count.commented + count.both} 文`;
  return <span className="reading-gauge" data-celebrating={cleared || (celebrating && count.read === count.total)} title={description}>
    <span className="reading-gauge-track">
      <progress aria-label={description} value={count.read} max={count.total} />
      <span className="reading-gauge-fill" style={{ width: `${100 * count.read / count.total}%` }} aria-hidden="true">
        {Object.entries(segments).map(([kind, amount]) => amount > 0 && <span key={kind} data-kind={kind} style={{ flexGrow: amount }} />)}
      </span>
    </span>
    {count.read === count.total && <Check size={11} aria-hidden="true" />}
  </span>;
}
