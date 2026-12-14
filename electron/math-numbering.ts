import { HeadingNumbering } from './heading-numbering';
import { captionKey, equationKey, equationRows, expandTexMacros, groupAt, stripTexComments } from '../src/shared/tex';
import type { TexContext } from '../src/shared/types';

/** Standard counters provide a preview before compilation; compiled aux labels override it. */
export function collectTexNumbers(input: string, context: TexContext) {
  const source = stripTexComments(input);
  const headings = new HeadingNumbering(source);
  const references: Record<string, string> = Object.create(null), equations: Record<string, string[]> = Object.create(null), captions: Record<string, string> = Object.create(null);
  const begin = source.indexOf('\\begin{document}');
  const preamble = begin < 0 ? '' : source.slice(0, begin);
  const controls = preamble.split('\n').filter(line => /^\s*\\(?:setcounter|addtocounter|numberwithin|counterwithin)\b/.test(line)).join('\n');
  const raw = controls + '\n' + expandTexMacros(begin < 0 ? source : source.slice(begin), context.macros);
  let equation = 0, figure = 0, table = 0, within = '', section = '', chapter = '', current = '', float = 'figure';
  let parent = '', parentCounter = 0;
  const command = /\\(begin|end|setcounter|addtocounter|numberwithin|counterwithin|chapter|section|subsection|subsubsection|appendix|captionof|caption|label|frontmatter|mainmatter|backmatter)(\*)?/g;
  for (let match; (match = command.exec(raw));) {
    const name = match[1]; let at = command.lastIndex;
    const arg = groupAt(raw, at);
    if ((name === 'begin' || name === 'end') && arg?.value === 'subequations') {
      if (name === 'begin') { equation++; parentCounter = equation; const prefix = within === 'section' ? section : chapter; parent = `${prefix ? `${prefix}.` : ''}${equation}`; current = parent; equation = 0; }
      else { equation = parentCounter; parent = ''; }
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
      const numbers = rows.map(row => {
        if (!row.trim()) return '';
        const tag = /\\tag(\*)?\s*/.exec(row); const explicit = tag && groupAt(row, tag.index + tag[0].length);
        const numbered = !explicit && !arg.value.endsWith('*') && !/\\(?:nonumber|notag)\b/.test(row);
        if (numbered) equation++;
        const prefix = within === 'section' ? section : within === 'chapter' ? chapter : chapter;
        const number = explicit?.value ?? (numbered ? parent ? `${parent}${String.fromCharCode(96 + equation)}` : `${prefix ? `${prefix}.` : ''}${equation}` : '');
        if (number) { current = number; for (const label of row.matchAll(/\\label\s*\{([^}]+)\}/g)) references[label[1]] = number; }
        return number;
      });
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
    if (name === 'label' && arg) { if (current) references[arg.value] = current; command.lastIndex = arg.end; }
  }
  return { references, equations, captions };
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
