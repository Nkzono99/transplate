import type { TexContext, TexMacro } from './types';

export interface Group { value: string; end: number }
export function groupAt(raw: string, position: number, open = '{', close = '}'): Group | undefined {
  while (/\s/.test(raw[position] ?? '') && position < raw.length) position++;
  if (raw[position] !== open) return;
  const start = ++position; let depth = 1;
  for (; position < raw.length; position++) {
    if (raw[position] === '\\') { position++; continue; }
    if (raw[position] === open) depth++;
    if (raw[position] === close && --depth === 0) return { value: raw.slice(start, position), end: position + 1 };
  }
}

export function stripTexComments(raw: string) {
  return raw.split('\n').map(line => {
    for (let i = 0; i < line.length; i++) if (line[i] === '%') {
      let slashes = 0; for (let j = i - 1; j >= 0 && line[j] === '\\'; j--) slashes++;
      if (!(slashes % 2)) return line.slice(0, i);
    }
    return line;
  }).join('\n');
}

export function extractTexContext(raw: string, base: TexContext = { macros: {}, graphicsPaths: [] }): TexContext {
  const context: TexContext = { macros: { ...base.macros }, graphicsPaths: [...base.graphicsPaths] };
  raw = stripTexComments(raw);
  const commands = /\\(newcommand|renewcommand|providecommand|DeclareMathOperator|def|graphicspath)\*?/g;
  for (let match; (match = commands.exec(raw));) {
    let at = commands.lastIndex;
    if (match[1] === 'graphicspath') {
      const outer = groupAt(raw, at); if (!outer) continue;
      const paths = [...outer.value.matchAll(/\{([^{}]*)\}/g)].map(m => m[1]);
      context.graphicsPaths = [...new Set([...context.graphicsPaths, ...paths])];
      commands.lastIndex = outer.end; continue;
    }
    const named = groupAt(raw, at);
    const direct = /^\s*(\\[A-Za-z@]+)/.exec(raw.slice(at));
    const name = named?.value.trim() ?? direct?.[1];
    if (!name || !/^\\[A-Za-z@]+$/.test(name)) continue;
    at = named?.end ?? at + direct![0].length;
    let args = 0, optional: string | undefined;
    if (match[1] === 'def') {
      const parameters = /^[^{]*/.exec(raw.slice(at))![0];
      args = Math.max(0, ...[...parameters.matchAll(/#([1-9])/g)].map(m => +m[1])); at += parameters.length;
    } else {
      const count = groupAt(raw, at, '[', ']');
      if (count) { args = Number(count.value); at = count.end; const defaultValue = groupAt(raw, at, '[', ']'); if (defaultValue) { optional = defaultValue.value; at = defaultValue.end; } }
    }
    const body = groupAt(raw, at); if (!body || !Number.isInteger(args) || args > 9 || args < 0) continue;
    const definition: TexMacro = { args, body: match[1] === 'DeclareMathOperator' ? `\\operatorname{${body.value}}` : body.value, ...(optional === undefined ? {} : { optional }) };
    if (match[1] !== 'providecommand' || !context.macros[name]) context.macros[name] = definition;
    commands.lastIndex = body.end;
  }
  return context;
}

export function expandTexMacros(raw: string, macros: Record<string, TexMacro> = {}) {
  let expansions = 0;
  for (let pass = 0; pass < 20; pass++) {
    let changed = false, result = '';
    for (let i = 0; i < raw.length;) {
      const command = /^\\[A-Za-z@]+/.exec(raw.slice(i));
      const macro = command && Object.hasOwn(macros, command[0]) ? macros[command[0]] : undefined;
      if (!command || !macro || expansions >= 2000) { result += raw[i++]; continue; }
      let at = i + command[0].length;
      const args: string[] = [];
      if (macro.optional !== undefined) { const value = groupAt(raw, at, '[', ']'); args.push(value?.value ?? macro.optional); if (value) at = value.end; }
      let valid = true;
      while (args.length < macro.args) {
        while (at < raw.length && /\s/.test(raw[at])) at++;
        const value = groupAt(raw, at);
        if (value) { args.push(value.value); at = value.end; }
        else if (at < raw.length && raw[at] !== '\\') args.push(raw[at++]);
        else { valid = false; break; }
      }
      if (!valid) { result += raw[i++]; continue; }
      result += macro.body.replace(/#([1-9])/g, (_, n) => args[Number(n) - 1] ?? '');
      if (!macro.args && raw.slice(at, at + 2) === '{}') at += 2;
      i = at; changed = true; expansions++;
    }
    raw = result;
    if (raw.length > 500_000) return raw.slice(0, 500_000);
    if (!changed) break;
  }
  return raw;
}

export type TexToken = { kind: 'text' | 'math' | 'sup' | 'sub' | 'sans'; value: string; display?: boolean; tags?: string[] } | { kind: 'graphic'; value: string; options: string } | { kind: 'table'; value: string; spec: string };
export const equationKey = (environment: string, body: string) => `${environment}:${body.replace(/\s+/g, '')}`;
export const captionKey = (float: string, body: string) => `${float}:${body.replace(/\s+/g, '')}`;
export function equationRows(environment: string, body: string) {
  return /^(?:align|gather|eqnarray|flalign)/.test(environment) ? texRows(body) : [body];
}
/** Rows separated by `\\` outside groups and nested environments. */
function texRows(body: string) {
  const rows: string[] = []; let start = 0, braces = 0, nested = 0;
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '\\') {
      const command = /^\\(begin|end)\s*/.exec(body.slice(i));
      if (command) { const group = groupAt(body, i + command[0].length); if (group) { nested += command[1] === 'begin' ? 1 : -1; i = group.end - 1; continue; } }
      if (!braces && !nested && body[i + 1] === '\\') { rows.push(body.slice(start, i)); i++; const spacing = groupAt(body, i + 1, '[', ']'); if (spacing) i = spacing.end - 1; start = i + 1; }
      else i++;
    } else if (body[i] === '{') braces++;
    else if (body[i] === '}') braces = Math.max(0, braces - 1);
  }
  if (body.slice(start).trim()) rows.push(body.slice(start)); return rows;
}

export const tableEnvironments = /^(?:tabular\*?|tabularx|tabulary|longtable)$/;
export type TableAlign = 'left' | 'center' | 'right';
export interface TableRule { weight: 'heavy' | 'light'; from: number; to: number }
export interface TableCell { raw: string; span: number; align: TableAlign; column: number }
export interface TableRow { cells: TableCell[]; above: TableRule[]; below: TableRule[] }

/** Column alignments of a tabular preamble; widths and inserted material are not rendered. */
export function tableColumns(spec: string, depth = 0): TableAlign[] {
  const columns: TableAlign[] = [];
  for (let i = 0; i < spec.length;) {
    const char = spec[i++];
    if (char === '*') {
      const count = groupAt(spec, i), inner = count && groupAt(spec, count.end);
      if (inner && depth < 4) { const repeated = tableColumns(inner.value, depth + 1); for (let n = Math.min(Number(count.value) || 0, 100); n > 0; n--) columns.push(...repeated); i = inner.end; }
      continue;
    }
    if ('@!<>'.includes(char)) { i = groupAt(spec, i)?.end ?? i; continue; }
    if ('wW'.includes(char)) {
      const align = groupAt(spec, i), width = align && groupAt(spec, align.end);
      columns.push(align?.value.trim() === 'r' ? 'right' : align?.value.trim() === 'c' ? 'center' : 'left'); i = width?.end ?? align?.end ?? i; continue;
    }
    if ('pmb'.includes(char)) { columns.push('left'); i = groupAt(spec, i)?.end ?? i; continue; }
    if (/[A-Za-z]/.test(char)) columns.push(char === 'r' ? 'right' : char === 'c' || char === 'S' ? 'center' : 'left');
  }
  return columns;
}

const tableRule = /^\s*\\(toprule|midrule|bottomrule|hline|cline|cmidrule|specialrule|addlinespace|morecmidrules|endfirsthead|endhead|endfoot|endlastfoot)\b\*?/;
function splitCells(row: string) {
  const cells: string[] = []; let start = 0, braces = 0;
  for (let i = 0; i < row.length; i++) {
    if (row[i] === '\\') i++;
    else if (row[i] === '{') braces++;
    else if (row[i] === '}') braces = Math.max(0, braces - 1);
    else if (row[i] === '&' && !braces) { cells.push(row.slice(start, i)); start = i + 1; }
  }
  cells.push(row.slice(start)); return cells;
}

/** Rows, cells and booktabs/hline rules of a tabular body. Row spans are shown in their first row. */
export function tableRows(spec: string, body: string): TableRow[] {
  const columns = tableColumns(spec), width = Math.max(1, columns.length);
  const rows: TableRow[] = []; let pending: TableRule[] = [];
  for (let text of texRows(body.replace(/\\tabularnewline\b/g, '\\\\'))) {
    for (let rule; (rule = tableRule.exec(text));) {
      let at = rule[0].length, from = 1, to = width;
      if (rule[1] === 'cmidrule') { const trim = /^\s*\([^)]*\)/.exec(text.slice(at)); if (trim) at += trim[0].length; }
      if (rule[1] === 'cmidrule' || rule[1] === 'cline') {
        const range = groupAt(text, at); if (range) { at = range.end; const [a, b] = range.value.split('-').map(Number); if (a > 0) { from = a; to = b >= a ? b : a; } }
      }
      if (rule[1] === 'specialrule') for (let n = 0; n < 3; n++) at = groupAt(text, at)?.end ?? at;
      if (rule[1] === 'addlinespace') at = groupAt(text, at, '[', ']')?.end ?? at;
      if (!/^(?:addlinespace|morecmidrules|end)/.test(rule[1])) pending.push({ weight: /^(?:top|bottom|special)rule$/.test(rule[1]) ? 'heavy' : 'light', from, to });
      text = text.slice(at);
    }
    if (!text.trim()) continue;
    let column = 1;
    const cells = splitCells(text).map(cell => {
      let raw = cell.trim(), span = 1, align = columns[column - 1] ?? 'left';
      const multi = /^\\multicolumn\s*/.exec(raw);
      const count = multi && groupAt(raw, multi[0].length), columnSpec = count && groupAt(raw, count.end), content = columnSpec && groupAt(raw, columnSpec.end);
      if (content) { span = Math.max(1, Math.min(Number(count!.value) || 1, 100)); align = tableColumns(columnSpec!.value)[0] ?? align; raw = content.value; }
      const rowSpan = /^\\multirow\*?\s*/.exec(raw);
      if (rowSpan) {
        let at = groupAt(raw, rowSpan[0].length)?.end;
        if (at !== undefined) { at = groupAt(raw, at, '[', ']')?.end ?? at; const box = groupAt(raw, at); const value = box && groupAt(raw, box.end); if (value) raw = value.value; }
      }
      const result = { raw, span, align, column }; column += span; return result;
    });
    rows.push({ cells, above: pending, below: [] }); pending = [];
  }
  if (rows.length) rows.at(-1)!.below = pending;
  return rows;
}
/** End of the environment begun before `from`, counting nested environments of the same name. */
function environmentEnd(raw: string, name: string, from: number) {
  const pattern = /\\(begin|end)\s*\{([^}]*)\}/g; pattern.lastIndex = from;
  for (let depth = 1, match; (match = pattern.exec(raw));) {
    if (match[2] !== name) continue;
    if (match[1] === 'begin') depth++;
    else if (--depth === 0) return { start: match.index, end: pattern.lastIndex };
  }
}
export function resolveTexReferences(raw: string, references: Record<string, string> = {}) {
  return raw.replace(/\\(eqref|ref)\*?\s*\{([^}]+)\}/g, (_, name, label) => {
    const number = Object.hasOwn(references, label) ? references[label] : '??'; return name === 'eqref' ? `(${number})` : number;
  });
}
const symbols: Record<string, string> = {
  textmu: 'µ', micro: 'µ', textdegree: '°', textcelsius: '°C', texttimes: '×', AA: 'Å',
  textendash: '–', textemdash: '—', textasciitilde: '~', textasciicircum: '^', textbackslash: '\\',
  LaTeX: 'LaTeX', TeX: 'TeX', ldots: '…', dots: '…', quad: ' ', qquad: ' ',
};
const mathEnvironments: Record<string, string> = {
  equation: 'gathered', 'equation*': 'gathered', align: 'aligned', 'align*': 'aligned',
  gather: 'gathered', 'gather*': 'gathered', multline: 'gathered', 'multline*': 'gathered',
  eqnarray: 'aligned', 'eqnarray*': 'aligned', flalign: 'aligned', 'flalign*': 'aligned',
  alignat: 'alignedat', 'alignat*': 'alignedat', displaymath: 'gathered', math: '',
};

export function texTokens(input: string, context?: TexContext): TexToken[] {
  const raw = expandTexMacros(stripTexComments(input), context?.macros)
    .replace(/&#(?:x([0-9a-f]+)|(\d+));/gi, (all, hex, decimal) => { const n = parseInt(hex ?? decimal, hex ? 16 : 10); return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all; })
    .replace(/&nbsp;/g, ' ').replace(/&micro;/g, 'µ').replace(/&amp;/g, '&');
  const tokens: TexToken[] = [];
  let carry = '';
  const flush = () => { if (carry) { tokens.push({ kind: 'text', value: carry.replace(/\s+/g, ' ') }); carry = ''; } };
  const math = (value: string, display = false, tags?: string[]) => {
    const explicit = /\\tag(\*)?\s*/.exec(value), tag = explicit && groupAt(value, explicit.index + explicit[0].length);
    if (!tags && display && tag) tags = [explicit![1] ? tag.value : `(${tag.value})`];
    flush(); tokens.push({ kind: 'math', value: resolveTexReferences(value.replace(/\\(?:label|nonumber|notag)\s*(?:\{[^}]*\})?/g, '').replace(/\\tag\*?\s*\{([^{}]|\{[^{}]*\})*\}/g, ''), context?.references), display, ...(tags?.some(Boolean) ? { tags } : {}) });
  };
  function closing(delimiter: string, start: number) {
    for (let at = start; (at = raw.indexOf(delimiter, at)) >= 0; at += delimiter.length) {
      let slashes = 0; for (let i = at - 1; i >= 0 && raw[i] === '\\'; i--) slashes++;
      if (!(slashes % 2)) return at;
    }
    return -1;
  }
  for (let i = 0; i < raw.length;) {
    if (raw[i] === '$') {
      const delimiter = raw[i + 1] === '$' ? '$$' : '$'; const end = closing(delimiter, i + delimiter.length);
      if (end >= 0) { math(raw.slice(i + delimiter.length, end), delimiter === '$$'); i = end + delimiter.length; continue; }
    }
    if (raw.slice(i, i + 2) === '\\(' || raw.slice(i, i + 2) === '\\[') {
      const display = raw[i + 1] === '['; const end = raw.indexOf(display ? '\\]' : '\\)', i + 2);
      if (end >= 0) { math(raw.slice(i + 2, end), display); i = end + 2; continue; }
    }
    const command = /^\\([A-Za-z@]+|.)\*?/.exec(raw.slice(i));
    if (command) {
      const name = command[1]; let at = i + command[0].length;
      const argument = groupAt(raw, at);
      if (name === 'begin' && argument && Object.hasOwn(mathEnvironments, argument.value)) {
        const endToken = `\\end{${argument.value}}`, end = raw.indexOf(endToken, argument.end);
        if (end >= 0) {
          const env = mathEnvironments[argument.value], body = raw.slice(argument.end, end);
          const rows = equationRows(argument.value, body);
          const numbers = context?.equations?.[equationKey(argument.value, body)];
          const tags = rows.map((row, index) => {
            const tag = /\\tag(\*)?\s*/.exec(row), explicit = tag && groupAt(row, tag.index + tag[0].length);
            if (!explicit && (argument.value.endsWith('*') || /\\(?:nonumber|notag)\b/.test(row))) return '';
            const label = /\\label\s*\{([^}]+)\}/.exec(row)?.[1];
            const number = explicit?.value ?? (label && context?.references?.[label]) ?? numbers?.[index];
            return number ? tag?.[1] ? number : `(${number})` : '';
          });
          math(env ? `\\begin{${env}}${body}\\end{${env}}` : body, argument.value !== 'math', tags); i = end + endToken.length; continue;
        }
      }
      if (name === 'begin' && argument && tableEnvironments.test(argument.value)) {
        let start = argument.end;
        if (argument.value !== 'tabular' && argument.value !== 'longtable') start = groupAt(raw, start)?.end ?? start;
        start = groupAt(raw, start, '[', ']')?.end ?? start;
        const spec = groupAt(raw, start), end = spec && environmentEnd(raw, argument.value, spec.end);
        if (end) { flush(); tokens.push({ kind: 'table', value: raw.slice(spec.end, end.start), spec: spec.value }); i = end.end; continue; }
      }
      if (name === 'includegraphics') {
        const options = groupAt(raw, at, '[', ']'); if (options) at = options.end;
        const file = groupAt(raw, at);
        if (file) { flush(); tokens.push({ kind: 'graphic', value: file.value, options: options?.value ?? '' }); i = file.end; continue; }
      }
      if (name === 'ensuremath' && argument) { math(argument.value); i = argument.end; continue; }
      if (name === 'textsf' && argument) { flush(); tokens.push({ kind: 'sans', value: argument.value }); i = argument.end; continue; }
      if (name === 'item') { const label = groupAt(raw, at, '[', ']'); carry += ' '; i = label?.end ?? at; continue; }
      if (['textsuperscript', 'textsubscript', 'sp', 'sb'].includes(name) && argument) { flush(); tokens.push({ kind: name === 'textsubscript' || name === 'sb' ? 'sub' : 'sup', value: argument.value }); i = argument.end; continue; }
      if (['label', 'bibliography', 'bibliographystyle', 'vspace', 'hspace', 'color', 'setlength'].includes(name) && argument) { i = argument.end; continue; }
      if (['begin', 'end'].includes(name) && argument) { const options = groupAt(raw, argument.end, '[', ']'); i = options?.end ?? argument.end; continue; }
      if (name === 'caption' || name === 'captionof') {
        if (name === 'captionof' && argument) at = argument.end;
        const options = groupAt(raw, at, '[', ']'); if (options) at = options.end;
        const caption = groupAt(raw, at); if (caption) { flush(); tokens.push(...texTokens(caption.value, context)); i = caption.end; continue; }
      }
      if (name === 'textcolor' || name === 'colorbox') { if (argument) { i = argument.end; continue; } }
      if (/^(?:cite\w*|(?:eq)?ref)$/.test(name)) {
        const option = groupAt(raw, at, '[', ']'); if (option) at = option.end;
        const ref = groupAt(raw, at); if (ref) { carry += name.startsWith('cite') ? ` [${ref.value}] ` : resolveTexReferences(`\\${name}{${ref.value}}`, context?.references); i = ref.end; continue; }
      }
      if (['textbf', 'textit', 'emph', 'textrm', 'textnormal', 'text', 'mbox', 'footnote', 'url'].includes(name) && argument) { flush(); tokens.push(...texTokens(argument.value, context)); i = argument.end; continue; }
      if (Object.hasOwn(symbols, name)) { carry += symbols[name]; i = at; if (raw.slice(i, i + 2) === '{}') i += 2; continue; }
      if (/^[%&#_$ {}]$/.test(name)) { carry += name; i = at; continue; }
      if ([',', ';', ':', '!', '\\', 'par'].includes(name)) { carry += ' '; i = at; continue; }
      if (['centering', 'small', 'footnotesize', 'noindent', 'raggedright', 'protect'].includes(name)) { i = at; continue; }
      carry += command[0]; i = at; continue;
    }
    if (raw[i] === '^' || raw[i] === '_') {
      const argument = groupAt(raw, i + 1), single = /^[+-]?\d+|^[A-Za-z]/.exec(raw.slice(i + 1));
      if (argument || single) { flush(); tokens.push({ kind: raw[i] === '^' ? 'sup' : 'sub', value: argument?.value ?? single![0] }); i = argument?.end ?? i + 1 + single![0].length; continue; }
    }
    const legacyPower = raw[i] === '`' && /[A-Za-zµΩ]/.test(raw[i - 1] ?? '') ? /^`([+-]?\d+)`/.exec(raw.slice(i)) : null;
    if (legacyPower) { flush(); tokens.push({ kind: 'sup', value: legacyPower[1] }); i += legacyPower[0].length; continue; }
    if (raw[i] !== '{' && raw[i] !== '}') carry += raw[i] === '~' ? '\u00a0' : raw[i];
    i++;
  }
  flush(); return tokens;
}

export const previewMathMacros: Record<string, string> = { '\\textmu': '\\mu', '\\textdegree': '{}^{\\circ}', '\\textcelsius': '{}^{\\circ}\\mathrm{C}' };
