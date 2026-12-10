import { Check } from 'lucide-react';
import type { ReadingCount } from '../shared/reading-progress';

export function ReadingGauge({ count, label, celebrating = false }: { count: ReadingCount; label: string; celebrating?: boolean }) {
  const description = `${label} · ${count.read}/${count.total} 文既読`;
  return <span className="reading-gauge" data-celebrating={celebrating && count.read === count.total} title={description}>
    <progress aria-label={description} value={count.read} max={count.total} />
    {count.read === count.total && <Check size={11} aria-hidden="true" />}
  </span>;
}
