import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { Language, Project } from '../shared/types';
import { FigureCache } from '../shared/figure-cache';

const PreviewContext = createContext<{ project: Project | null; language: Language; assets: FigureCache }>({ project: null, language: 'ja', assets: new FigureCache() });
export function PreviewProvider({ project, language, assetVersion = 0, children }: { project: Project | null; language: Language; assetVersion?: number; children: ReactNode }) {
  const assets = useMemo(() => new FigureCache(), [project?.root, assetVersion]);
  const value = useMemo(() => ({ project, language, assets }), [project, language, assets]);
  return <PreviewContext.Provider value={value}>{children}</PreviewContext.Provider>;
}
export const usePreview = () => useContext(PreviewContext);
