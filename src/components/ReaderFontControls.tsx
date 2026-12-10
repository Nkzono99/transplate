import { useMemo } from 'react';
import type { Language } from '../shared/types';
import { readerFonts, type ReaderFontSettings } from '../shared/reader-fonts';

const labels = { ja: '日本語', en: '英語' };
const samples = { ja: '電場が粒子の運動に与える影響を調べた。', en: 'Boundary conditions affect the motion of particles.' };

function detectInstalledFonts() {
  const canvas = document.createElement('canvas').getContext('2d');
  const installed = new Set<string>();
  if (!canvas) return installed;
  // Unknown local families resolve to the fallback, so their metrics stay identical.
  for (const language of ['ja', 'en'] as const) {
    const sample = `Wi1mM0 ${samples[language]}`;
    for (const font of readerFonts[language]) {
      const available = font.families.some(family => ['monospace', 'sans-serif'].some(fallback => {
        canvas.font = `32px ${fallback}`;
        const base = canvas.measureText(sample);
        canvas.font = `32px "${family}", ${fallback}`;
        const candidate = canvas.measureText(sample);
        return Math.abs(candidate.width - base.width) > .1 || candidate.actualBoundingBoxAscent !== base.actualBoundingBoxAscent;
      }));
      if (available) installed.add(font.id);
    }
  }
  return installed;
}

export function ReaderFontControls({ value, onChange }: { value: ReaderFontSettings; onChange(value: ReaderFontSettings): void }) {
  const installed = useMemo(detectInstalledFonts, []);
  function renderChoice(language: Language) {
    return <div key={language}>
      <label>{labels[language]}の本文フォント<select value={value[language]} onChange={event => onChange({ ...value, [language]: event.target.value })}>
        {readerFonts[language].map(font => {
          const missing = font.families.length > 0 && !installed.has(font.id);
          return <option key={font.id} value={font.id} disabled={missing}>{font.label}{missing ? '（未インストール）' : ''}</option>;
        })}
      </select></label>
      <p lang={language} className="font-preview manuscript-prose">{samples[language]}</p>
    </div>;
  }
  return <section className="reader-font-settings" aria-label="本文フォント">
    <h3>本文フォント</h3>
    <div className="reader-font-options">{renderChoice('ja')}{renderChoice('en')}</div>
  </section>;
}
