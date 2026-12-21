import { Fragment, memo, useMemo } from 'react';
import { tableRows, texTokens, type TexToken } from '../shared/tex';
import { TexTable } from './TexTable';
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

/** Tables outside the list/table block structure, such as inside a `\resizebox` group. */
function TokenTable({ spec, body, language, omitGraphics }: { spec: string; body: string; language: Language; omitGraphics: boolean }) {
  const rows = useMemo(() => tableRows(spec, body), [spec, body]);
  return <TexTable rows={rows} cell={cell => <TexContent raw={cell.raw} language={language} omitGraphics={omitGraphics} />} />;
}

function TokenPieces({ pieces, language, omitGraphics = false }: { pieces: TexToken[]; language: Language; omitGraphics?: boolean }) {
  return <>{pieces.map((piece, index) => {
    if (piece.kind === 'text') return <Fragment key={index}>{piece.value}</Fragment>;
    if (piece.kind === 'graphic') return omitGraphics ? null : <Figure key={index} path={piece.value} options={piece.options} language={language} />;
    if (piece.kind === 'table') return <TokenTable key={index} spec={piece.spec} body={piece.value} language={language} omitGraphics={omitGraphics} />;
    if (piece.kind === 'sup') return <sup key={index}><TexContent raw={piece.value} language={language} omitGraphics={omitGraphics} /></sup>;
    if (piece.kind === 'sub') return <sub key={index}><TexContent raw={piece.value} language={language} omitGraphics={omitGraphics} /></sub>;
    if (piece.kind === 'sans') return <span className="tex-sans" key={index}><TexContent raw={piece.value} language={language} omitGraphics={omitGraphics} /></span>;
    if (piece.kind === 'diff') return piece.change === 'add'
      ? <ins key={index} className="diff-add"><TokenPieces pieces={piece.pieces} language={language} omitGraphics={omitGraphics} /></ins>
      : <del key={index} className="diff-remove"><TokenPieces pieces={piece.pieces} language={language} omitGraphics /></del>;
    if (piece.kind === 'ref') return <span className="tex-ref" key={index} data-ref-kind={piece.target} data-ref-key={piece.key} data-ref-lang={language} role="button" tabIndex={0} aria-haspopup="dialog">{piece.value}</span>;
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
