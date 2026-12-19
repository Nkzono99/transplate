export interface TextMatch { start: [node: number, offset: number]; end: [node: number, offset: number] }

export interface TextSearchIndex {
  starts: number[];
  haystack: string;
}

/** Case-insensitive where lowering keeps offsets aligned; otherwise the text is compared as written. */
export const foldText = (text: string) => { const lower = text.toLowerCase(); return lower.length === text.length ? lower : text; };

export function locateOffset(starts: number[], offset: number, end: boolean): [number, number] {
  let low = 0, high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    // An end offset belongs to the node it closes, not the empty start of the next one.
    if (end ? starts[middle] < offset : starts[middle] <= offset) low = middle; else high = middle - 1;
  }
  return [low, offset - starts[low]];
}

export function buildTextSearchIndex(texts: string[]): TextSearchIndex {
  const starts: number[] = [];
  const folded: string[] = [];
  let total = 0;
  for (const text of texts) {
    starts.push(total);
    total += text.length;
    folded.push(foldText(text));
  }
  return { starts, haystack: folded.join('') };
}

/** Matches across consecutive text nodes, as the browser's find does across inline markup. */
export function findInTexts(texts: string[], query: string, limit = 5000): TextMatch[] {
  const needle = foldText(query);
  if (!needle.trim()) return [];
  const { starts, haystack } = buildTextSearchIndex(texts);
  const matches: TextMatch[] = [];
  for (let at = haystack.indexOf(needle); at >= 0 && matches.length < limit; at = haystack.indexOf(needle, at + needle.length)) {
    matches.push({ start: locateOffset(starts, at, false), end: locateOffset(starts, at + needle.length, true) });
  }
  return matches;
}
