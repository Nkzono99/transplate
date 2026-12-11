import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ProjectService } from '../electron/project';
import { findCounterpart, matchSelection, parseComments, stripComment } from '../electron/manuscript';
import { indexCommentHighlights, selectParagraph } from '../src/shared/review-selection';
import { splitSentences } from '../src/shared/sentences';

test('reader selection agrees with main-process selection for every source sentence in both languages', async () => {
  const { service, project } = await fixture();
  for (const language of ['ja', 'en'] as const) for (const paragraph of project.documents[language].paragraphs) {
    for (const sentence of splitSentences(paragraph.raw)) {
      const request = { language, paragraphId: paragraph.id, quote: sentence.raw, sentenceIndices: [sentence.index], interaction: 'flip' as const };
      assert.deepEqual(selectParagraph(project, request), await service.select(request));
    }
  }
  const source = project.documents.ja.paragraphs[0];
  assert.throws(() => selectParagraph(project, { language: 'en', paragraphId: source.id, quote: source.text }), /段落を選び直して/);
  assert.throws(() => selectParagraph(project, { language: 'ja', paragraphId: source.id, quote: source.text, sentenceIndices: [-1] }), /文を選び直して/);
});

async function fixture(crlf = false) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'transplate-review-'));
  await cp('examples/demo-paper', root, { recursive: true });
  if (crlf) {
    const file = path.join(root, 'manuscript/sections/introduction.tex');
    await writeFile(file, '\uFEFF' + (await readFile(file, 'utf8')).replace(/\r?\n/g, '\r\n'));
  }
  const service = new ProjectService();
  const project = await service.open(root);
  return { root, service, project };
}

test('saved comment quotes color only their source sentences, and removing a comment clears the color', async () => {
  const { service, project } = await fixture();
  const paragraph = project.documents.en.paragraphs[0];
  const quote = 'enlarging the computational domain';
  const saved = await service.comment({ paragraphId: paragraph.id, expectedHash: paragraph.hash, quote, body: 'Clarify this comparison.' });
  const highlights = indexCommentHighlights(saved.documents.en, saved.comments, true);
  assert.deepEqual([...highlights.masks], [[paragraph.id, '010']]);
  assert.equal(highlights.pdfQuotes.size, 1);
  const removed = await service.removeComment(saved.comments[0].id);
  assert.equal(indexCommentHighlights(removed.documents.en, removed.comments, true).masks.size, 0);
});

test('TeX comment boundaries respect escaped percent and escaped backslash', () => {
  assert.equal(stripComment('50\\% remains % ignored'), '50\\% remains ');
  assert.equal(stripComment('end\\\\% ignored'), 'end\\\\');
});

test('document expansion skips the preamble and loads both languages with matching markers', async () => {
  const { project } = await fixture();
  assert.equal(project.documents.ja.paragraphs.length, 6);
  assert.equal(project.documents.en.paragraphs.length, 6);
  const source = project.documents.ja.paragraphs[1];
  const paired = findCounterpart(source, project.documents.en.paragraphs, []);
  assert.equal(paired.match, 'marker');
  assert.equal(paired.target?.marker, source.marker);
  assert.ok(!project.documents.ja.paragraphs.some(p => p.raw.includes('usepackage')));
});

test('Elsevier front matter after begin-document is excluded from manuscript paragraphs', async () => {
  const { root, service } = await fixture();
  const filename = path.join(root, 'manuscript/en/main.tex');
  const content = await readFile(filename, 'utf8');
  await writeFile(filename, content.replace('\\begin{document}', '\\begin{document}\n\\let\\WriteBookmarks\\relax\n\\shorttitle{Running title}\n\\ead{example@example.invalid}\n'));
  const project = await service.refresh();
  assert.match(project.documents.en.paragraphs[0].text, /^We examine/);
});

test('Japanese selection writes only Japanese TeX and preserves CRLF and BOM', async () => {
  const { root, service, project } = await fixture(true);
  const source = project.documents.ja.paragraphs[1];
  const originalJapanese = await readFile(path.join(root, source.file), 'utf8');
  const enFile = path.join(root, 'manuscript/en/sections/introduction.tex');
  const originalEnglish = await readFile(enFile, 'utf8');
  const selected = await service.select({ language: 'ja', paragraphId: source.id, quote: '粒子シミュレーションでは' });
  assert.equal(selected.target?.language, 'en');
  const saved = await service.comment({ paragraphId: source.id, expectedHash: source.hash, quote: selected.quote, body: '結論を先に。\n\\input{evil} はコメントのまま' });
  assert.equal(await readFile(enFile, 'utf8'), originalEnglish);
  const content = await readFile(path.join(root, source.file), 'utf8');
  assert.ok(content.startsWith('\uFEFF'));
  assert.ok(!/(?<!\r)\n/.test(content));
  assert.ok(content.includes(`%> [selection] ${selected.quote}\r\n`));
  assert.doesNotMatch(content, /% (?:transplate|transpalate):comment/);
  assert.match(content, /%> 結論を先に。\r\n%> \\input\{evil\}/);
  assert.equal(saved.comments.length, 1);
  assert.equal(saved.comments[0].quote, selected.quote);
  assert.equal(saved.documents.ja.paragraphs[1].hash, source.hash);
  const removed = await service.removeComment(saved.comments[0].id);
  assert.equal(removed.comments.length, 0);
  assert.equal(removed.documents.ja.paragraphs[1].hash, source.hash);
  assert.equal(await readFile(path.join(root, source.file), 'utf8'), originalJapanese);
});

test('English selection writes only English TeX even while reading Japanese counterpart', async () => {
  const { root, service, project } = await fixture();
  const source = project.documents.en.paragraphs[0];
  const japanese = await readFile(path.join(root, 'manuscript/sections/abstract.tex'), 'utf8');
  const selected = await service.select({ language: 'en', paragraphId: source.id, quote: 'We examine the effect' });
  assert.equal(selected.target?.language, 'ja');
  const saved = await service.comment({ paragraphId: source.id, expectedHash: source.hash, quote: selected.quote, body: 'Use a more specific verb.' });
  assert.equal(saved.comments[0].language, 'en');
  assert.equal(await readFile(path.join(root, 'manuscript/sections/abstract.tex'), 'utf8'), japanese);
});

test('external edits reject a stale comment without overwriting the new manuscript', async () => {
  const { root, service, project } = await fixture();
  const source = project.documents.ja.paragraphs[0];
  const filename = path.join(root, source.file);
  const modified = (await readFile(filename, 'utf8')).replace('本研究では', 'この論文では');
  await writeFile(filename, modified);
  await assert.rejects(service.comment({ paragraphId: source.id, expectedHash: source.hash, quote: source.text, body: 'stale' }), /更新/);
  assert.equal(await readFile(filename, 'utf8'), modified);
});

test('saved alignments work in both directions and invalidate after content changes', async () => {
  const { root, service, project } = await fixture();
  const ja = project.documents.ja.paragraphs[0], en = project.documents.en.paragraphs[1];
  await service.align(ja.id, en.id);
  assert.equal((await service.select({ language: 'ja', paragraphId: ja.id, quote: ja.text })).match, 'confirmed');
  const reverse = await service.select({ language: 'en', paragraphId: en.id, quote: en.text });
  assert.equal(reverse.target?.id, ja.id);
  const filename = path.join(root, en.file);
  await writeFile(filename, (await readFile(filename, 'utf8')).replace('Particle simulations', 'Numerical simulations'));
  await service.refresh();
  assert.notEqual((await service.select({ language: 'ja', paragraphId: ja.id, quote: ja.text })).match, 'confirmed');
});

test('ambiguous PDF text fails instead of silently choosing a paragraph', async () => {
  const { project } = await fixture();
  const p = project.documents.en.paragraphs[0];
  assert.throws(() => matchSelection([p, { ...p, id: 'duplicate' }], 'We examine the effect'), /複数/);
  assert.equal(matchSelection([p], 'We examine the effect').id, p.id);
});

test('legacy inline and multiline paperops comments remain readable', () => {
  const comments = parseComments('%> paragraph\n%> continued\nText\nMore text. %> sentence\n', 'a.tex', 'en');
  assert.equal(comments.length, 2);
  assert.equal(comments[0].body, 'paragraph\ncontinued');
  assert.equal(comments[1].body, 'sentence');
  assert.ok(comments.every(c => !c.managed));
});

test('plain comments remain separate and individually removable beside an existing paperops comment', async () => {
  const { root, service, project } = await fixture();
  const source = project.documents.ja.paragraphs[0];
  const file = path.join(root, source.file);
  const original = '\uFEFF%> 既存の添削\r\n' + source.raw.replace('\n', '\r\n') + '\n';
  await writeFile(file, original);
  const before = await service.refresh();
  const paragraph = before.documents.ja.paragraphs[0];
  const add = (quote: string, body: string) => service.comment({ paragraphId: paragraph.id, expectedHash: paragraph.hash, quote, body });

  await add('本研究では', '最初の添削\n[selection] と書いても本文の一部');
  const saved = await add('後者を使うと', '次の添削');
  assert.deepEqual(saved.comments.map(({ quote, body, managed }) => ({ quote, body, managed })), [
    { quote: '', body: '既存の添削', managed: false },
    { quote: '本研究では', body: '最初の添削\n[selection] と書いても本文の一部', managed: true },
    { quote: '後者を使うと', body: '次の添削', managed: true },
  ]);
  assert.equal(new Set(saved.comments.map(comment => comment.id)).size, 3);
  const written = await readFile(file, 'utf8');
  assert.match(written, /^\uFEFF%> 既存の添削\r\n%\r\n%> \[selection\] 本研究では\r\n/);
  assert.match(written, /本文の一部\r\n%\r\n%> \[selection\] 後者を使うと\r\n/);
  const edited = await service.updateComment(saved.comments[1].id, '書き直した添削\n二行目');
  assert.deepEqual(edited.comments.map(({ quote, body }) => ({ quote, body })).slice(1), [
    { quote: '本研究では', body: '書き直した添削\n二行目' }, { quote: '後者を使うと', body: '次の添削' },
  ]);
  assert.match(await readFile(file, 'utf8'), /%> \[selection\] 本研究では\r\n%> 書き直した添削\r\n%> 二行目\r\n%\r\n/);
  await assert.rejects(service.updateComment(edited.comments[0].id, 'unmanaged'), /編集できません/);
  const removed = await service.removeComment(edited.comments[1].id);
  assert.deepEqual(removed.comments.map(comment => comment.body), ['既存の添削', '次の添削']);
  await service.removeComment(removed.comments[1].id);
  assert.equal(await readFile(file, 'utf8'), original);
});

test('early Transpalate comment and pair markers remain readable and removable', async () => {
  const { root, service, project } = await fixture();
  const source = project.documents.ja.paragraphs[0];
  const file = path.join(root, source.file);
  const quote = Buffer.from('legacy selection').toString('base64url');
  const content = (await readFile(file, 'utf8')).replace('% transplate:pair', `% transpalate:comment legacy-id ${quote}\n%> [selection] legacy selection\n%> Legacy review\n% transpalate:pair`);
  await writeFile(file, content);
  const refreshed = await service.refresh();
  assert.equal(refreshed.comments[0].id, 'legacy-id');
  assert.equal(refreshed.comments[0].quote, 'legacy selection');
  assert.equal(refreshed.comments[0].managed, true);
  assert.equal((await service.select({ language: 'ja', paragraphId: source.id, quote: source.text })).match, 'marker');
  const removed = await service.removeComment('legacy-id');
  assert.equal(removed.comments.length, 0);
  assert.ok((await readFile(file, 'utf8')).includes('% transpalate:pair'));
});

test('early configuration and alignments migrate to the Transplate storage on save', async () => {
  const { root, service, project } = await fixture();
  const ja = project.documents.ja.paragraphs[0], en = project.documents.en.paragraphs[1];
  await cp(path.join(root, 'manuscript/main.tex'), path.join(root, 'manuscript/custom.tex'));
  const config = path.join(root, 'paper.toml');
  await writeFile(config, `${await readFile(config, 'utf8')}\n[transpalate]\nja_main = "manuscript/custom.tex"\n`);
  await mkdir(path.join(root, '.transpalate'));
  const legacy = [{ source: ja.id, target: en.id, sourceHash: ja.hash, targetHash: en.hash }];
  await writeFile(path.join(root, '.transpalate/alignment.json'), JSON.stringify(legacy));
  const refreshed = await service.refresh();
  assert.equal(refreshed.documents.ja.main, 'manuscript/custom.tex');
  assert.equal((await service.select({ language: 'ja', paragraphId: ja.id, quote: ja.text })).match, 'confirmed');
  await service.align(ja.id, en.id);
  assert.deepEqual(JSON.parse(await readFile(path.join(root, '.transplate/alignment.json'), 'utf8')), legacy);
  assert.deepEqual(JSON.parse(await readFile(path.join(root, '.transpalate/alignment.json'), 'utf8')), legacy);
  await writeFile(config, `${await readFile(config, 'utf8')}\n[transplate]\nja_main = "manuscript/main.tex"\n`);
  assert.equal((await service.refresh()).documents.ja.main, 'manuscript/main.tex');
});

test('project input traversal and cycles are rejected', async () => {
  const { root, service } = await fixture();
  await writeFile(path.join(root, 'manuscript/sections/abstract.tex'), '\\input{main}\n');
  await assert.rejects(service.refresh(), /循環/);
  await writeFile(path.join(root, 'manuscript/sections/abstract.tex'), '\\input{../../outside}\n');
  await writeFile(path.join(path.dirname(root), 'outside.tex'), 'Outside');
  await assert.rejects(service.refresh(), /プロジェクト外/);
});
