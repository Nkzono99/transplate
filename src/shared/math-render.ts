import katex from 'katex';
import { previewMathMacros } from './tex';

/** Repeated symbols and flipped sentences reuse markup; retained strings stay bounded. */
export class MathRenderer {
  private entries = new Map<string, string>();
  private bytes = 0;
  constructor(private budget = 1024 * 1024, private limit = 256) {}
  get retainedBytes() { return this.bytes; }
  render(expression: string, display: boolean) {
    const key = `${display ? 'D' : 'I'}:${expression}`;
    const cached = this.entries.get(key);
    if (cached !== undefined) { this.entries.delete(key); this.entries.set(key, cached); return cached; }
    const html = katex.renderToString(expression, { macros: { ...previewMathMacros }, displayMode: display, throwOnError: false, trust: false, strict: false, maxExpand: 1000, output: 'htmlAndMathml' });
    const bytes = (key.length + html.length) * 2;
    if (bytes > this.budget) return html;
    while (this.entries.size && (this.bytes + bytes > this.budget || this.entries.size >= this.limit)) {
      const oldest = this.entries.keys().next().value!;
      this.bytes -= (oldest.length + this.entries.get(oldest)!.length) * 2; this.entries.delete(oldest);
    }
    this.entries.set(key, html); this.bytes += bytes;
    return html;
  }
}

export const mathRenderer = new MathRenderer();
