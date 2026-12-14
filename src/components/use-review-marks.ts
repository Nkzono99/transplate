import { useMemo, useRef, useState } from 'react';
import { emptyReadMarks, indexReading, type ReadMarks } from '../shared/reading-progress';
import type { DocumentInfo, Language, Project, SelectionResult } from '../shared/types';

type ReviewMarks = { flags: ReadMarks; changes: ReadMarks };
type Ledger = Map<string, ReviewMarks>;
const storageKey = 'transplate.reviewMarks';
const emptyMarks: ReviewMarks = { flags: emptyReadMarks, changes: emptyReadMarks };

function decodeMarks(data?: Partial<Record<Language, unknown>>): ReadMarks {
  const decode = (value: unknown) => new Set(Array.isArray(value) ? value.filter((key): key is string => typeof key === 'string') : []);
  return { ja: decode(data?.ja), en: decode(data?.en) };
}

function loadMarks(): Ledger {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) ?? '[]') as [string, { flags?: Record<Language, unknown>; changes?: Record<Language, unknown> }][];
    return new Map(stored.slice(-20).filter(([root, entry]) => typeof root === 'string' && entry).map(([root, entry]) => [
      root, { flags: decodeMarks(entry.flags), changes: decodeMarks(entry.changes) },
    ]));
  } catch { return new Map(); }
}

export function useReviewMasks(doc: DocumentInfo | undefined, flagKeys: ReadonlySet<string>, changeKeys: ReadonlySet<string>, readKeys: ReadonlySet<string>) {
  const markedParagraphs = useMemo(() => {
    if (!doc || (!flagKeys.size && !changeKeys.size)) return;
    return [...indexReading(doc).byParagraph].filter(([, paragraph]) =>
      paragraph.keys.some(key => key && (flagKeys.has(key) || changeKeys.has(key))));
  }, [doc, flagKeys, changeKeys]);
  return useMemo(() => {
    if (!markedParagraphs?.length) return;
    const byParagraph = new Map<string, string>();
    for (const [id, paragraph] of markedParagraphs) {
      const mask = paragraph.keys.map(key => {
        if (!key) return '0';
        return String(Number(flagKeys.has(key)) + 2 * Number(changeKeys.has(key) && !readKeys.has(key)));
      }).join('');
      if (/[^0]/.test(mask)) byParagraph.set(id, mask);
    }
    return byParagraph.size ? byParagraph : undefined;
  }, [markedParagraphs, flagKeys, changeKeys, readKeys]);
}

export function useReviewMarks(project: Project | null, language: Language, onError: (message: string) => void) {
  const [ledger, setLedger] = useState(loadMarks);
  const current = useRef(ledger);
  const root = project?.root;
  const doc = project?.documents[language];
  const { flags, changes } = (root ? ledger.get(root) : undefined) ?? emptyMarks;

  function update(root: string, entry: ReviewMarks) {
    const next = new Map(current.current);
    next.delete(root);
    if (entry.flags.ja.size || entry.flags.en.size || entry.changes.ja.size || entry.changes.en.size) next.set(root, entry);
    const entries = [...next].slice(-20);
    current.current = new Map(entries);
    setLedger(current.current);
    const encode = (marks: ReadMarks) => ({ ja: [...marks.ja], en: [...marks.en] });
    try {
      localStorage.setItem(storageKey, JSON.stringify(entries.map(([root, marks]) => [root, { flags: encode(marks.flags), changes: encode(marks.changes) }])));
    } catch { onError('原稿のフラグと変更箇所をこのPCに保存できませんでした。'); }
  }

  function selectedKeys(selection: SelectionResult) {
    if (!root || !doc || selection.source.language !== language) return;
    const paragraph = indexReading(doc).byParagraph.get(selection.source.id);
    if (!paragraph || paragraph.hash !== selection.source.hash) return;
    const keys = (selection.selectedIndices ?? []).flatMap(index => paragraph.keys[index] ?? []);
    if (keys.length) return { root, keys };
  }

  function toggleFlag(selection: SelectionResult) {
    const selected = selectedKeys(selection);
    if (!selected) return;
    const { root, keys } = selected;
    const entry = current.current.get(root) ?? emptyMarks;
    const marked = new Set(entry.flags[language]);
    const add = keys.some(key => !marked.has(key));
    for (const key of keys) {
      if (add) marked.add(key);
      else marked.delete(key);
    }
    update(root, { ...entry, flags: { ...entry.flags, [language]: marked } });
    return add;
  }

  /** A saved comment reaches the agent, so it replaces the local reminder. */
  function clearFlags(selection: SelectionResult) {
    const selected = selectedKeys(selection);
    if (!selected) return false;
    const entry = current.current.get(selected.root) ?? emptyMarks;
    const marked = new Set(entry.flags[language]);
    for (const key of selected.keys) marked.delete(key);
    if (marked.size === entry.flags[language].size) return false;
    update(selected.root, { ...entry, flags: { ...entry.flags, [language]: marked } });
    return true;
  }

  function recordPull(root: string, changed?: Record<Language, string[]>) {
    if (!changed || (!changed.ja.length && !changed.en.length)) return;
    const entry = current.current.get(root) ?? emptyMarks;
    update(root, { ...entry, changes: decodeMarks(changed) });
  }

  function isFlagged(selection: SelectionResult | null) {
    const selected = selection && selectedKeys(selection);
    return !!selected && selected.keys.some(key => flags[language].has(key));
  }
  return { flags: flags[language], changes: changes[language], toggleFlag, isFlagged, clearFlags, recordPull };
}
