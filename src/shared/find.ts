export interface TextMatch { start: [node: number, offset: number]; end: [node: number, offset: number] }

/** Case-insensitive where lowering keeps offsets aligned; otherwise the text is compared as written. */
const fold = (text: string) => { const lower = text.toLowerCase(); return lower.length === text.length ? lower : text; };

/** Matches across consecutive text nodes, as the browser's find does across inline markup. */
export function findInTexts(texts: string[], query: string, limit = 5000): TextMatch[] {
  const needle = fold(query);
  if (!needle.trim()) return [];
  const starts: number[] = [];
  let total = 0;
  for (const text of texts) { starts.push(total); total += text.length; }
  const haystack = texts.map(fold).join('');
  const locate = (offset: number, end: boolean): [number, number] => {
    let low = 0, high = starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      // An end offset belongs to the node it closes, not the empty start of the next one.
      if (end ? starts[middle] < offset : starts[middle] <= offset) low = middle; else high = middle - 1;
    }
    return [low, offset - starts[low]];
  };
  const matches: TextMatch[] = [];
  for (let at = haystack.indexOf(needle); at >= 0 && matches.length < limit; at = haystack.indexOf(needle, at + needle.length)) {
    matches.push({ start: locate(at, false), end: locate(at + needle.length, true) });
  }
  return matches;
}
