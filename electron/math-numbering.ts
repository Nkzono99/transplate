import { HeadingNumbering } from './heading-numbering';
import { captionKey, equationKey, equationRows, expandTexMacros, groupAt, resolveTexReferences, stripTexComments } from '../src/shared/tex';
import type { EquationReference, TexContext } from '../src/shared/types';

function cleanEquationBody(raw: string) {
  return raw
    .replace(/\\(?:label|nonumber|notag)\s*(?:\{[^}]*\})?/g, '')
    .replace(/\\tag\*?\s*\{([^{}]|\{[^{}]*\})*\}/g, '')
    .trim();
}
function wrapEquation(environment: string, body: string) {
  const cleaned = cleanEquationBody(body);
  if (!cleaned) return '';
  const aligned = /^(?:align|eqnarray|flalign|alignat)/.test(environment);
  return `\\begin{${aligned ? 'aligned' : 'gathered'}}${cleaned}\\end{${aligned ? 'aligned' : 'gathered'}}`;
}

/** Standard counters provide a preview before compilation; compiled aux labels override it. */
export function collectTexNumbers(input: string, context: TexContext) {
  const source = stripTexComments(input);
  const headings = new HeadingNumbering(source);
  const references: Record<string, string> = Object.create(null), equations: Record<string, string[]> = Object.create(null), captions: Record<string, string> = Object.create(null);
  const equationLabels: Record<string, EquationReference> = Object.create(null);
  const begin = source.indexOf('\\begin{document}');
  const preamble = begin < 0 ? '' : source.slice(0, begin);
  const controls = preamble.split('\n').filter(line => /^\s*\\(?:setcounter|addtocounter|numberwithin|counterwithin)\b/.test(line)).join('\n');
  const raw = controls + '\n' + expandTexMacros(begin < 0 ? source : source.slice(begin), context.macros);
  let equation = 0, figure = 0, table = 0, within = '', section = '', chapter = '', current = '', float = 'figure';
  let parent = '', parentCounter = 0;
  let subequationLabels: string[] = [], subequationChunks: string[] = [];
  const command = /\\(begin|end|setcounter|addtocounter|numberwithin|counterwithin|chapter|section|subsection|subsubsection|appendix|captionof|caption|label|frontmatter|mainmatter|backmatter)(\*)?/g;
  for (let match; (match = command.exec(raw));) {
    const name = match[1]; let at = command.lastIndex;
    const arg = groupAt(raw, at);
    if ((name === 'begin' || name === 'end') && arg?.value === 'subequations') {
      if (name === 'begin') {
        equation++; parentCounter = equation; const prefix = within === 'section' ? section : chapter;
        parent = `${prefix ? `${prefix}.` : ''}${equation}`; current = parent; equation = 0;
        subequationLabels = []; subequationChunks = [];
      } else {
        if (subequationLabels.length && subequationChunks.length) {
          const combined = `\\begin{gathered}${subequationChunks.join('\\\\')}\\end{gathered}`;
          for (const label of subequationLabels) equationLabels[label] = { tex: combined, tag: parent ? `(${parent})` : undefined };
        }
        equation = parentCounter; parent = ''; subequationLabels = []; subequationChunks = [];
      }
      command.lastIndex = arg.end; continue;
    }
    if (name === 'appendix' || /^(?:front|main|back)matter$/.test(name)) { headings.control(`\\${name}`); continue; }
    if (name === 'setcounter' || name === 'addtocounter') {
      const value = arg && groupAt(raw, arg.end);
      if (arg && value) {
        const n = Number(value.value);
        if (Number.isInteger(n)) {
          if (arg.value === 'equation') equation = name === 'setcounter' ? n : equation + n;
          if (arg.value === 'figure') figure = name === 'setcounter' ? n : figure + n;
          if (arg.value === 'table') table = name === 'setcounter' ? n : table + n;
          headings.control(raw.slice(match.index, value.end));
        }
        command.lastIndex = value.end;
      }
      continue;
    }
    if (name === 'numberwithin' || name === 'counterwithin') {
      const parent = arg && groupAt(raw, arg.end);
      if (arg?.value === 'equation' && parent && ['section', 'chapter'].includes(parent.value)) within = parent.value;
      if (parent) command.lastIndex = parent.end;
      continue;
    }
    if (/^(?:chapter|(?:sub)*section)$/.test(name)) {
      const short = groupAt(raw, at, '[', ']'); const title = groupAt(raw, short?.end ?? at);
      const heading = headings.next(name, !!match[2]); current = heading.number ?? '';
      if (name === 'section' && !match[2]) section = current;
      if (name === 'chapter' && !match[2]) { chapter = current; section = ''; figure = table = 0; }
      if (name === 'chapter' && !match[2] && !within) equation = 0;
      if (within === name && !match[2]) equation = 0;
      if (title) command.lastIndex = title.end;
      continue;
    }
    if (name === 'begin' && arg && /^(?:equation|align|gather|multline|eqnarray|flalign|alignat)\*?$/.test(arg.value)) {
      const endToken = `\\end{${arg.value}}`, end = raw.indexOf(endToken, arg.end); if (end < 0) continue;
      const body = raw.slice(arg.end, end);
      const rows = equationRows(arg.value, body);
      const stripCols = (chunk: string) => arg.value.startsWith('alignat') ? chunk.replace(/^\s*\{[^}]*\}/, '') : chunk;
      const rowLabels: string[][] = [];
      const rowTags: string[] = [];
      const numbers = rows.map(row => {
        if (!row.trim()) { rowLabels.push([]); rowTags.push(''); return ''; }
        const tag = /\\tag(\*)?\s*/.exec(row); const explicit = tag && groupAt(row, tag.index + tag[0].length);
        const numbered = !explicit && !arg.value.endsWith('*') && !/\\(?:nonumber|notag)\b/.test(row);
        if (numbered) equation++;
        const prefix = within === 'section' ? section : within === 'chapter' ? chapter : chapter;
        const number = explicit?.value ?? (numbered ? parent ? `${parent}${String.fromCharCode(96 + equation)}` : `${prefix ? `${prefix}.` : ''}${equation}` : '');
        const labels = [...row.matchAll(/\\label\s*\{([^}]+)\}/g)].map(m => m[1]);
        rowLabels.push(labels);
        rowTags.push(number ? (tag?.[1] ? number : `(${number})`) : '');
        if (number) { current = number; for (const label of labels) references[label] = number; }
        return number;
      });
      // Capture KaTeX-ready source for every labelled equation (including preceding unnumbered continuation rows).
      for (let idx = 0; idx < rows.length; idx++) {
        if (!rowLabels[idx].length) continue;
        let first = idx;
        while (first > 0 && !numbers[first - 1] && !rowLabels[first - 1].length) first--;
        const chunk = rows.slice(first, idx + 1).map((r, offset) => first + offset === 0 ? stripCols(r) : r).join('\\\\');
        const tex = wrapEquation(arg.value, chunk);
        if (tex) for (const label of rowLabels[idx]) equationLabels[label] = { tex, tag: rowTags[idx] || undefined };
      }
      if (parent) {
        const blockTex = wrapEquation(arg.value, stripCols(body));
        if (blockTex) subequationChunks.push(blockTex);
      }
      equations[equationKey(arg.value, body)] = numbers;
      command.lastIndex = end + endToken.length; continue;
    }
    if (name === 'begin' && arg && /^(?:figure|table)\*?$/.test(arg.value)) float = arg.value.replace('*', '');
    if (name === 'caption' || name === 'captionof') {
      if (name === 'captionof' && arg) { float = arg.value; at = arg.end; }
      const short = groupAt(raw, at, '[', ']'); const caption = groupAt(raw, short?.end ?? at);
      if (!match[2]) current = `${chapter ? `${chapter}.` : ''}${float === 'table' ? ++table : ++figure}`;
      if (!match[2] && caption) captions[captionKey(float, caption.value)] = current;
      if (caption) command.lastIndex = caption.end;
      continue;
    }
    if (name === 'label' && arg) {
      if (current) references[arg.value] = current;
      if (parent && current === parent) subequationLabels.push(arg.value);
      command.lastIndex = arg.end;
    }
  }
  for (const entry of Object.values(equationLabels)) {
    entry.tex = resolveTexReferences(entry.tex, references);
  }
  return { references, equations, captions, equationLabels };
}

export function auxReferences(raw: string) {
  const references: Record<string, string> = Object.create(null);
  const command = /\\newlabel\s*/g;
  for (let match; (match = command.exec(raw));) {
    const key = groupAt(raw, command.lastIndex), fields = key && groupAt(raw, key.end), number = fields && groupAt(fields.value, 0);
    if (key && number && !key.value.endsWith('@cref')) references[key.value] = number.value;
    if (fields) command.lastIndex = fields.end;
  }
  return references;
}
