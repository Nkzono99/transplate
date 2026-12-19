import path from 'node:path';
import { readFile, stat } from 'node:fs/promises';
import { extractTexContext, stripTexComments } from '../src/shared/tex';
import { extractBibliographyFiles, parseBibtex, parseThebibliography } from '../src/shared/bibliography';
import type { CitationEntry, TexContext } from '../src/shared/types';
import { inside, portable } from './manuscript';
import { collectTexNumbers } from './math-numbering';

export async function loadTexContext(root: string, main: string, sources: ReadonlyMap<string, string> = new Map()) {
  const files = new Map<string, string>();
  let context: TexContext = { macros: {}, graphicsPaths: [] };
  const ordered: string[] = [];
  const workdir = path.dirname(main);
  async function visit(relative: string) {
    if (files.size >= 400) return;
    let absolute: string;
    try { absolute = await inside(root, relative); } catch (error: any) { if (error.code === 'ENOENT') return; throw error; }
    const file = portable(path.relative(root, absolute)); if (files.has(file)) return;
    const raw = stripTexComments(sources.get(file) ?? await readFile(absolute, 'utf8')); files.set(file, raw);
    // Apply definitions in input order, as TeX does.
    const inputs = /\\(?:input|include)\s*\{([^}]+)\}/g;
    let offset = 0;
    for (let match; (match = inputs.exec(raw));) {
      context = extractTexContext(raw.slice(offset, match.index), context);
      ordered.push(raw.slice(offset, match.index));
      if (!/[\\#]/.test(match[1])) {
        const name = path.extname(match[1]) ? match[1] : `${match[1]}.tex`;
        await visit(path.join(workdir, name));
      }
      offset = inputs.lastIndex;
    }
    context = extractTexContext(raw.slice(offset), context);
    ordered.push(raw.slice(offset));
  }
  await visit(main);
  const combined = ordered.join('\n');
  Object.assign(context, collectTexNumbers(combined, context));

  // Collect citations from inline \bibitem entries and referenced .bib files.
  const citations: Record<string, CitationEntry> = Object.assign(Object.create(null), parseThebibliography(combined));
  const bibDirs = [...new Set([workdir, 'manuscript', ''])];
  let bibBytes = 0;
  for (const name of extractBibliographyFiles(combined)) {
    const fileName = path.extname(name) ? name : `${name}.bib`;
    for (const dir of bibDirs) {
      let absolute: string;
      try { absolute = await inside(root, dir ? path.join(dir, fileName) : fileName); }
      catch { continue; }
      const file = portable(path.relative(root, absolute));
      if (files.has(file)) break;
      const info = await stat(absolute).catch(() => undefined);
      if (!info || info.size > 5_000_000 || bibBytes + info.size > 10_000_000) break;
      bibBytes += info.size;
      const raw = await readFile(absolute, 'utf8');
      files.set(file, raw);
      Object.assign(citations, parseBibtex(raw));
      break;
    }
  }
  if (Object.keys(citations).length) context.citations = citations;
  return { context, files };
}
