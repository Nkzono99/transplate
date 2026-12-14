import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readManuscript } from '../electron/manuscript';
import { headingNumber } from '../src/shared/float-labels';

async function document(source: string, inputs: Record<string, string> = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'transplate-headings-'));
  await writeFile(path.join(root, 'main.tex'), source);
  for (const [name, content] of Object.entries(inputs)) await writeFile(path.join(root, name), content);
  return readManuscript(root, 'main.tex', 'ja');
}

test('section numbers follow input order, star headings, duplicate titles, counters and appendix', async () => {
  const result = await document(String.raw`% \documentclass{book}
\documentclass{article}
\begin{document}
\section{Intro}
First text.

\input{part}
\section*{Notes}
Unnumbered text.

\section{Intro}
Repeated title.

\setcounter{section}{4}
\section{Later}
Counter text.

\appendix
\section{Extra}
Appendix text.
\end{document}`, { 'part.tex': '\\subsection{Model}\nModel text.\n\n\\subsubsection{Details}\nDetails text.\n' });
  assert.deepEqual(result.headings.map(h => h.number), ['1', '1.1', '1.1.1', undefined, '2', '5', 'A']);
  assert.deepEqual(result.headings.map(h => headingNumber(h, 'ja')), ['1', '1.1', '1.1.1', undefined, '2', '5', '付録A']);
  assert.equal(headingNumber(result.headings[6], 'en'), 'Appendix A');
  assert.equal(new Set(result.headings.map(h => h.id)).size, 7);
  assert.ok(result.headings.every(h => result.paragraphs.some(p => p.id === h.paragraphId)));
  assert.equal(result.paragraphs[1].section, 'Model');
});

test('chapter hierarchy, front matter and secnumdepth match standard book numbering', async () => {
  const result = await document(String.raw`\documentclass{book}
\begin{document}
\frontmatter
\chapter{Preface}
Preface text.

\mainmatter
\chapter{First}
\section{Setup}
\subsection{Model}
\subsubsection{Detail}
First text.

\chapter{Second}
\section{Setup}
Second text.

\appendix
\chapter{Proofs}
\section{Bound}
Appendix text.
\end{document}`);
  assert.deepEqual(result.headings.map(h => h.number), [undefined, '1', '1.1', '1.1.1', undefined, '2', '2.1', 'A', 'A.1']);
  assert.equal(result.headings[1].paragraphId, result.headings[4].paragraphId);
});

test('abstract stays unnumbered and multiline heading titles do not enter paragraph text', async () => {
  const result = await document(String.raw`\documentclass{article}
\begin{document}
\begin{abstract}
Summary text.
\end{abstract}
\setcounter{secnumdepth}{1}
\section[Short]{A title
with {nested} words}\label{sec:intro}
Body text.

\subsection{Not numbered}
More text.
\end{document}`);
  assert.deepEqual(result.headings.map(h => h.number), [undefined, '1', undefined]);
  assert.equal(result.headings[1].title, 'A title with nested words');
  assert.equal(result.paragraphs[1].text, 'Body text.');
});
