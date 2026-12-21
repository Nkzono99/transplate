import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
export const hash = (value: string) => createHash('sha256').update(value).digest('hex');
import type { Language, Paragraph, ReviewComment, ManuscriptHeading } from '../src/shared/types';
import { groupAt } from '../src/shared/tex';
import { listMarkers } from '../src/shared/tex-list';
import { HeadingNumbering } from './heading-numbering';

export const portable = (value: string) => value.replace(/\\/g, '/');
/** Also runs in the browser build, which has no Buffer. */
const base64url = (value: string) => new TextDecoder().decode(Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=')), c => c.charCodeAt(0)));

import { stripComment, readable } from '../src/shared/manuscript-text';
export { stripComment, readable, normalize } from '../src/shared/manuscript-text';
export { matchSelection, findCounterpart } from '../src/shared/review-selection';

export async function inside(root: string, relative: string): Promise<string> {
  const absolute = path.resolve(root, relative);
  const resolved = await realpath(absolute);
  const rel = path.relative(await realpath(root), resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('プロジェクト外のファイルは開けません。');
  return resolved;
}

const standaloneReview = /^\s*%>/;
const legacyReview = /^\s*% (?:transplate|transpalate):comment (\S+) (\S*)\s*$/;
const selectionHeader = /^\[selection\](?: (.*))?$/;

export function isReviewLine(line = '') {
  return line.slice(stripComment(line).length).startsWith('%>');
}

export function commentBlocks(lines: string[], file: string, language: Language) {
  const blocks: { comment: ReviewComment; start: number; end: number }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const legacy = legacyReview.exec(lines[i]);
    const first = legacy ? i + 1 : i;
    const line = lines[first];
    if (line === undefined || (legacy && !standaloneReview.test(line))) continue;
    const suffix = line.slice(stripComment(line).length);
    if (!suffix.startsWith('%>')) continue;

    const standalone = standaloneReview.test(line);
    const header = standalone ? selectionHeader.exec(suffix.slice(2).trimStart()) : null;
    const body = [suffix.slice(2).trimStart()];
    let end = first + 1;
    while (end < lines.length && standaloneReview.test(lines[end])) {
      body.push(lines[end++].replace(/^\s*%>\s?/, ''));
    }
    if (header) body.shift();
    const plainId = header && !legacy ? `review:${hash(JSON.stringify([language, file, first, lines.slice(first, end)]))}` : undefined;
    const quote = legacy ? base64url(legacy[2]) : header?.[1] ?? '';
    blocks.push({
      start: i, end,
      comment: {
        id: legacy?.[1] ?? plainId ?? `${file}:${first + 1}`,
        file, language, line: first + 1, body: body.join('\n'), quote, managed: !!(legacy || header),
      },
    });
    i = end - 1;
  }
  return blocks;
}

export function parseComments(content: string, file: string, language: Language): ReviewComment[] {
  return commentBlocks(content.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/), file, language).map(block => block.comment);
}

/** `read` reads the files from elsewhere, such as an earlier commit, by their path relative to `root`. */
export async function readManuscript(root: string, main: string, language: Language, read?: (file: string) => Promise<string>) {
  const paragraphs: Paragraph[] = [];
  const comments: ReviewComment[] = [];
  const files = new Map<string, string>();
  const headings: ManuscriptHeading[] = [];
  const pendingHeadings: ManuscriptHeading[] = [];
  let currentHeading: ManuscriptHeading | undefined;
  let numbering: HeadingNumbering;
  const workdir = path.dirname(main);
  const active = new Set<string>();
  const seen = new Set<string>();
  let section = language === 'ja' ? '要旨' : 'Abstract';
  async function visit(relative: string, isMain = false) {
    const file = read ? portable(path.normalize(relative)) : portable(path.relative(root, await inside(root, relative)));
    if (read && (file.startsWith('../') || path.isAbsolute(file))) throw new Error('プロジェクト外のファイルは開けません。');
    if (active.has(file)) throw new Error(`循環する \\input があります: ${file}`);
    if (seen.has(file)) return;
    active.add(file); seen.add(file);
    const content = read ? await read(file) : await readFile(path.join(root, file), 'utf8');
    if (isMain) numbering = new HeadingNumbering(content);
    files.set(file, content);
    comments.push(...parseComments(content, file, language));
    const lines = content.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
    let inDocument = !isMain;
    let pending: { text: string; line: number }[] = [];
    let ordinal = 0;
    let listDepth = 0;
    let marker: string | undefined;
    function flush() {
      if (!pending.length) return;
      const raw = pending.map(l => l.text).join('\n');
      const text = readable(raw);
      if ((text && /[\p{L}\p{N}]/u.test(text)) || /\\includegraphics\b/.test(raw)) {
        const id = `${language}:${file}:${ordinal}`;
        if (!currentHeading) {
          currentHeading = { id: `${language}:heading:0`, title: section, level: 0, kind: 'abstract' };
          headings.push(currentHeading); pendingHeadings.push(currentHeading);
        }
        for (const heading of pendingHeadings) heading.paragraphId = id;
        pendingHeadings.length = 0;
        paragraphs.push({
          id, language, file,
          key: portable(path.relative(workdir, file)), ordinal: ordinal++,
          line: pending[0].line, endLine: pending.at(-1)!.line,
          raw, text: text || '図', hash: hash(raw), section, headingId: currentHeading.id, marker,
        });
      }
      pending = []; marker = undefined;
    }
    for (let i = 0; i < lines.length; i++) {
      const source = lines[i];
      const line = stripComment(source).trim();
      if (!inDocument) { numbering.control(line); if (line.includes('\\begin{document}')) inDocument = true; continue; }
      if (line.includes('\\end{document}')) { flush(); break; }
      const wasInList = listDepth > 0;
      if (line.includes('\\begin') || line.includes('\\end')) for (const token of listMarkers(line)) {
        if (token.kind === 'begin') listDepth++;
        else if (token.kind === 'end') listDepth = Math.max(0, listDepth - 1);
      }
      if (wasInList || listDepth) {
        if (line || !source.trim() || source.trim() === '%') pending.push({ text: stripComment(source).trimEnd(), line: i + 1 });
        continue;
      }
      const pair = /^\s*%\s*(?:transplate|transpalate):pair\s+([\w.-]+)/.exec(source);
      if (pair) { flush(); marker = pair[1]; continue; }
      if (!line) { if (!source.trim() || source.trim() === '%') flush(); continue; }
      if (numbering.control(line)) { flush(); continue; }
      const heading = /^\\(chapter|section|subsection|subsubsection|paragraph|subparagraph)(\*)?\s*(?:\[[^\]]*\]\s*)?/.exec(line);
      let headingText = line, headingEnd = i;
      let title = heading && groupAt(headingText, heading[0].length);
      while (heading && !title && headingEnd + 1 < lines.length && headingEnd - i < 100 && headingText.length < 20000) {
        headingText += `\n${stripComment(lines[++headingEnd])}`;
        title = groupAt(headingText, heading[0].length);
      }
      if (title && heading) {
        flush(); section = readable(title.value);
        // A label on the heading line names the section in both languages, whatever its number.
        const labels = [...headingText.slice(title.end).matchAll(/\\label\s*\{([^}]+)\}/g)].map(match => match[1].trim());
        currentHeading = { id: `${language}:heading:${headings.length}`, title: section, kind: heading[1], ...numbering.next(heading[1], !!heading[2]), ...(labels.length ? { labels } : {}) };
        headings.push(currentHeading); pendingHeadings.push(currentHeading); i = headingEnd; continue;
      }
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
  return { paragraphs, comments, files, headings };
}
