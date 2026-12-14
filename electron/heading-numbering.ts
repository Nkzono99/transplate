/** Standard LaTeX section counters; labels come from source order, including inputs. */
export class HeadingNumbering {
  private counters = [0, 0, 0, 0, 0, 0];
  private chaptered: boolean;
  private appendix = false;
  private depth: number;
  private mainmatter = true;
  constructor(preamble: string) {
    const source = preamble.split('\n').map(stripComment).join('\n');
    const name = /\\documentclass(?:\[[^\]]*\])?\s*\{([^}]+)\}/.exec(source)?.[1] ?? '';
    this.chaptered = /book|report|memoir/i.test(name);
    this.depth = this.chaptered ? 2 : 3;
  }
  control(line: string) {
    if (/^\\(?:frontmatter|backmatter)\b/.test(line)) { this.mainmatter = false; return true; }
    if (/^\\mainmatter\b/.test(line)) { this.mainmatter = true; return true; }
    const counter = /^\\(setcounter|addtocounter)\s*\{(chapter|section|subsection|subsubsection|paragraph|subparagraph|secnumdepth)\}\s*\{(-?\d+)\}/.exec(line);
    if (counter) {
      const value = Number(counter[3]);
      if (counter[2] === 'secnumdepth') this.depth = counter[1] === 'setcounter' ? value : this.depth + value;
      else {
        const level = ['chapter', 'section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph'].indexOf(counter[2]);
        this.counters[level] = counter[1] === 'setcounter' ? value : this.counters[level] + value;
      }
      return true;
    }
    if (/^\\appendix\b/.test(line)) { this.appendix = true; this.counters.fill(0); return true; }
    return false;
  }
  next(kind: string, starred: boolean) {
    const level = ['chapter', 'section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph'].indexOf(kind);
    if (kind === 'chapter') this.chaptered = true;
    if (starred || level > this.depth || (kind === 'chapter' && !this.mainmatter)) return { level };
    this.counters[level]++; this.counters.fill(0, level + 1);
    const first = this.chaptered ? 0 : 1;
    const parts = this.counters.slice(first, level + 1).map(String);
    if (this.appendix) {
      let value = this.counters[first], label = '';
      while (value > 0) { value--; label = String.fromCharCode(65 + value % 26) + label; value = Math.floor(value / 26); }
      parts[0] = label;
      // Only the top level carries the appendix name, as in 付録 A / Appendix A; A.1 stays plain.
      if (level === first) return { level, number: label, appendix: true };
    }
    return { level, number: parts.join('.') };
  }
}
import { stripComment } from '../src/shared/manuscript-text';
