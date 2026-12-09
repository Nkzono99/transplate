import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MathRenderer } from '../src/shared/math-render';

test('math reuse preserves inline/display output, MathML, Unicode, and untrusted-link handling', () => {
  const renderer = new MathRenderer();
  const inline = renderer.render('x^2 + \\mu', false);
  assert.equal(renderer.render('x^2 + \\mu', false), inline);
  assert.match(inline, /<math/);
  assert.match(inline, /μ/);
  assert.notEqual(renderer.render('x^2 + \\mu', true), inline);
  assert.ok(!renderer.render('\\href{javascript:alert(1)}{x}', false).includes('href="javascript:'));
});

test('math retention is bounded across many different formulas and oversized expressions', () => {
  const renderer = new MathRenderer(8 * 1024, 4);
  const original = renderer.render('x^2', false);
  for (let index = 0; index < 80; index++) {
    renderer.render(`\\frac{x+${index}}{y}`, false);
    assert.ok(renderer.retainedBytes <= 8 * 1024);
  }
  assert.equal(renderer.render('x^2', false), original);
  renderer.render(Array(80).fill('x^2').join('+'), false);
  assert.ok(renderer.retainedBytes <= 8 * 1024);
});
