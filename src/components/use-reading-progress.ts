import { useEffect, useMemo, useRef, useState } from 'react';
import type { Language, Project, SelectionResult } from '../shared/types';
import { emptyReadMarks, indexReading, pruneReadMarks, summarizeReading, type ReadMarks } from '../shared/reading-progress';

const storageKey = 'transplate.readingProgress';
type Ledger = Map<string, ReadMarks>;

function restoreLedger(): Ledger {
  const ledger: Ledger = new Map();
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) ?? '[]') as [string, Partial<Record<Language, unknown>>][];
    for (const [root, data] of stored.slice(-20)) {
      if (typeof root !== 'string' || !data) continue;
      const marks = (language: Language) => new Set<string>(Array.isArray(data[language]) ? data[language].filter((key: unknown) => typeof key === 'string') : []);
      ledger.set(root, { ja: marks('ja'), en: marks('en') });
    }
  } catch { /* No usable saved progress yet. */ }
  return ledger;
}

export function useReadingProgress(
  project: Project | null, language: Language, enabled: boolean, onError: (error: string) => void,
  flags: ReadonlySet<string>, comments?: ReadonlyMap<string, string>,
) {
  const [ledger, setLedger] = useState(restoreLedger);
  const current = useRef(ledger);
  const [celebration, setCelebration] = useState<{ root: string; language: Language; headings: Set<string>; all: boolean }>();
  const root = project?.root;
  const marks = (root ? ledger.get(root) : undefined) ?? emptyReadMarks;
  const trackJa = (enabled && language === 'ja') || marks.ja.size > 0;
  const trackEn = (enabled && language === 'en') || marks.en.size > 0;
  const ja = project?.documents.ja, en = project?.documents.en;
  const doc = project?.documents[language];
  const jaIndex = useMemo(() => ja && trackJa ? indexReading(ja) : undefined, [ja, trackJa]);
  const enIndex = useMemo(() => en && trackEn ? indexReading(en) : undefined, [en, trackEn]);
  const index = language === 'ja' ? jaIndex : enIndex;
  const readKeys = marks[language];
  const summary = useMemo(() => enabled && index ? summarizeReading(index, readKeys, flags, comments) : undefined, [enabled, index, readKeys, flags, comments]);

  function update(root: string, value: ReadMarks) {
    const next = new Map(current.current);
    next.delete(root);
    if (value.ja.size || value.en.size) next.set(root, value);
    current.current = new Map([...next].slice(-20));
    setLedger(current.current);
  }

  // Reconcile both languages whenever the project snapshot changes, including with the mode off.
  useEffect(() => {
    if (!root) return;
    const previous = current.current.get(root) ?? emptyReadMarks;
    const ja = jaIndex ? pruneReadMarks(jaIndex, previous.ja) : previous.ja;
    const en = enIndex ? pruneReadMarks(enIndex, previous.en) : previous.en;
    if (ja !== previous.ja || en !== previous.en) update(root, { ja, en });
  }, [root, jaIndex, enIndex]);

  useEffect(() => {
    const persist = () => {
      try {
        localStorage.setItem(storageKey, JSON.stringify([...current.current].map(([root, marks]) => [root, { ja: [...marks.ja], en: [...marks.en] }])));
      } catch { return false; }
      return true;
    };
    const timer = setTimeout(() => { if (!persist()) onError('読了の進捗をこのPCに保存できませんでした。'); }, 200);
    window.addEventListener('beforeunload', persist);
    return () => { clearTimeout(timer); window.removeEventListener('beforeunload', persist); };
  }, [ledger, onError]);

  useEffect(() => {
    if (!celebration) return;
    const timer = setTimeout(() => setCelebration(undefined), 850);
    return () => clearTimeout(timer);
  }, [celebration]);

  function selectedKeys(selection: SelectionResult | null) {
    if (!root || !doc || selection?.source.language !== language) return;
    const paragraph = (index ?? indexReading(doc)).byParagraph.get(selection.source.id);
    if (!paragraph || paragraph.hash !== selection.source.hash) return;
    const keys = (selection.selectedIndices ?? selection.sentences.flatMap(match => match.sourceIndices)).flatMap(i => paragraph.keys[i] ?? []);
    if (keys.length) return { root, paragraph, paragraphId: selection.source.id, keys };
  }

  function markRead(selection: SelectionResult | null): { completedParagraph?: string; completedSection?: string } | undefined {
    const selected = selectedKeys(selection);
    if (!selected) return;
    const { root, paragraph, paragraphId, keys } = selected;
    const latest = current.current.get(root) ?? emptyReadMarks;
    const next = new Set(latest[language]);
    const added = new Set(keys.filter(key => !next.has(key)));
    if (!added.size) return {};
    for (const key of added) next.add(key);
    update(root, { ...latest, [language]: next });
    if (!summary) return {};
    // Outermost first, so a chapter finished together with its last section is reported as the chapter.
    const completed = paragraph.headings.filter(id => {
      const count = summary.sections.get(id);
      return count && count.read < count.total && count.read + added.size === count.total;
    });
    const headings = new Set(completed);
    const all = summary.read < summary.total && summary.read + added.size === summary.total;
    if (all || headings.size) setCelebration({ root, language, headings, all });
    const completedParagraph = paragraph.keys.every(key => key === undefined || next.has(key)) ? paragraphId : undefined;
    return { completedParagraph, completedSection: all ? 'all' : completed[0] };
  }

  function markUnread(selection: SelectionResult | null) {
    const selected = selectedKeys(selection);
    if (!selected) return;
    const latest = current.current.get(selected.root) ?? emptyReadMarks;
    const next = new Set(latest[language]);
    for (const key of selected.keys) next.delete(key);
    if (next.size !== latest[language].size) update(selected.root, { ...latest, [language]: next });
    return selected.paragraphId;
  }

  function resetSection(headingId: string) {
    if (!root || !index || !summary?.sections.get(headingId)?.read) return [];
    const latest = current.current.get(root) ?? emptyReadMarks;
    const next = new Set(latest[language]);
    const changed: string[] = [];
    for (const [id, paragraph] of index.byParagraph) {
      if (!paragraph.headings.includes(headingId)) continue;
      const before = next.size;
      for (const key of paragraph.keys) if (key !== undefined) next.delete(key);
      if (next.size !== before) changed.push(id);
    }
    if (changed.length) update(root, { ...latest, [language]: next });
    return changed;
  }

  /** Whether every selected sentence is read; undefined when nothing readable is selected. */
  function isRead(selection: SelectionResult | null) {
    const selected = selectedKeys(selection);
    return selected && selected.keys.every(key => readKeys.has(key));
  }

  return { summary, readKeys, markRead, markUnread, isRead, resetSection, celebration: enabled && celebration?.root === root && celebration?.language === language ? celebration : undefined };
}
