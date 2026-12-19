import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import katex from 'katex';
import { collectTexNumbers } from '../electron/math-numbering';
import { ProjectService } from '../electron/project';
import { extractBibliographyFiles, formatApaText, parseBibtex, parseThebibliography } from '../src/shared/bibliography';
import { extractTexContext, previewMathMacros, texTokens } from '../src/shared/tex';

test('BibTeX entries and inline bibitems parse into APA 7th citations', () => {
  const bib = String.raw`
@string{jcp = "Journal of Computational Physics"}
@article{hockney1988,
  author = {Hockney, Roger W. and Eastwood, James W.},
  title = {Computer Simulation Using Particles},
  journal = jcp,
  year = {1988},
  volume = {76},
  number = {2},
  pages = {101--125},
  doi = {10.1016/0021-9991(88)90101-5}
}
@inproceedings{muller2023,
  author = {M{\"u}ller, Jean-Luc and {World Health Organization} and 山田 太郎},
  editor = {Kim, Soo-Jin},
  title = {Boundary Conditions for {PIC} Codes},
  booktitle = {Proceedings of the Plasma Conference},
  year = 2023,
  pages = {45--52},
  publisher = {ACM}
}
`;
  const entries = parseBibtex(bib);
  assert.equal(formatApaText(entries.hockney1988), 'Hockney, R. W., & Eastwood, J. W. (1988). Computer Simulation Using Particles. Journal of Computational Physics, 76(2), 101–125. https://doi.org/10.1016/0021-9991(88)90101-5');
  assert.equal(entries.hockney1988.containerItalic, true);
  assert.equal(entries.muller2023.authors, 'Müller, J.-L., World Health Organization, & 山田 太郎');
  assert.match(formatApaText(entries.muller2023), /In Kim, S\.-J\. \(Ed\.\), Proceedings of the Plasma Conference \(pp\. 45–52\)\. ACM\./);

  const inline = parseThebibliography(String.raw`\begin{thebibliography}{9}\bibitem[Smith(2020)]{smith2020} Smith, A. \emph{Notes on fields}. 2020.\end{thebibliography}`);
  assert.equal(inline.smith2020.raw, 'Smith, A. Notes on fields. 2020.');
  assert.deepEqual(extractBibliographyFiles(String.raw`\bibliography{refs, extra}\addbibresource[location=local]{more.bib}`), ['refs', 'extra', 'more.bib']);
});

test('equation labels and citations emit interactive ref tokens while plain refs stay text', () => {
  const raw = String.raw`\documentclass{article}
\newcommand{\myvar}{\phi}
\begin{document}
\section{Model}\label{sec:model}
\begin{align}
  a &= \myvar \notag \\
    &= b + 1 \label{eq:chain} \\
  c &= d \label{eq:next}
\end{align}
\end{document}`;
  const base = extractTexContext(raw);
  const context = { ...base, ...collectTexNumbers(raw, base), citations: parseBibtex('@article{a2024, author={Doe, Jane}, title={Test}, journal={Nature}, year={2024}}') };
  assert.ok(context.equationLabels?.['eq:chain']);
  assert.ok(context.equationLabels['eq:chain'].tex.includes('\\phi') && context.equationLabels['eq:chain'].tex.includes('b + 1'));
  assert.ok(!context.equationLabels['eq:chain'].tex.includes('c &= d'));
  for (const eq of Object.values(context.equationLabels)) {
    assert.doesNotThrow(() => katex.renderToString(eq.tex, { macros: { ...previewMathMacros }, displayMode: true, throwOnError: true }));
  }

  const tokens = texTokens(String.raw`See \eqref{eq:chain}, \ref{sec:model}, and \citep[see][p.~2]{a2024, missing}.`, context);
  assert.equal(tokens.map(token => token.value).join(''), 'See (1), 1, and [a2024, missing] .');
  assert.deepEqual(tokens.filter(token => token.kind === 'ref'), [
    { kind: 'ref', value: '(1)', target: 'equation', key: 'eq:chain' },
    { kind: 'ref', value: 'a2024', target: 'cite', key: 'a2024' },
  ]);
});

test('ProjectService loads referenced .bib files and shares citations across languages', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'transplate-refs-'));
  await cp('examples/demo-paper', root, { recursive: true });
  await writeFile(path.join(root, 'manuscript/refs.bib'), '@article{birdsall1991, author={Birdsall, Charles K. and Langdon, A. Bruce}, title={Plasma Physics via Computer Simulation}, journal={IOP Publishing}, year={1991}}\n');
  const main = path.join(root, 'manuscript/main.tex');
  await writeFile(main, (await readFile(main, 'utf8')).replace('\\end{document}', '\\bibliography{refs}\n\\end{document}'));
  const results = path.join(root, 'manuscript/sections/results.tex');
  await writeFile(results, (await readFile(results, 'utf8')).replace('\\begin{equation}', '\\begin{equation}\\label{eq:err}'));
  const service = new ProjectService();
  const project = await service.open(root);
  assert.ok(project.documents.ja.tex?.equationLabels?.['eq:err']);
  assert.equal(project.documents.ja.tex?.citations?.['birdsall1991']?.year, '1991');
  assert.equal(project.documents.en.tex?.citations?.['birdsall1991']?.year, '1991');
});
