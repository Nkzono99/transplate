import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { splitSentences, alignSentences } from '../src/shared/sentences';
import { ProjectService } from '../electron/project';
import { selectParagraph } from '../src/shared/review-selection';
import { texTokens } from '../src/shared/tex';
import { readable } from '../src/shared/manuscript-text';
import { texListBlocks } from '../src/shared/tex-list';

test('Japanese and English prose splits by sentence, retaining TeX math, decimals and abbreviations', () => {
  const raw = 'Fig. 2 shows $x=2.5$ and \\textit{a value}. We follow Smith et al. and use Eq.~(1). This is last.';
  const sentences = splitSentences(raw);
  assert.equal(sentences.length, 3);
  assert.equal(sentences[0].raw, 'Fig. 2 shows $x=2.5$ and \\textit{a value}.');
  assert.ok(sentences[1].raw.includes('et al.'));
  assert.deepEqual(splitSentences('結果は $x=2.5$ である。次の文を読む。').map(s => s.raw), ['結果は $x=2.5$ である。', '次の文を読む。']);
  assert.ok(sentences.every(s => raw.slice(s.start, s.end) === s.raw));
});

test('formatted sentences and PDF paragraph gaps preserve sentence boundaries', () => {
  assert.deepEqual(splitSentences('\\emph{First sentence.} Another sentence.').map(s => s.raw), ['\\emph{First sentence.}', 'Another sentence.']);
  assert.deepEqual(splitSentences('Title\n\nAbstract\n\nThe first line continues\nonto a second line. Next sentence.').map(s => s.raw), ['Title', 'Abstract', 'The first line continues\nonto a second line.', 'Next sentence.']);
  assert.equal(splitSentences('Value $x. y$ remains. Next.').length, 2);
});

test('ordered sentence matches isolate the requested sentence rather than the entire paragraph', () => {
  const matches = alignSentences('第一の文。第二の文。第三の文。', 'First sentence. Second sentence. Third sentence.');
  assert.equal(matches.length, 3);
  assert.deepEqual(matches[1].sourceIndices, [1]);
  assert.equal(matches[1].targetRaw, 'Second sentence.');
  assert.equal(matches[1].estimated, true);
});

test('captions expose each sentence while retaining original offsets and one stable graphic', () => {
  const raw = String.raw`\begin{figure}\includegraphics{plot}\caption[Short]{最初の文 $x=2.5$。次の\emph{文}を読む。最後の文。}\label{fig:plot}\end{figure}`;
  const source = splitSentences(raw);
  assert.equal(source.length, 3);
  assert.ok(source.every(sentence => raw.slice(sentence.start, sentence.end) === sentence.raw));
  assert.deepEqual(source.map(sentence => readable(sentence.renderRaw!)), ['最初の文 x=2.5。', '次の文を読む。', '最後の文。']);
  const graphics = source.flatMap(sentence => texTokens(sentence.renderRaw!)).filter(piece => piece.kind === 'graphic');
  assert.equal(graphics.length, 1);
  assert.ok(!source.some(sentence => sentence.renderRaw?.includes('\\caption')));
  const target = String.raw`\begin{figure}\includegraphics{english-plot}\caption{First sentence $x=2.5$. Read the next sentence. Last sentence.}\end{figure}`;
  const pairs = alignSentences(raw, target);
  assert.deepEqual(pairs[1].sourceIndices, [1]);
  assert.equal(pairs[1].targetRaw, 'Read the next sentence.');
  assert.ok(!pairs[1].sourceRaw.includes('includegraphics'));
});

test('captionof and several figures keep their own sentence indices and surrounding prose', () => {
  const raw = String.raw`Before. \includegraphics{a}\captionof{figure}{One. Two.} After.
\includegraphics{b}\caption{Three. Four.}`;
  const sentences = splitSentences(raw);
  assert.deepEqual(sentences.map(sentence => readable(sentence.renderRaw ?? sentence.raw)), ['Before.', 'One.', 'Two.', 'After.', 'Three.', 'Four.']);
});

test('list items retain their nested structure and separate sentence offsets without punctuation', () => {
  const raw = String.raw`\begin{enumerate}
\item \textsf{First term}

\begin{itemize}
\item Inner term $x^2$
\end{itemize}
\item[\textsf{Label}] Another term
\end{enumerate}`;
  const [list] = texListBlocks(raw)!;
  assert.equal(list.kind, 'enumerate');
  if (list.kind !== 'enumerate') return;
  assert.equal(list.items[0].blocks[1].kind, 'itemize');
  assert.equal(list.items[1].label, '\\textsf{Label}');
  const sentences = splitSentences(raw);
  assert.deepEqual(sentences.map(sentence => readable(sentence.raw)), ['First term', 'Inner term x^2', 'Another term']);
  for (const sentence of sentences) assert.equal(raw.slice(sentence.start, sentence.end), sentence.raw);
  assert.deepEqual(texTokens(sentences[0].raw), [{ kind: 'sans', value: 'First term' }]);
});

test('sentence alignment covers splits and merges without dropping or duplicating a sentence', () => {
  const matches = alignSentences('最初の結果を示す。\\ref{eq:one} により電子とイオンの両方の応答を詳しく計算する。最後の結果を示す。', 'We show the first result. We compute the electron response using \\ref{eq:one}. We also compute the ion response in detail. We show the final result.');
  assert.deepEqual(matches.flatMap(m => m.sourceIndices), [0, 1, 2]);
  assert.deepEqual(matches.flatMap(m => m.targetIndices), [0, 1, 2, 3]);
  assert.ok(matches.some(m => m.targetIndices.length === 2));
});

test('flipping a Japanese sentence returns just its English counterpart and saves the original Japanese quote', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'transplate-sentence-'));
  await cp('examples/demo-paper', root, { recursive: true });
  const service = new ProjectService(); const project = await service.open(root);
  const source = project.documents.ja.paragraphs[0];
  const englishPath = path.join(root, 'manuscript/en/sections/abstract.tex');
  const english = await readFile(englishPath, 'utf8');
  const result = await service.select({ language: 'ja', paragraphId: source.id, quote: '', sentenceIndices: [1], interaction: 'flip' });
  assert.equal(result.sentences.length, 1);
  assert.match(result.sentences[0].targetRaw, /^We compare/);
  assert.ok(!result.sentences[0].targetRaw.includes('We examine'));
  assert.match(result.quote, /^計算領域を広げる/);
  const withoutFlip = await service.select({ language: 'ja', paragraphId: source.id, quote: '', sentenceIndices: [1] });
  assert.equal(withoutFlip.quote, result.quote, 'Clicking to comment must retain the selected source sentence without requiring a flip');
  const saved = await service.comment({ paragraphId: result.source.id, expectedHash: result.source.hash, quote: result.quote, body: '比較対象を具体的に。' });
  assert.equal(saved.comments[0].language, 'ja');
  assert.equal(saved.comments[0].quote, result.quote);
  assert.equal(await readFile(englishPath, 'utf8'), english);
  const reverse = await service.select({ language: 'en', quote: 'We compare enlarging', interaction: 'flip' });
  assert.deepEqual(reverse.sentences[0].sourceIndices, [1]);
  assert.match(reverse.sentences[0].targetRaw, /^計算領域を広げる/);
  await assert.rejects(service.select({ language: 'ja', paragraphId: source.id, quote: '', sentenceIndices: [99], interaction: 'flip' }), /選び直し/);
});

test('repeated sentence selection reflects changed source, target and confirmed alignment', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'transplate-selection-'));
  await cp('examples/demo-paper', root, { recursive: true });
  const project = await new ProjectService().open(root);
  const source = project.documents.ja.paragraphs[0];
  const request = { language: 'ja' as const, paragraphId: source.id, quote: '', sentenceIndices: [0], interaction: 'flip' as const };
  const first = selectParagraph(project, request);
  assert.ok(first.target);
  assert.equal(selectParagraph(project, request).sentences[0].targetRaw, first.sentences[0].targetRaw);
  first.target.raw = 'Updated target sentence.';
  assert.equal(selectParagraph(project, request).sentences[0].targetRaw, 'Updated target sentence.');
  source.raw = '更新後の日本語。';
  assert.equal(selectParagraph(project, request).quote, '更新後の日本語。');
  const alternative = project.documents.en.paragraphs[1];
  project.alignments = [{ source: source.id, sourceHash: source.hash, target: alternative.id, targetHash: alternative.hash }];
  const changed = selectParagraph(project, request);
  assert.equal(changed.target?.id, alternative.id);
  assert.equal(changed.match, 'confirmed');
  assert.equal(changed.sentences.map(pair => pair.targetRaw).join(' ').replace(/\s+/g, ' '), alternative.raw.replace(/\s+/g, ' '));
});
