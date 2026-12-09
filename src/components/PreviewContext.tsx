import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { FigureAsset, Language, Project } from '../shared/types';

const PreviewContext = createContext<{ project: Project | null; language: Language; assets: Map<string, Promise<FigureAsset>> }>({ project: null, language: 'ja', assets: new Map() });
export function PreviewProvider({ project, language, children }: { project: Project | null; language: Language; children: ReactNode }) {
  const assets = useMemo(() => new Map<string, Promise<FigureAsset>>(), [project]);
  return <PreviewContext.Provider value={{ project, language, assets }}>{children}</PreviewContext.Provider>;
}
export const usePreview = () => useContext(PreviewContext);
