import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultInteraction, mouseFlips, readInteraction, shortcut, validShortcut } from '../src/shared/interaction';
import { defaultQuickComments, quickCommentSlot, readQuickComments } from '../src/shared/quick-comments';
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

test('quick comments keep their digit slots and the next-flag key yields to older assignments', () => {
  assert.deepEqual(readQuickComments(null), [...defaultQuickComments]);
  const stored = readQuickComments(JSON.stringify(['', 'Cite a\nsource.', 3]));
  assert.equal(stored.length, defaultQuickComments.length);
  assert.deepEqual(stored.slice(0, 3), ['', 'Cite a source.', '']);
  assert.equal(quickCommentSlot('Digit2'), 1);
  assert.equal(quickCommentSlot('Numpad9'), 8);
  assert.equal(quickCommentSlot('Shift+Digit2'), undefined);
  assert.equal(quickCommentSlot('Digit0'), undefined);
  assert.equal(readInteraction('{"flip":"KeyN"}').nextFlag, '');
  assert.equal(readInteraction('{"flag":"KeyN"}').nextFlag, '');
  // The marker switch gives way to the keys of the other actions.
  assert.equal(readInteraction('{}').markers, 'KeyM');
  assert.equal(readInteraction('{"flag":"KeyM"}').markers, '');
});

test('Sync has its own key, F5 unless taken by another action', () => {
  assert.equal(readInteraction('{}').sync, 'F5');
  assert.equal(readInteraction('{"sync":"Ctrl+KeyS"}').sync, 'Ctrl+KeyS');
  assert.equal(readInteraction('{"flip":"F5"}').sync, '');
  assert.equal(readInteraction('{"sync":""}').sync, '');
});
