import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { Alignment, Language, Paragraph, ReviewComment, SelectionResult } from '../src/shared/types';
import { groupAt } from '../src/shared/tex';

export const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export const portable = (value: string) => value.split(path.sep).join('/');

export function stripComment(line: string): string {
  for (let i = 0; i < line.length; i++) {
    if (line[i] !== '%') continue;
    let slashes = 0;
    for (let j = i - 1; j >= 0 && line[j] === '\\'; j--) slashes++;
    if (slashes % 2 === 0) return line.slice(0, i);
  }
  return line;
}

export function readable(raw: string): string {
  return raw.split('\n').map(stripComment).join('\n')
    .replace(/\\(?:label|includegraphics|bibliography|bibliographystyle)\*?(?:\[[^\]]*\])*\{[^}]*\}/g, '')
    .replace(/\\(?:cite\w*|(?:eq)?ref)\*?(?:\[[^\]]*\])*\{([^}]*)\}/g, ' [$1] ')
    .replace(/\\(?:begin|end)\{[^}]*\}(?:\[[^\]]*\])?/g, '')
    .replace(/\\(?:textbf|textit|emph|caption|textrm|text|mbox|footnote)\*?(?:\[[^\]]*\])?\{/g, '{')
    .replace(/\\(?:centering|small|footnotesize|noindent|maketitle|clearpage|newpage)\b/g, '')
    .replace(/\\([%&#_])/g, '$1')
    .replace(/\\([A-Za-z@]+)\*?(?:\{\})?/g, '$1')
    .replace(/[{}$]/g, '').replace(/~/g, ' ').replace(/\s+/g, ' ').trim();
}

export function normalize(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

export async function inside(root: string, relative: string): Promise<string> {
  const absolute = path.resolve(root, relative);
  const resolved = await realpath(absolute);
  const rel = path.relative(await realpath(root), resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('プロジェクト外のファイルは開けません。');
  return resolved;
}

export function parseComments(content: string, file: string, language: Language): ReviewComment[] {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const comments: ReviewComment[] = [];
  let metadata: { id: string; quote: string } | undefined;
  for (let i = 0; i < lines.length; i++) {
    const meta = /^\s*% (?:transplate|transpalate):comment (\S+) (\S*)\s*$/.exec(lines[i]);
    if (meta) {
      metadata = { id: meta[1], quote: Buffer.from(meta[2], 'base64url').toString('utf8') };
      continue;
    }
    const prefix = stripComment(lines[i]);
    const suffix = lines[i].slice(prefix.length);
    if (suffix.startsWith('%>')) {
      const first = i;
      const body = [suffix.slice(2).trimStart()];
      while (i + 1 < lines.length && /^\s*%>/.test(lines[i + 1])) body.push(lines[++i].replace(/^\s*%>\s?/, ''));
      if (metadata && body[0].startsWith('[selection] ')) body.shift();
      comments.push({ id: metadata?.id ?? `${file}:${first + 1}`, file, language, line: first + 1, body: body.join('\n'), quote: metadata?.quote ?? '', managed: !!metadata });
      metadata = undefined;
    } else metadata = undefined;
  }
  return comments;
}

export async function readManuscript(root: string, main: string, language: Language) {
  const paragraphs: Paragraph[] = [];
  const comments: ReviewComment[] = [];
  const files = new Map<string, string>();
  const workdir = path.dirname(main);
  const active = new Set<string>();
  const seen = new Set<string>();
  let section = language === 'ja' ? '要旨' : 'Abstract';
  async function visit(relative: string, isMain = false) {
    const absolute = await inside(root, relative);
    const file = portable(path.relative(root, absolute));
    if (active.has(file)) throw new Error(`循環する \\input があります: ${file}`);
    if (seen.has(file)) return;
    active.add(file); seen.add(file);
    const content = await readFile(absolute, 'utf8');
    files.set(file, content);
    comments.push(...parseComments(content, file, language));
    const lines = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n');
    let inDocument = !isMain;
    let pending: { text: string; line: number }[] = [];
    let ordinal = 0;
    let marker: string | undefined;
    function flush() {
      if (!pending.length) return;
      const raw = pending.map(l => l.text).join('\n');
      const text = readable(raw);
      if ((text && /[\p{L}\p{N}]/u.test(text)) || /\\includegraphics\b/.test(raw)) {
        paragraphs.push({
          id: `${language}:${file}:${ordinal}`, language, file,
          key: portable(path.relative(workdir, file)), ordinal: ordinal++,
          line: pending[0].line, endLine: pending.at(-1)!.line,
          raw, text: text || '図', hash: hash(raw), section, marker,
        });
      }
      pending = []; marker = undefined;
    }
    for (let i = 0; i < lines.length; i++) {
      const source = lines[i];
      const line = stripComment(source).trim();
      if (!inDocument) { if (line.includes('\\begin{document}')) inDocument = true; continue; }
      if (line.includes('\\end{document}')) { flush(); break; }
      const pair = /^\s*%\s*(?:transplate|transpalate):pair\s+([\w.-]+)/.exec(source);
      if (pair) { flush(); marker = pair[1]; continue; }
      if (!line) { if (!source.trim() || source.trim() === '%') flush(); continue; }
      const heading = /^\\(?:sub)*section\*?(?:\[[^\]]*\])?/.exec(line);
      const title = heading && groupAt(line, heading[0].length);
      if (title) { flush(); section = readable(title.value); continue; }
      const input = /^\\(?:input|include)\{([^}]+)\}\s*$/.exec(line);
      if (input) {
        flush();
        let child = input[1]; if (!path.extname(child)) child += '.tex';
        await visit(path.join(workdir, child));
        continue;
      }
      if (/^\\(?:begin|end)\{(?:abstract|document)\}/.test(line)) { flush(); continue; }
      if (/^\\(?:maketitle|appendix|bibliographystyle|bibliography|setcounter|renewcommand|newcommand|def|let|usepackage|documentclass|date|author|title|input|shorttitle|shortauthors|ead|credit|affiliation|cormark|cortext|linenumbers|printcredits)\b/.test(line)) { flush(); continue; }
      pending.push({ text: stripComment(source).trimEnd(), line: i + 1 });
    }
    flush(); active.delete(file);
  }
  await visit(main, true);
  return { paragraphs, comments, files };
}

export function matchSelection(paragraphs: Paragraph[], quote: string, candidates?: Set<string>): Paragraph {
  const needle = normalize(quote);
  if (needle.length < 3) throw new Error('本文をもう少し長く選択してください。');
  const pool = candidates?.size ? paragraphs.filter(p => candidates.has(p.id)) : paragraphs;
  const found = pool.filter(p => normalize(p.text).includes(needle));
  if (found.length === 1) return found[0];
  if (found.length > 1) throw new Error('同じ文章が複数あります。本文ビューで段落を選択してください。');
  // PDF line wrapping and TeX ligatures can remove or add characters. Require a strong match.
  const grams = (s: string) => new Set(Array.from({ length: Math.max(0, s.length - 3) }, (_, i) => s.slice(i, i + 4)));
  const wanted = grams(needle);
  const scored = pool.map(p => {
    const have = grams(normalize(p.text));
    const score = [...wanted].filter(g => have.has(g)).length / Math.max(1, wanted.size);
    return { p, score };
  }).sort((a, b) => b.score - a.score);
  if (needle.length >= 12 && scored[0]?.score >= 0.85 && (!scored[1] || scored[0].score - scored[1].score > 0.12)) return scored[0].p;
  throw new Error('選択範囲を TeX の段落へ特定できません。本文ビューで選択し直してください。');
}

export function findCounterpart(source: Paragraph, other: Paragraph[], alignments: Alignment[]): Pick<SelectionResult, 'target' | 'candidates' | 'match'> {
  const options = (key: string) => [...other.filter(p => p.key === key), ...other.filter(p => p.key !== key)];
  const saved = alignments.find(a => (a.source === source.id && a.sourceHash === source.hash) || (a.target === source.id && a.targetHash === source.hash));
  if (saved) {
    const target = other.find(p => p.id === (saved.source === source.id ? saved.target : saved.source) && p.hash === (saved.source === source.id ? saved.targetHash : saved.sourceHash));
    if (target) return { target, candidates: options(target.key), match: 'confirmed' };
  }
  const marked = source.marker && other.filter(p => p.marker === source.marker);
  if (marked && marked.length === 1) return { target: marked[0], candidates: options(marked[0].key), match: 'marker' };
  const candidates = other.filter(p => p.key === source.key);
  const target = candidates.find(p => p.ordinal === source.ordinal);
  return { target, candidates: options(source.key), match: target ? 'estimated' : 'none' };
}
