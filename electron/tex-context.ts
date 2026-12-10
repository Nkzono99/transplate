import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { extractTexContext, stripTexComments } from '../src/shared/tex';
import type { TexContext } from '../src/shared/types';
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
  Object.assign(context, collectTexNumbers(ordered.join('\n'), context));
  return { context, files };
}
