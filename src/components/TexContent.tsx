import { Fragment, memo, useMemo } from 'react';
import { texTokens } from '../shared/tex';
import { mathRenderer } from '../shared/math-render';
import type { Language } from '../shared/types';
import { useTypesetting } from './PreviewContext';
import { Figure } from './Figure';

const MathPiece = memo(function MathPiece({ value, display }: { value: string; display: boolean }) {
  const expression = value.replace(/\\(?:textcolor|colorbox)\s*\{[^}]*\}/g, '');
  const html = mathRenderer.render(expression, display);
  return <span className={display ? 'display-math' : 'inline-math'} dangerouslySetInnerHTML={{ __html: html }} />;
});

export const TexContent = memo(function TexContent({ raw, language: specifiedLanguage }: { raw: string; language?: Language }) {
  const { documents, language: currentLanguage } = useTypesetting();
  const language = specifiedLanguage ?? currentLanguage;
  const context = documents[language];
  const pieces = useMemo(() => texTokens(raw, context), [raw, context]);
  return <>{pieces.map((piece, index) => {
    if (piece.kind === 'text') return <Fragment key={index}>{piece.value}</Fragment>;
    if (piece.kind === 'graphic') return <Figure key={index} path={piece.value} options={piece.options} language={language} />;
    if (piece.kind === 'sup') return <sup key={index}><TexContent raw={piece.value} language={language} /></sup>;
    if (piece.kind === 'sub') return <sub key={index}><TexContent raw={piece.value} language={language} /></sub>;
    return <MathPiece key={index} value={piece.value} display={!!piece.display} />;
  })}</>;
});
