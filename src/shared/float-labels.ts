import { captionKey, expandTexMacros, groupAt, stripTexComments } from './tex';
import type { Language, ManuscriptHeading, TexContext } from './types';

type Name = 'figure' | 'table' | 'appendix';
const defaults: Record<Language, Record<Name, string>> = {
  ja: { figure: '図', table: '表', appendix: '付録' },
  en: { figure: 'Figure', table: 'Table', appendix: 'Appendix' },
};

/** `\figurename` and similar, when the manuscript redefines them as plain text. */
function texName(name: Name, language: Language, context?: TexContext) {
  const macro = context?.macros[`\\${name}name`];
  const body = macro && !macro.args ? macro.body.trim() : '';
  return body && !/[\\{}$]/.test(body) ? body : defaults[language][name];
}

/** Japanese classes join name and number (付録A, 図1); English ones put a space between. */
const joined = (name: string, number: string, language: Language) => language === 'ja' ? `${name}${number}` : `${name} ${number}`;

export function headingNumber(heading: ManuscriptHeading, language: Language, context?: TexContext) {
  if (!heading.number || !heading.appendix) return heading.number;
  return joined(texName('appendix', language, context), heading.number, language);
}

export interface CaptionSource { float: string; body: string; label?: string; starred: boolean }

/** The caption prefix shown in the PDF, e.g. 図1 or Table 2:. Compiled labels take precedence over source order. */
export function captionLabel(caption: CaptionSource, language: Language, context?: TexContext) {
  if (caption.starred || (caption.float !== 'figure' && caption.float !== 'table')) return;
  const number = (caption.label && context?.references?.[caption.label])
    ?? context?.captions?.[captionKey(caption.float, expandTexMacros(stripTexComments(caption.body), context.macros))];
  if (!number) return;
  const label = joined(texName(caption.float, language, context), number, language);
  return language === 'ja' ? `${label}　` : `${label}: `;
}

/** The float a caption belongs to, and the label that follows it. */
export function captionSource(raw: string, command: { index: number; type?: string; starred: boolean }, body: { value: string; end: number }): CaptionSource {
  let float = command.type;
  if (!float) {
    const floats = [...raw.slice(0, command.index).matchAll(/\\begin\s*\{(figure|table|wrapfigure|wraptable|sidewaysfigure|sidewaystable|subfigure|subtable)\*?\}/g)];
    const last = floats.at(-1)?.[1] ?? 'figure';
    float = /^sub/.test(last) ? last : last.replace(/^(?:wrap|sideways)/, '');
  }
  const rest = raw.slice(body.end), stop = rest.search(/\\caption|\\end\s*\{(?:figure|table|wrapfigure|wraptable|sidewaysfigure|sidewaystable)\*?\}/);
  const inside = /\\label\s*/.exec(body.value), after = /\\label\s*/.exec(stop < 0 ? rest : rest.slice(0, stop));
  const label = inside ? groupAt(body.value, inside.index + inside[0].length)?.value : after ? groupAt(rest, after.index + after[0].length)?.value : undefined;
  return { float, body: body.value, label: label?.trim(), starred: command.starred };
}
