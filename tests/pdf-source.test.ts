import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PdfSources } from '../electron/pdf-source';

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'transplate-pdf-source-'));
  await writeFile(path.join(root, 'main.pdf'), '0123456789');
  const sources = new PdfSources();
  return { root, sources, url: await sources.add(root, 'main.pdf') };
}

test('PDF source streams full, bounded, open-ended, suffix and HEAD requests', async () => {
  const { sources, url } = await fixture();
  assert.ok(!url.includes('main.pdf'));
  const full = await sources.respond(new Request(url));
  assert.equal(await full.text(), '0123456789');
  for (const [range, expected] of [['bytes=2-4', '234'], ['bytes=8-', '89'], ['bytes=-3', '789'], ['bytes=8-999', '89']]) {
    const response = await sources.respond(new Request(url, { headers: { Range: range } }));
    assert.equal(response.status, 206);
    assert.equal(await response.text(), expected);
    assert.ok(response.headers.has('Content-Range'));
  }
  const head = await sources.respond(new Request(url, { method: 'HEAD' }));
  assert.equal(head.headers.get('Content-Length'), '10');
  assert.equal(await head.text(), '');
});

test('PDF capabilities reject unknown paths, external files, invalid ranges, stale files and retired projects', async () => {
  const { sources, root, url } = await fixture();
  await assert.rejects(sources.add(root, '../outside.pdf'));
  for (const altered of [url.replace('document.pdf', 'outside.pdf'), url + '?file=other.pdf', 'transplate-pdf://unknown/document.pdf']) {
    assert.equal((await sources.respond(new Request(altered))).status, 404);
  }
  for (const range of ['bytes=99-100', 'bytes=4-2', 'bytes=0-1,3-4', 'bytes=-0', 'bytes=-', 'bytes=999999999999999999999-']) {
    assert.equal((await sources.respond(new Request(url, { headers: { Range: range } }))).status, 416);
  }
  await writeFile(path.join(root, 'main.pdf'), 'replaced PDF');
  assert.equal((await sources.respond(new Request(url))).status, 410);
  sources.clear();
  assert.equal((await sources.respond(new Request(url))).status, 404);
});
