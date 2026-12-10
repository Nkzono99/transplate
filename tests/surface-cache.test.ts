import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SurfaceCache } from '../src/shared/surface-cache';

test('visible owners can take and return a surface without releasing its pixels', () => {
  const cache = new SurfaceCache(24, 2);
  let releases = 0;
  const surface = { bytes: 12, dispose: () => releases++ };
  cache.put('figure', surface);
  assert.equal(cache.take('figure'), surface);
  cache.clear(); assert.equal(releases, 0, 'Visible resources are owned by the caller');
  cache.put('figure', surface);
  cache.clear(); assert.equal(releases, 1);
});

test('idle surfaces stay within both byte and entry limits and release replaced or oversized images', () => {
  const cache = new SurfaceCache(24, 2);
  const released: string[] = [];
  const surface = (name: string, bytes = 12) => ({ bytes, dispose: () => released.push(name) });
  cache.put('a', surface('a')); cache.put('b', surface('b'));
  const a = cache.take('a')!; cache.put('a', a);
  cache.put('c', surface('c'));
  assert.deepEqual(released, ['b']);
  assert.equal(cache.take('b'), undefined);
  cache.put('c', surface('replacement'));
  assert.deepEqual(released, ['b', 'c']);
  cache.put('large', surface('large', 25));
  assert.equal(cache.take('large'), undefined);
  assert.deepEqual(released, ['b', 'c', 'large']);
  assert.equal(cache.take('a'), a, 'An oversized image must not flush smaller reusable surfaces');
  cache.put('a', a);
  cache.put('empty-a', surface('empty-a', 0)); cache.put('empty-b', surface('empty-b', 0)); cache.put('empty-c', surface('empty-c', 0));
  assert.equal(cache.take('empty-a'), undefined);
  cache.clear();
  assert.deepEqual(released.slice(-3), ['empty-a', 'empty-b', 'empty-c']);
});
