import katex from 'katex';
import { Fragment, memo, useMemo } from 'react';
import { texTokens, previewMathMacros } from '../shared/tex';
import type { Language } from '../shared/types';
import { usePreview } from './PreviewContext';
import { Figure } from './Figure';

export const TexContent = memo(function TexContent({ raw, language: specifiedLanguage }: { raw: string; language?: Language }) {
  const { project, language: currentLanguage } = usePreview();
  const language = specifiedLanguage ?? currentLanguage;
  const context = project?.documents[language].tex;
  const pieces = useMemo(() => texTokens(raw, context), [raw, context]);
  return <>{pieces.map((piece, index) => {
    if (piece.kind === 'text') return <Fragment key={index}>{piece.value}</Fragment>;
    if (piece.kind === 'graphic') return <Figure key={index} path={piece.value} options={piece.options} language={language} />;
    if (piece.kind === 'sup') return <sup key={index}><TexContent raw={piece.value} language={language} /></sup>;
    if (piece.kind === 'sub') return <sub key={index}><TexContent raw={piece.value} language={language} /></sub>;
    const expression = piece.value.replace(/\\(?:textcolor|colorbox)\s*\{[^}]*\}/g, '');
    const html = katex.renderToString(expression, { macros: { ...previewMathMacros }, displayMode: piece.display, throwOnError: false, trust: false, strict: false, maxExpand: 1000, output: 'htmlAndMathml' });
    return <span key={index} className={piece.display ? 'display-math' : 'inline-math'} dangerouslySetInnerHTML={{ __html: html }} />;
  })}</>;
});
