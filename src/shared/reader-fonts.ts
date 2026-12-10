import type { Language } from './types';

interface ReaderFont { id: string; label: string; families: string[]; weight?: number }
export type ReaderFontSettings = Record<Language, string>;
export const readerFonts: Record<Language, ReaderFont[]> = {
  ja: [
    { id: 'default', label: '標準（游明朝）', families: [] },
    { id: 'noto-serif', label: 'Noto Serif JP Medium', families: ['Noto Serif JP'], weight: 500 },
    { id: 'biz-mincho', label: 'BIZ UDP明朝', families: ['BIZ UDPMincho', 'BIZ UDP明朝'] },
    { id: 'hiragino', label: 'ヒラギノ明朝', families: [
      'Hiragino Mincho ProN', 'Hiragino Mincho ProN W3', 'ヒラギノ明朝 ProN W3',
      'Hiragino Mincho Pr6N', 'ヒラギノ明朝 Pr6N W3', 'Hiragino Mincho Pro', 'ヒラギノ明朝 Pro W3',
      'Hiragino Mincho StdN', 'ヒラギノ明朝 StdN W4',
    ] },
  ],
  en: [
    { id: 'default', label: '標準（従来の表示）', families: [] },
    { id: 'georgia', label: 'Georgia', families: ['Georgia'] },
    { id: 'cambria', label: 'Cambria', families: ['Cambria'] },
    { id: 'stix', label: 'STIX Two Text', families: ['STIX Two Text'] },
  ],
};

export const readerFont = (language: Language, id: string) => readerFonts[language].find(font => font.id === id) ?? readerFonts[language][0];

export function readReaderFonts(raw: string | null): ReaderFontSettings {
  try {
    const saved = JSON.parse(raw ?? '{}');
    return { ja: readerFont('ja', saved?.ja).id, en: readerFont('en', saved?.en).id };
  } catch { return { ja: 'default', en: 'default' }; }
}

export function readerFontStyle(language: Language, id: string) {
  const font = readerFont(language, id);
  const fallback = language === 'ja' ? '"Yu Mincho", Georgia, serif' : 'Georgia, serif';
  return {
    family: font.families.length ? `${font.families.map(family => `"${family}"`).join(', ')}, ${fallback}` : undefined,
    weight: font.weight,
  };
}
