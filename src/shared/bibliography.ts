import { groupAt, stripTexComments } from './tex';
import type { CitationEntry } from './types';

const accents: Record<string, string> = {
  '`': '\u0300', "'": '\u0301', '^': '\u0302', '"': '\u0308', '~': '\u0303',
  '=': '\u0304', '.': '\u0307', u: '\u0306', v: '\u030c', H: '\u030b',
  c: '\u0327', k: '\u0328', r: '\u030a', d: '\u0323', b: '\u0331',
};
const specialLetters: Record<string, string> = {
  aa: 'å', AA: 'Å', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ',
  o: 'ø', O: 'Ø', l: 'ł', L: 'Ł', ss: 'ß', i: 'ı', j: 'ȷ',
  textendash: '–', textemdash: '—', ldots: '…', dots: '…',
};
const months: Record<string, string> = {
  jan: 'January', feb: 'February', mar: 'March', apr: 'April', may: 'May', jun: 'June',
  jul: 'July', aug: 'August', sep: 'September', oct: 'October', nov: 'November', dec: 'December',
};
const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/** Converts common BibTeX/LaTeX escapes and accents to readable Unicode text. */
export function cleanBibtexText(raw: string): string {
  let text = raw
    .replace(/\\([`'^"~=.])\s*\{?\\?([A-Za-z])\}?/g, (_, mark, letter) => (letter + accents[mark]).normalize('NFC'))
    .replace(/\\([uvHckrdb])\s*\{\\?([A-Za-z])\}/g, (_, mark, letter) => (letter + accents[mark]).normalize('NFC'))
    .replace(/\\([uvHckrdb])\s+([A-Za-z])/g, (_, mark, letter) => (letter + accents[mark]).normalize('NFC'))
    .replace(/\\(aa|AA|ae|AE|oe|OE|o|O|l|L|ss|textendash|textemdash|ldots|dots)\b(?:\{\})?/g, (_, name) => specialLetters[name])
    .replace(/\\href\s*\{[^}]*\}\s*\{/g, '{')
    .replace(/\\(?:emph|textit|textbf|textrm|textsf|texttt|textsc|textnormal|url)\s*\{/g, '{')
    .replace(/\\([%&#_$])/g, '$1')
    .replace(/\\(?:newblock|protect|relax|itshape|bfseries|rmfamily|em)\b\s*/g, '')
    .replace(/---/g, '—')
    .replace(/--/g, '–')
    .replace(/~/g, ' ')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text;
}

/** Splits a BibTeX author/editor list on top-level `and` keywords (outside `{...}`). */
function splitAuthors(raw: string): string[] {
  const parts: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '\\') { i++; continue; }
    if (raw[i] === '{') depth++;
    else if (raw[i] === '}') depth = Math.max(0, depth - 1);
    else if (!depth && /^\s+and\s+/i.test(raw.slice(i))) {
      const sep = /^\s+and\s+/i.exec(raw.slice(i))![0];
      parts.push(raw.slice(start, i).trim());
      i += sep.length - 1;
      start = i + 1;
    }
  }
  const tail = raw.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function initials(given: string): string {
  return given
    .split(/\s+/)
    .filter(Boolean)
    .map(part => part.split('-').filter(Boolean).map(sub => {
      const ch = [...sub].find(c => /\p{L}/u.test(c));
      return ch ? `${ch.toUpperCase()}.` : '';
    }).filter(Boolean).join('-'))
    .filter(Boolean)
    .join(' ');
}

function formatSingleAuthor(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^others$/i.test(trimmed)) return 'et al.';
  // Top-level braced corporate author such as "{World Health Organization}".
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    const group = groupAt(trimmed, 0);
    if (group && group.end === trimmed.length) return cleanBibtexText(group.value);
  }
  const cleaned = cleanBibtexText(trimmed);
  if (cjk.test(cleaned)) return cleaned;
  // Split top-level commas to handle "Last, First" and "Last, Jr., First".
  const segments: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '\\') { i++; continue; }
    if (trimmed[i] === '{') depth++;
    else if (trimmed[i] === '}') depth = Math.max(0, depth - 1);
    else if (!depth && trimmed[i] === ',') { segments.push(trimmed.slice(start, i).trim()); start = i + 1; }
  }
  segments.push(trimmed.slice(start).trim());
  if (segments.length >= 2) {
    const family = cleanBibtexText(segments[0]);
    const suffix = segments.length >= 3 ? cleanBibtexText(segments[1]) : '';
    const given = initials(cleanBibtexText(segments.at(-1)!));
    return [family, given, suffix].filter(Boolean).join(', ');
  }
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length <= 1) return cleaned;
  // Keep lowercase nobiliary particles (von, de, van, ...) with the family name.
  let split = words.length - 1;
  while (split > 1 && /^[a-z]/.test(words[split - 1])) split--;
  const given = initials(words.slice(0, split).join(' '));
  const family = words.slice(split).join(' ');
  return given ? `${family}, ${given}` : family;
}

function formatAuthorList(raw: string): string {
  const formatted = splitAuthors(raw).map(formatSingleAuthor).filter(Boolean);
  if (!formatted.length) return '';
  if (formatted.length === 1) return formatted[0];
  if (formatted.at(-1) === 'et al.') return `${formatted.slice(0, -1).join(', ')}, et al.`;
  if (formatted.length === 2) return `${formatted[0]}, & ${formatted[1]}`;
  if (formatted.length <= 20) return `${formatted.slice(0, -1).join(', ')}, & ${formatted.at(-1)}`;
  return `${formatted.slice(0, 19).join(', ')}, ... ${formatted.at(-1)}`;
}

function normalizeDoi(raw?: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = cleanBibtexText(raw).replace(/^doi:\s*/i, '').trim();
  if (!cleaned) return undefined;
  if (/^https?:\/\//i.test(cleaned)) return cleaned;
  return `https://doi.org/${cleaned}`;
}

function normalizePages(raw?: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = cleanBibtexText(raw).replace(/\s*[-–—]+\s*/g, '–').trim();
  return cleaned || undefined;
}

function buildCitationEntry(key: string, type: string, fields: Record<string, string>): CitationEntry {
  const kind = type.toLowerCase();
  const hasAuthor = !!fields.author?.trim();
  const hasEditor = !!fields.editor?.trim();
  const editorList = hasEditor ? formatAuthorList(fields.editor) : '';
  const editorSuffix = hasEditor && splitAuthors(fields.editor).length > 1 ? '(Eds.)' : '(Ed.)';
  const authors = hasAuthor
    ? formatAuthorList(fields.author)
    : hasEditor ? `${editorList} ${editorSuffix}` : undefined;
  const yearMatch = (fields.year || fields.date || '').match(/\d{4}[a-z]?/i);
  const year = yearMatch ? yearMatch[0] : (fields.year ? cleanBibtexText(fields.year) : undefined);
  const title = fields.title ? cleanBibtexText(fields.title).replace(/\.$/, '') : undefined;
  const journal = fields.journal || fields.journaltitle;
  const booktitle = fields.booktitle;
  const volume = fields.volume ? cleanBibtexText(fields.volume) : undefined;
  const issue = fields.number ? cleanBibtexText(fields.number) : undefined;
  const pages = normalizePages(fields.pages);
  const publisher = fields.publisher ? cleanBibtexText(fields.publisher)
    : fields.organization ? cleanBibtexText(fields.organization)
    : fields.institution ? cleanBibtexText(fields.institution)
    : fields.school ? cleanBibtexText(fields.school)
    : undefined;
  const doi = normalizeDoi(fields.doi);
  const url = !doi && fields.url ? cleanBibtexText(fields.url) : undefined;

  if (kind === 'article') {
    return {
      key, authors, year, title,
      container: journal ? cleanBibtexText(journal) : undefined,
      containerItalic: !!journal,
      volume, issue, pages,
      publisher: journal ? undefined : publisher,
      doi, url,
    };
  }
  if (kind === 'inproceedings' || kind === 'conference' || kind === 'incollection' || kind === 'inbook') {
    const containerPrefix = hasAuthor && editorList ? `In ${editorList} ${editorSuffix}, ` : booktitle ? 'In ' : undefined;
    return {
      key, authors, year, title,
      containerPrefix,
      container: booktitle ? cleanBibtexText(booktitle) : undefined,
      containerItalic: !!booktitle,
      volume, pages, publisher, doi, url,
    };
  }
  if (kind === 'phdthesis' || kind === 'mastersthesis') {
    const degree = kind === 'phdthesis' ? 'Doctoral dissertation' : "Master's thesis";
    const school = fields.school ? cleanBibtexText(fields.school) : undefined;
    return {
      key, authors, year, title, titleItalic: true,
      note: `[${school ? `${degree}, ${school}` : degree}]`,
      doi, url,
    };
  }
  if (kind === 'techreport') {
    const report = fields.number ? `(Report No. ${cleanBibtexText(fields.number)})` : undefined;
    return { key, authors, year, title, titleItalic: true, note: report, publisher, doi, url };
  }
  if (kind === 'book' || kind === 'proceedings' || kind === 'manual') {
    return { key, authors, year, title, titleItalic: true, volume, publisher, doi, url };
  }
  // misc / unpublished / online / preprint (e.g. arXiv)
  const eprint = fields.eprint ? `${fields.archiveprefix ? `${cleanBibtexText(fields.archiveprefix)}:` : 'arXiv:'}${cleanBibtexText(fields.eprint)}` : undefined;
  const how = fields.howpublished ? cleanBibtexText(fields.howpublished) : undefined;
  const container = journal ? cleanBibtexText(journal) : booktitle ? cleanBibtexText(booktitle) : eprint || how;
  return {
    key, authors, year, title,
    titleItalic: !journal && !booktitle,
    container,
    containerItalic: !!(journal || booktitle),
    volume, issue, pages, publisher, doi, url,
  };
}

/** Parses BibTeX entries (including `@string` macros, nested braces, quotes, and `#` concatenation). */
export function parseBibtex(raw: string): Record<string, CitationEntry> {
  const entries: Record<string, CitationEntry> = Object.create(null);
  const strings: Record<string, string> = { ...months };
  const n = raw.length;
  let i = 0;

  const skipSpace = () => {
    while (i < n) {
      if (/\s/.test(raw[i])) { i++; continue; }
      if (raw[i] === '%') { while (i < n && raw[i] !== '\n') i++; continue; }
      break;
    }
  };
  const readWord = () => {
    const start = i;
    while (i < n && !/[\s,=(){}"#%]/.test(raw[i])) i++;
    return raw.slice(start, i);
  };
  const readQuoted = () => {
    i++; // opening "
    let out = '', depth = 0;
    while (i < n) {
      if (raw[i] === '\\' && i + 1 < n) { out += raw[i] + raw[i + 1]; i += 2; continue; }
      if (raw[i] === '{') depth++;
      else if (raw[i] === '}') depth = Math.max(0, depth - 1);
      else if (raw[i] === '"' && depth === 0) { i++; break; }
      out += raw[i++];
    }
    return out;
  };
  const readValue = (): string => {
    const parts: string[] = [];
    for (;;) {
      skipSpace();
      if (i >= n) break;
      if (raw[i] === '{') {
        const g = groupAt(raw, i);
        if (!g) break;
        parts.push(g.value); i = g.end;
      } else if (raw[i] === '"') {
        parts.push(readQuoted());
      } else {
        const token = readWord();
        if (!token) break;
        const lower = token.toLowerCase();
        parts.push(Object.hasOwn(strings, lower) ? strings[lower] : token);
      }
      skipSpace();
      if (raw[i] === '#') { i++; continue; }
      break;
    }
    return parts.join('');
  };

  while (i < n) {
    const at = raw.indexOf('@', i);
    if (at < 0) break;
    i = at + 1;
    skipSpace();
    const type = readWord().toLowerCase();
    skipSpace();
    if (!type || (raw[i] !== '{' && raw[i] !== '(')) continue;
    const close = raw[i] === '{' ? '}' : ')';
    const body = groupAt(raw, i, raw[i], close);
    if (!body) break;
    const end = body.end;
    i++; // enter entry body
    if (type === 'comment' || type === 'preamble') { i = end; continue; }
    if (type === 'string') {
      skipSpace();
      const name = readWord().toLowerCase();
      skipSpace();
      if (name && raw[i] === '=') { i++; strings[name] = readValue(); }
      i = end;
      continue;
    }
    skipSpace();
    const keyStart = i;
    while (i < end - 1 && raw[i] !== ',' && !/\s/.test(raw[i])) i++;
    const key = raw.slice(keyStart, i).trim();
    while (i < end - 1 && raw[i] !== ',') i++;
    if (raw[i] === ',') i++;
    const fields: Record<string, string> = Object.create(null);
    while (i < end - 1) {
      skipSpace();
      if (i >= end - 1) break;
      const name = readWord().toLowerCase();
      skipSpace();
      if (!name || raw[i] !== '=') {
        while (i < end - 1 && raw[i] !== ',') i++;
        if (raw[i] === ',') i++;
        continue;
      }
      i++; // =
      fields[name] = readValue();
      skipSpace();
      if (raw[i] === ',') i++;
    }
    if (key) entries[key] = buildCitationEntry(key, type, fields);
    i = end;
  }
  return entries;
}

/** Parses `\bibitem[...]{key} ...` entries inside `thebibliography` environments (in `.tex` or `.bbl`). */
export function parseThebibliography(raw: string): Record<string, CitationEntry> {
  const entries: Record<string, CitationEntry> = Object.create(null);
  const source = stripTexComments(raw);
  const env = /\\begin\s*\{thebibliography\}(?:\s*\{[^}]*\})?([\s\S]*?)\\end\s*\{thebibliography\}/g;
  for (let block; (block = env.exec(source));) {
    const body = block[1];
    const items: { key: string; start: number; bodyStart: number }[] = [];
    const cmd = /\\bibitem\b/g;
    for (let match; (match = cmd.exec(body));) {
      let at = cmd.lastIndex;
      const opt = groupAt(body, at, '[', ']'); if (opt) at = opt.end;
      const key = groupAt(body, at);
      if (key) { items.push({ key: key.value.trim(), start: match.index, bodyStart: key.end }); cmd.lastIndex = key.end; }
    }
    for (let index = 0; index < items.length; index++) {
      const slice = body.slice(items[index].bodyStart, items[index + 1]?.start ?? body.length);
      const cleaned = cleanBibtexText(slice);
      if (items[index].key && cleaned) entries[items[index].key] = { key: items[index].key, raw: cleaned };
    }
  }
  return entries;
}

/** Extracts `.bib` filenames referenced by `\bibliography{...}` or `\addbibresource{...}`. */
export function extractBibliographyFiles(raw: string): string[] {
  const source = stripTexComments(raw);
  const files: string[] = [];
  const cmd = /\\(bibliography|addbibresource)\b/g;
  for (let match; (match = cmd.exec(source));) {
    let at = cmd.lastIndex;
    const opt = groupAt(source, at, '[', ']'); if (opt) at = opt.end;
    const arg = groupAt(source, at);
    if (!arg) continue;
    for (const part of arg.value.split(',')) {
      const name = part.trim();
      if (name && !/[\\#]/.test(name)) files.push(name);
    }
    cmd.lastIndex = arg.end;
  }
  return [...new Set(files)];
}

/** Formats a citation entry into plain-text APA 7th style (for testing or accessibility). */
export function formatApaText(entry: CitationEntry): string {
  if (entry.raw) return entry.raw;
  const parts: string[] = [];
  if (entry.authors) parts.push(`${entry.authors.replace(/\.$/, '')}.`);
  parts.push(`(${entry.year ?? 'n.d.'}).`);
  if (entry.title) {
    const titlePart = entry.note ? `${entry.title} ${entry.note}.` : `${entry.title}.`;
    parts.push(titlePart);
  }
  if (entry.container) {
    let venue = `${entry.containerPrefix ?? ''}${entry.container}`;
    if (entry.containerPrefix && entry.pages) {
      venue += ` (pp. ${entry.pages}).`;
    } else {
      const details: string[] = [];
      if (entry.volume) details.push(entry.issue ? `${entry.volume}(${entry.issue})` : entry.volume);
      if (entry.pages) details.push(entry.pages);
      venue += details.length ? `, ${details.join(', ')}.` : '.';
    }
    parts.push(venue);
  }
  if (entry.publisher) parts.push(`${entry.publisher.replace(/\.$/, '')}.`);
  if (entry.doi) parts.push(entry.doi);
  else if (entry.url) parts.push(entry.url);
  return parts.join(' ');
}
