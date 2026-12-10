import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import type { Language, Project, TexContext } from '../shared/types';
import { FigureCache } from '../shared/figure-cache';
import { SurfaceCache } from '../shared/surface-cache';
import type { FigureSurface } from './figure-surface';

const PreviewContext = createContext<{ project: Project | null; language: Language; assets: FigureCache; surfaces: SurfaceCache<FigureSurface> }>({ project: null, language: 'ja', assets: new FigureCache(), surfaces: new SurfaceCache() });
const TypesettingContext = createContext<{ language: Language; documents: Record<Language, TexContext | undefined> }>({ language: 'ja', documents: { ja: undefined, en: undefined } });
export function PreviewProvider({ project, language, assetVersion = 0, children }: { project: Project | null; language: Language; assetVersion?: number; children: ReactNode }) {
  const assets = useMemo(() => new FigureCache(), [project?.root, assetVersion]);
  const surfaces = useMemo(() => new SurfaceCache<FigureSurface>(), [assets]);
  useEffect(() => () => surfaces.clear(), [surfaces]);
  const value = useMemo(() => ({ project, language, assets, surfaces }), [project, language, assets, surfaces]);
  const definitions = useMemo(() => JSON.stringify([project?.documents.ja.tex, project?.documents.en.tex]), [project]);
  // Comment and Git refreshes do not change typesetting definitions.
  const typesetting = useMemo(() => ({ language, documents: { ja: project?.documents.ja.tex, en: project?.documents.en.tex } }), [language, definitions]);
  return <PreviewContext.Provider value={value}><TypesettingContext.Provider value={typesetting}>{children}</TypesettingContext.Provider></PreviewContext.Provider>;
}
export const usePreview = () => useContext(PreviewContext);
export const useTypesetting = () => useContext(TypesettingContext);
