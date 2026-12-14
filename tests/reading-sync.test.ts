import { test } from 'node:test';
import assert from 'node:assert/strict';
import { correspondingPosition, estimatedCounterpart } from '../src/shared/reading-sync';
import { selectParagraph } from '../src/shared/review-selection';
import type { Language, ManuscriptHeading, Paragraph, Project } from '../src/shared/types';

function document(language: Language, sections: string[][]) {
  const paragraphs: Paragraph[] = [], headings: ManuscriptHeading[] = [];
  sections.forEach((texts, section) => texts.forEach((raw, index) => {
    const id = `${language}:${section}:${index}`;
    if (!index) headings.push({ id: `${id}:h`, title: '', level: 2, kind: 'subsection', number: `2.${section + 1}`, paragraphId: id });
    paragraphs.push({ id, language, file: 'model.tex', key: 'model.tex', ordinal: paragraphs.length, line: 1, endLine: 1, raw, text: raw.replace(/\\\w+\{[^}]*\}/g, ''), hash: id, section: '' });
  }));
  return { main: 'main.tex', stale: false, paragraphs, headings };
}

test('a reading position follows shared labels when the translation splits paragraphs differently', () => {
  const long = 'x'.repeat(300);
  // Japanese splits the model into more paragraphs and subsections than the older English translation.
  const ja = document('ja', [[long, long, long], [long, long], [`\\label{eq:poisson}${long}`, long, long, long], [long]]);
  const en = document('en', [[long], [`\\label{eq:poisson}${long}`, long], [long]]);
  const project = { root: '', title: '', comments: [], alignments: [], git: {} as Project['git'], documents: { ja, en } } as Project;
  // The paragraph with the shared label is found although its ordinal and subsection number differ.
  const at = correspondingPosition(project, 'ja', 'ja:2:0', 0)!;
  assert.equal(at.id, 'en:1:0');
  assert.ok(at.progress < .05);
  // Between anchors the position moves forward in proportion, never back.
  const positions = ja.paragraphs.map(p => correspondingPosition(project, 'ja', p.id, .5)!).map(p => en.paragraphs.findIndex(q => q.id === p.id) + p.progress);
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b));
  assert.equal(correspondingPosition(project, 'en', 'en:1:0', 0)!.id, 'ja:2:0');
  // Flipping uses the same estimate instead of the paragraph with the same ordinal (here en has none).
  assert.equal(estimatedCounterpart(project, ja.paragraphs[5])?.id, 'en:1:0');
  const selection = selectParagraph(project, { language: 'ja', paragraphId: 'ja:2:0', quote: '' });
  assert.equal(selection.target?.id, 'en:1:0');
  assert.equal(selection.match, 'estimated');
});

test('a figure and a labelled section land at their edges, not in the text around them', () => {
  const figure = (caption: string) => `\\begin{figure}\n\\includegraphics{zenith}\n\\caption{${caption}}\n\\label{fig:zenith}\n\\end{figure}`;
  // The English reorders the subsections, so their numbers differ; only the labels say which is which.
  const ja = document('ja', [['あ'.repeat(200), 'い'.repeat(150)], [figure('う'.repeat(300)), 'え'.repeat(100)]]);
  const en = document('en', [['a'.repeat(900)], ['b'.repeat(400), 'c'.repeat(300), figure('d'.repeat(800)), 'e'.repeat(300)]]);
  ja.headings[1].labels = ['sec:zenith']; ja.headings[1].number = '4.1';
  en.headings[1].labels = ['sec:zenith']; en.headings[1].number = '4.3';
  const project = { root: '', title: '', comments: [], alignments: [], git: {} as Project['git'], documents: { ja, en } } as Project;
  assert.deepEqual(correspondingPosition(project, 'ja', 'ja:1:0', 0), { id: 'en:1:2', progress: 0 });
  assert.deepEqual(correspondingPosition(project, 'en', 'en:1:3', 0), { id: 'ja:1:1', progress: 0 });
  assert.equal(correspondingPosition(project, 'en', 'en:1:0', 0)?.id, 'ja:1:0');
});
