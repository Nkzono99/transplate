import { Fragment, memo, useMemo } from 'react';
import { tableRows, texTokens, type TableRule, type TexToken } from '../shared/tex';
import { mathRenderer } from '../shared/math-render';
import type { Language } from '../shared/types';
import { useTypesetting } from './PreviewContext';
import { Figure } from './Figure';
import { texListBlocks } from '../shared/tex-list';
import { TexList } from './TexList';

const MathPiece = memo(function MathPiece({ value, display, tags }: { value: string; display: boolean; tags?: string[] }) {
  const expression = value.replace(/\\(?:textcolor|colorbox)\s*\{[^}]*\}/g, '');
  const html = mathRenderer.render(expression, display);
  return <span className={display ? 'display-math' : 'inline-math'}><span dangerouslySetInnerHTML={{ __html: html }} />{tags && <span className="equation-tags">{tags.map((tag, index) => <span key={index}>{tag}</span>)}</span>}</span>;
});

const ruled = (rules: TableRule[], column: number, span: number) => rules.find(rule => rule.from < column + span && rule.to >= column)?.weight;

/** A grid of spans stays valid inside the sentence and paragraph markup, and still spans columns. */
const TexTable = memo(function TexTable({ spec, body, language, omitGraphics }: { spec: string; body: string; language: Language; omitGraphics: boolean }) {
  const rows = useMemo(() => tableRows(spec, body), [spec, body]);
  const columns = Math.max(1, ...rows.map(row => row.cells.reduce((end, cell) => Math.max(end, cell.column + cell.span - 1), 0)));
  return <span className="tex-table-scroll"><span className="tex-table" role="table" style={{ gridTemplateColumns: `repeat(${columns}, auto)` }}>{rows.map((row, index) =>
    <span className="tex-table-row" role="row" key={index}>{row.cells.map(cell => <span role="cell" key={cell.column} className="tex-table-cell"
      data-above={ruled(row.above, cell.column, cell.span)} data-below={ruled(row.below, cell.column, cell.span)} aria-colspan={cell.span > 1 ? cell.span : undefined}
      style={{ textAlign: cell.align, gridRow: index + 1, gridColumn: `${cell.column} / span ${cell.span}` }}>
      <TexContent raw={cell.raw} language={language} omitGraphics={omitGraphics} /></span>)}
    </span>)}</span></span>;
});

function TokenPieces({ pieces, language, omitGraphics = false }: { pieces: TexToken[]; language: Language; omitGraphics?: boolean }) {
  return <>{pieces.map((piece, index) => {
    if (piece.kind === 'text') return <Fragment key={index}>{piece.value}</Fragment>;
    if (piece.kind === 'graphic') return omitGraphics ? null : <Figure key={index} path={piece.value} options={piece.options} language={language} />;
    if (piece.kind === 'table') return <TexTable key={index} spec={piece.spec} body={piece.value} language={language} omitGraphics={omitGraphics} />;
    if (piece.kind === 'sup') return <sup key={index}><TexContent raw={piece.value} language={language} omitGraphics={omitGraphics} /></sup>;
    if (piece.kind === 'sub') return <sub key={index}><TexContent raw={piece.value} language={language} omitGraphics={omitGraphics} /></sub>;
    if (piece.kind === 'sans') return <span className="tex-sans" key={index}><TexContent raw={piece.value} language={language} omitGraphics={omitGraphics} /></span>;
    return <MathPiece key={index} value={piece.value} display={!!piece.display} tags={piece.tags} />;
  })}</>;
}
function graphicGroups(pieces: TexToken[]) {
  const groups: { prose: TexToken[]; graphic?: Extract<TexToken, { kind: 'graphic' }> }[] = [];
  let prose: TexToken[] = [];
  for (const piece of pieces) {
    if (piece.kind === 'graphic') { groups.push({ prose, graphic: piece }); prose = []; }
    else prose.push(piece);
  }
  groups.push({ prose }); return groups;
}

export const TexContent = memo(function TexContent({ raw, label, language: specifiedLanguage, omitGraphics = false, translation }: {
  raw: string; label?: string; language?: Language; omitGraphics?: boolean; translation?: { raw: string; language: Language };
}) {
  const { documents, language: currentLanguage } = useTypesetting();
  const language = specifiedLanguage ?? currentLanguage;
  const context = documents[language];
  const blocks = useMemo(() => texListBlocks(raw), [raw]);
  const pieces = useMemo(() => blocks ? [] : texTokens(raw, context), [raw, context, blocks]);
  const groups = useMemo(() => graphicGroups(pieces), [pieces]);
  const translated = useMemo(() => translation && groups.length > 1 ? texTokens(translation.raw, documents[translation.language]) : undefined, [translation?.raw, translation?.language, documents, groups]);
  const target = useMemo(() => translated && graphicGroups(translated), [translated]);
  if (blocks) return <TexList blocks={blocks} text={(start, end) => <p><TexContent raw={raw.slice(start, end)} language={language} omitGraphics={omitGraphics} /></p>}
    label={label => <TexContent raw={label} language={language} omitGraphics />} />;
  const prefix = label && <span className="caption-label">{label}</span>;
  if (omitGraphics || groups.length === 1) return <>{prefix}<TokenPieces pieces={pieces} language={language} omitGraphics={omitGraphics} /></>;
  const caption = Math.max(0, groups.findLastIndex(group => group.prose.some(piece => piece.kind !== 'text' || piece.value.trim())));
  return <>{groups.map((group, index) => <Fragment key={index}>
    <span lang={translation?.language} className={translated ? 'figure-prose sentence-translated-content manuscript-prose' : 'figure-prose'}>{index === caption && !translated && prefix}<TokenPieces
      pieces={target ? target.length === groups.length ? target[index].prose : index === caption ? translated!.filter(piece => piece.kind !== 'graphic') : [] : group.prose}
      language={translation?.language ?? language} omitGraphics /></span>
    {group.graphic && <Figure path={group.graphic.value} options={group.graphic.options} language={language} />}
  </Fragment>)}</>;
});
