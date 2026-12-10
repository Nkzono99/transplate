import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultInteraction, mouseFlips, readInteraction, shortcut, validShortcut } from '../src/shared/interaction';
test('mouse modes separate selection from flipping and retain the Shift alternative', () => {
  assert.equal(mouseFlips('right-flip', false, false), false);
  assert.equal(mouseFlips('right-flip', true, false), true);
  assert.equal(mouseFlips('left-flip', false, false), true);
  assert.equal(mouseFlips('left-flip', true, false), false);
  assert.equal(mouseFlips('shift-flip', true, false), false);
  assert.equal(mouseFlips('shift-flip', false, true), true);
});
test('shortcuts normalize physical keys and reject unsafe or duplicate persisted assignments', () => {
  assert.equal(shortcut({ code: 'KeyF', key: 'F', ctrlKey: true, shiftKey: true, altKey: false, metaKey: false }), 'Ctrl+Shift+KeyF');
  assert.equal(validShortcut('KeyF', true), false);
  assert.equal(validShortcut('Ctrl+KeyO'), false);
  assert.equal(validShortcut('Tab'), true);
  assert.deepEqual(readInteraction('{"flip":"ArrowUp"}'), defaultInteraction);
  assert.equal(readInteraction('{"mouse":"left-flip","focus":"Alt+KeyC"}').focus, 'Alt+KeyC');
});

test('the new flag shortcut preserves older profiles that use F for another action', () => {
  const older = readInteraction('{"flip":"KeyF"}');
  assert.equal(older.flip, 'KeyF');
  assert.equal(older.flag, '');
  assert.equal(readInteraction('{"flag":"KeyG"}').flag, 'KeyG');
});
