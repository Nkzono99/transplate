export function stripComment(line: string): string {
  for (let i = 0; i < line.length; i++) {
    if (line[i] !== '%') continue;
    let slashes = 0;
    for (let j = i - 1; j >= 0 && line[j] === '\\'; j--) slashes++;
    if (slashes % 2 === 0) return line.slice(0, i);
  }
  return line;
}

export function readable(raw: string): string {
  return raw.split('\n').map(stripComment).join('\n')
    .replace(/\\(?:label|includegraphics|bibliography|bibliographystyle)\*?(?:\[[^\]]*\])*\{[^}]*\}/g, '')
    .replace(/\\(?:cite\w*|(?:eq)?ref)\*?(?:\[[^\]]*\])*\{([^}]*)\}/g, ' [$1] ')
    .replace(/\\(?:begin|end)\{[^}]*\}(?:\[[^\]]*\])?/g, '')
    .replace(/\\item\b(?:\s*\[[^\]]*\])?/g, ' ')
    .replace(/\\(?:textbf|textit|emph|caption|textrm|textsf|text|mbox|footnote)\*?(?:\[[^\]]*\])?\{/g, '{')
    .replace(/\\sffamily\b\s*/g, '')
    .replace(/\\(?:centering|small|footnotesize|noindent|maketitle|clearpage|newpage)\b/g, '')
    .replace(/\\([%&#_])/g, '$1')
    .replace(/\\([A-Za-z@]+)\*?(?:\{\})?/g, '$1')
    .replace(/[{}$]/g, '').replace(/~/g, ' ').replace(/\s+/g, ' ').trim();
}

export function normalize(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}
