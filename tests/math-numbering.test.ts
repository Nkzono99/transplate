import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import katex from 'katex';
import { collectTexNumbers, auxReferences } from '../electron/math-numbering';
import { extractTexContext, texTokens } from '../src/shared/tex';
import { ProjectService } from '../electron/project';

test('standard equation numbers include rows, tags, suppressed numbers, subequations and appendix', () => {
  const raw = String.raw`\documentclass{article}
\numberwithin{equation}{section}
\begin{document}
\section{Model}\label{sec:model}
\begin{equation}x=1\label{eq:a}\end{equation}
\begin{align}a&=b\label{eq:b}\\c&=d\notag\\ e&=f\label{eq:c}\end{align}
\begin{equation}z=4\tag{A}\label{eq:tag}\end{equation}
\begin{equation}z=5\label{eq:d}\end{equation}
\begin{equation*}q=0\end{equation*}
\section{Next}
\begin{equation}y=1\label{eq:e}\end{equation}
\begin{subequations}\label{eq:group}
\begin{align}a&=1\label{eq:f}\\b&=2\label{eq:g}\end{align}
\end{subequations}
\begin{equation}y=3\label{eq:h}\end{equation}
\appendix\section{Proof}
\begin{equation}p=1\label{eq:i}\end{equation}
\end{document}`;
  const context = { ...extractTexContext(raw), ...collectTexNumbers(raw, extractTexContext(raw)) };
  assert.deepEqual({ ...context.references }, { 'sec:model': '1', 'eq:a': '1.1', 'eq:b': '1.2', 'eq:c': '1.3', 'eq:tag': 'A', 'eq:d': '1.4', 'eq:e': '2.1', 'eq:group': '2.2', 'eq:f': '2.2a', 'eq:g': '2.2b', 'eq:h': '2.3', 'eq:i': 'A.1' });
  assert.equal(texTokens(String.raw`Equation \eqref{eq:d}, section \ref{sec:model}.`, context).map(token => token.value).join(''), 'Equation (1.4), section 1.');
  const math = texTokens(raw, context).filter(token => token.kind === 'math');
  assert.ok(math.some(token => token.kind === 'math' && token.tags?.join(',') === '(1.2),,(1.3)'));
  for (const token of math) assert.doesNotThrow(() => katex.renderToString(token.value, { displayMode: true, throwOnError: true }));
});

test('nested alignment rows stay inside one equation and compiled aux labels survive comment-only edits', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'transplate-math-numbers-'));
  await cp('examples/demo-paper', root, { recursive: true });
  const main = path.join(root, 'manuscript/main.tex');
  await writeFile(main, (await readFile(main, 'utf8')).replace('\\end{document}', String.raw`\begin{equation}\begin{split}x&=1\\y&=2\end{split}\label{eq:custom}\end{equation}
\begin{equation}z=3\label{eq:next}\end{equation}
\end{document}`));
  await mkdir(path.join(root, 'build'), { recursive: true });
  await writeFile(path.join(root, 'build/main.aux'), String.raw`\newlabel{eq:custom}{{7a}{2}{Title}{equation.7a}{}}
\newlabel{eq:next}{{8}{3}{}{}{}}
\newlabel{eq:custom@cref}{{[equation][1][]7a}{[1][2][]2}}`);
  const service = new ProjectService(); const project = await service.open(root);
  assert.equal(project.documents.ja.tex?.references?.['eq:custom'], '7a');
  const tokens = texTokens(project.documents.ja.paragraphs.find(p => p.raw.includes('eq:custom'))!.raw, project.documents.ja.tex);
  assert.ok(tokens.some(token => token.kind === 'math' && token.tags?.[0] === '(7a)'));
  const paragraph = project.documents.ja.paragraphs.find(p => p.raw.includes('eq:custom'))!;
  const saved = await service.comment({ paragraphId: paragraph.id, expectedHash: paragraph.hash, quote: 'x=1', body: 'Clarify this equation.' });
  assert.equal(saved.documents.ja.tex?.references?.['eq:custom'], '7a');
  assert.deepEqual({ ...auxReferences(String.raw`\newlabel{a}{{1.2}{8}}`) }, { a: '1.2' });
});
