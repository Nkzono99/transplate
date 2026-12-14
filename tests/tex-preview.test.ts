import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, writeFile, realpath, symlink, unlink } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import katex from 'katex';
import { extractTexContext, expandTexMacros, groupAt, previewMathMacros, tableRows, texTokens } from '../src/shared/tex';
import { splitSentences } from '../src/shared/sentences';
import { texListBlocks } from '../src/shared/tex-list';
import { captionLabel } from '../src/shared/float-labels';
import { collectTexNumbers } from '../electron/math-numbering';
import { ProjectService } from '../electron/project';

test('balanced TeX groups preserve nested definitions and ignore escaped braces', () => {
  assert.deepEqual(groupAt('  {outer{inner}\\}tail} rest', 0), { value: 'outer{inner}\\}tail', end: 22 });
});

test('textcomp units, numeric entities and legacy exponents render as text and superscripts', () => {
  const tokens = texTokens('&#x20;\\textmu A/m`2`, solar; \\textmu A/m$^2$; m\\textsuperscript{-3}.');
  assert.ok(tokens.some(t => t.kind === 'text' && t.value.includes('µ A/m')));
  assert.ok(tokens.some(t => t.kind === 'sup' && t.value === '2'));
  assert.ok(tokens.some(t => t.kind === 'sup' && t.value === '-3'));
  assert.ok(!tokens.some(t => t.value.includes('textmu') || t.value.includes('&#')));
});

test('math delimiters handle escaped dollars, multiline math and display environments', () => {
  const tokens = texTokens('Cost \\$5. $x+\ny$; \\(z^2\\) \\[a+b\\] \\begin{multline}x=y+z\\\\+w\\end{multline}');
  const math = tokens.filter(t => t.kind === 'math');
  assert.equal(math.length, 4);
  assert.ok(tokens.some(t => t.kind === 'text' && t.value.includes('$5')));
  for (const token of math) assert.doesNotThrow(() => katex.renderToString(token.value, { macros: { ...previewMathMacros }, throwOnError: true }));
});

test('nested parameter macros and optional arguments expand without exposing control sequences', () => {
  const context = extractTexContext('\\newcommand{\\nSW}{20}\n\\newcommand{\\density}[1]{#1\\,\\mathrm{cm}^{-3}}\n\\newcommand{\\value}[2][x]{#1=#2}\n\\graphicspath{{../figures/}{../plots/}}');
  assert.equal(expandTexMacros('\\nSW{}', context.macros), '20');
  assert.equal(expandTexMacros('\\value{2}', context.macros), 'x=2');
  const token = texTokens('$\\density{\\nSW}$', context).find(t => t.kind === 'math')!;
  assert.ok(!token.value.includes('density') && token.value.includes('20'));
  assert.doesNotThrow(() => katex.renderToString(token.value, { throwOnError: true }));
  assert.deepEqual(context.graphicsPaths, ['../figures/', '../plots/']);
});

test('graphic tokens retain their paths, options and captions', () => {
  const tokens = texTokens('\\begin{figure}[ht]\\centering\n\\includegraphics[width=0.8\\linewidth,page=2]{plot/plot}\n\\caption{Value $x^2$ and \\textmu A.}\\label{fig:plot}\\end{figure}');
  assert.deepEqual(tokens.find(t => t.kind === 'graphic'), { kind: 'graphic', value: 'plot/plot', options: 'width=0.8\\linewidth,page=2' });
  assert.ok(tokens.some(t => t.kind === 'math' && t.value === 'x^2'));
  assert.ok(!tokens.some(t => t.value.includes('label')));
});

test('project preamble and shared numbers supply macros, graphicspath and image-only paragraphs', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'transplate-figures-'));
  await cp('examples/demo-paper', root, { recursive: true });
  await mkdir(path.join(root, 'figures'), { recursive: true });
  await writeFile(path.join(root, 'figures/plot.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="teal"/></svg>');
  const main = path.join(root, 'manuscript/main.tex');
  await writeFile(main, (await readFile(main, 'utf8')).replace('\\begin{document}', '\\input{numbers}\n\\graphicspath{{../figures/}}\n\\begin{document}').replace('\\end{document}', '\\section{Inline label}\\label{sec:label}\n\n\\includegraphics{plot}\n\n\\end{document}'));
  await writeFile(path.join(root, 'manuscript/numbers.tex'), '\\newcommand{\\densityValue}{42}\n');
  const service = new ProjectService(); const project = await service.open(root);
  assert.equal(project.documents.ja.tex?.macros['\\densityValue'].body, '42');
  assert.ok(project.documents.ja.paragraphs.some(p => p.raw.includes('includegraphics')));
  assert.ok(project.documents.ja.paragraphs.some(p => p.section === 'Inline label'));
  assert.ok(!project.documents.ja.paragraphs.some(p => p.section.includes('labelsec:')));
  const asset = await service.figure({ root: project.root, language: 'ja', path: 'plot' });
  assert.equal(asset.mime, 'image/svg+xml');
  assert.equal(asset.file, 'figures/plot.svg');
  assert.ok(Buffer.from(asset.data).toString('utf8').includes('<svg'));
  await assert.rejects(service.figure({ root: 'old-project', language: 'ja', path: 'plot' }), /切り替わり/);
  // A selected junction/Windows short path must not leak absolute paths into figure IDs.
  const alias = `${root}-alias`;
  await symlink(root, alias, 'junction');
  try {
    const reopened = await service.open(alias);
    assert.equal(reopened.root, await realpath(root));
    assert.equal((await service.figure({ root: reopened.root, language: 'ja', path: 'plot' })).file, 'figures/plot.svg');
  } finally { await unlink(alias); }
});

test('tables render as rows and cells with rules, and captions carry their float number', () => {
  const raw = String.raw`\begin{table}[t]
\caption{Type B の定常解}
\begin{tabular}{l*{2}{r}}
\toprule
温度 (eV) & 4.4 & 4.33 \\
\midrule
\multicolumn{2}{c}{比. 戻る流束} & 0.06\% \\
\bottomrule
\end{tabular}
\par [Note: 注記。]
\end{table}`;
  const blocks = texListBlocks(raw)!;
  const table = blocks.find(block => block.kind === 'table');
  assert.ok(table?.kind === 'table');
  assert.deepEqual(table.rows.map(row => row.cells.map(cell => [raw.slice(cell.start, cell.end), cell.span, cell.align])), [
    [['温度 (eV)', 1, 'left'], ['4.4', 1, 'right'], ['4.33', 1, 'right']],
    [['比. 戻る流束', 2, 'center'], ['0.06\\%', 1, 'right']],
  ]);
  assert.deepEqual(table.rows.map(row => [row.above.map(r => r.weight), row.below.map(r => r.weight)]), [[['heavy'], []], [['light'], ['heavy']]]);
  // Every cell is selectable and tracked on its own; a cell's text keeps ordinary sentence boundaries.
  const sentences = splitSentences(raw, blocks);
  assert.deepEqual(sentences.filter(sentence => table.rows.some(row => row.cells.some(cell => cell.start === sentence.listBlock))).map(sentence => sentence.raw),
    ['温度 (eV)', '4.4', '4.33', '比.', '戻る流束', '0.06\\%']);
  assert.ok(sentences.some(sentence => sentence.raw.startsWith('\\par [Note:')));
  assert.ok(!texTokens(raw).some(t => t.kind === 'text' && /toprule|lrr|\\par/.test(t.value)));
  const token = texTokens(raw).find(t => t.kind === 'table');
  assert.ok(token?.kind === 'table' && tableRows(token.spec, token.value).length === 2);
  const caption = sentences[0].caption!;
  const document = `\\begin{document}${raw}\\begin{figure}\\caption{Second}\\label{fig:b}\\end{figure}\\end{document}`;
  const context = { ...extractTexContext(document), ...collectTexNumbers(document, extractTexContext(document)) };
  assert.equal(captionLabel(caption, 'ja', context), '表1　');
  assert.equal(captionLabel(caption, 'en', context), 'Table 1: ');
  assert.equal(captionLabel(splitSentences(String.raw`\begin{figure}\caption{Other}\label{fig:b}\end{figure}`)[0].caption!, 'en', context), 'Figure 1: ');
});
