import { groupAt, tableAt, tableRows, type TableRow } from './tex';

type Environment = 'itemize' | 'enumerate' | 'description';
type Span = { start: number; end: number };
/** Text spans, lists, and tables whose cells are spans of the same source. */
export type TexListBlock = (Span & { kind: 'text' }) | { kind: Environment; items: { label?: string; blocks: TexListBlock[] }[] } | { kind: 'table'; rows: TableRow[] };
type Marker = Span & ({ kind: 'begin' | 'end'; environment: Environment } | { kind: 'item'; label?: string });

export function* listMarkers(raw: string): Generator<Marker> {
  const commands = /\\\\|\\%|%[^\n]*|\\(?:(begin|end)\s*\{(itemize|enumerate|description)\}|(item)\b)/g;
  for (let match; (match = commands.exec(raw));) {
    if (!match[1] && !match[3]) continue;
    const start = match.index;
    const optional = match[1] !== 'end' ? groupAt(raw, commands.lastIndex, '[', ']') : undefined;
    const end = optional?.end ?? commands.lastIndex;
    commands.lastIndex = end;
    if (match[3]) yield { kind: 'item', start, end, label: optional?.value };
    else yield { kind: match[1] as 'begin' | 'end', environment: match[2] as Environment, start, end };
  }
}

/** Keep the list structure separate from the source spans used for review. */
export function texListBlocks(raw: string): TexListBlock[] | undefined {
  if (!raw.includes('\\begin')) return;
  const root: TexListBlock[] = [];
  const stack: { list: Extract<TexListBlock, { items: unknown }>; parent: TexListBlock[] }[] = [];
  let blocks = root;
  let cursor = 0;
  let found = false;
  function textUntil(end: number) {
    if (raw.slice(cursor, end).trim()) blocks.push({ kind: 'text', start: cursor, end });
  }
  for (const marker of listMarkers(raw)) {
    const frame = stack.at(-1);
    if (marker.kind === 'begin') {
      if (stack.length >= 32) return;
      found = true;
      textUntil(marker.start);
      const list = { kind: marker.environment, items: [] };
      blocks.push(list);
      stack.push({ list, parent: blocks });
      blocks = [];
    } else if (marker.kind === 'item' && frame) {
      textUntil(marker.start);
      blocks = [];
      frame.list.items.push({ label: marker.label, blocks });
    } else if (marker.kind === 'end' && frame?.list.kind === marker.environment) {
      textUntil(marker.start);
      stack.pop();
      blocks = frame.parent;
    } else continue;
    cursor = marker.end;
  }
  if (stack.length) return;
  textUntil(raw.length);
  const result = withTables(raw, root);
  return found || result.some(block => block.kind === 'table') ? result : undefined;
}

const tableBegin = /\\begin\s*\{(?:tabular\*?|tabularx|tabulary|longtable)\}/g;
function withTables(raw: string, blocks: TexListBlock[]): TexListBlock[] {
  return blocks.flatMap(block => block.kind === 'text' ? splitTables(raw, block.start, block.end)
    : block.kind === 'table' ? [block] : [{ ...block, items: block.items.map(item => ({ ...item, blocks: withTables(raw, item.blocks) })) }]);
}
function splitTables(raw: string, start: number, end: number): TexListBlock[] {
  const blocks: TexListBlock[] = [];
  let cursor = start;
  const pattern = new RegExp(tableBegin); pattern.lastIndex = start;
  for (let match; (match = pattern.exec(raw)) && match.index < end;) {
    const table = tableAt(raw, match.index);
    if (!table || table.end > end) continue;
    if (raw.slice(cursor, match.index).trim()) blocks.push({ kind: 'text', start: cursor, end: match.index });
    blocks.push({ kind: 'table', rows: tableRows(table.spec, raw, table.body.start, table.body.end) });
    cursor = pattern.lastIndex = table.end;
  }
  if (raw.slice(cursor, end).trim()) blocks.push({ kind: 'text', start: cursor, end });
  return blocks;
}
