import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FigureCache } from '../src/shared/figure-cache';

const asset = (file: string, bytes = 12) => ({ file, mime: 'image/png', data: new Uint8Array(bytes) });
test('figure loads share in-flight work and evict least recently used data to stay within the byte budget', async () => {
  const cache = new FigureCache(24, 4);
  let reads = 0;
  const load = async () => { reads++; return asset('a'); };
  await Promise.all([cache.get('a', load), cache.get('a', load)]);
  assert.equal(reads, 1);
  assert.equal(cache.peek('a')?.file, 'a');
  await cache.get('b', async () => asset('b'));
  await cache.get('a', load); // keep a, evict b
  await cache.get('c', async () => asset('c'));
  assert.equal(cache.peek('b'), undefined);
  let reloaded = false;
  await cache.get('b', async () => { reloaded = true; return asset('b'); });
  assert.ok(reloaded);
});
test('large figures are usable without being retained, and failed loads can be retried', async () => {
  const cache = new FigureCache(16, 2);
  let reads = 0;
  const load = async () => { reads++; return asset('large', 32); };
  assert.equal((await cache.get('large', load)).data.length, 32);
  await cache.get('large', load); assert.equal(reads, 2);
  await assert.rejects(cache.get('missing', async () => { throw new Error('not found'); }), /not found/);
  assert.equal((await cache.get('missing', async () => asset('recovered'))).file, 'recovered');
});
