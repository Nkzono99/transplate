import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { AppUpdater } from 'electron-updater';
import { LazyUpdater } from '../electron/lazy-updater';
import { UpdateController } from '../electron/update-controller';

class Updater extends EventEmitter {
  autoDownload = true; autoInstallOnAppQuit = true; autoRunAppAfterInstall = true;
  checks = 0; installs: boolean[][] = [];
  async checkForUpdates() { this.checks++; this.emit('update-available', { version: '0.2.3' }); }
  async downloadUpdate() { this.emit('update-downloaded', { version: '0.2.3' }); }
  quitAndInstall(silent: boolean, restart: boolean) { this.installs.push([silent, restart]); }
}
test('lazy updater stays unloaded until checking, shares initialization, and preserves controller event/install behavior', async () => {
  const actual = new Updater(); let loads = 0;
  const lazy = new LazyUpdater(undefined, async () => { loads++; return actual as unknown as AppUpdater; });
  const controller = new UpdateController(lazy, { version: '0.2.2', supported: true, background: false, save: async () => {}, changed: () => {} });
  assert.equal(loads, 0);
  await Promise.all([controller.check(), controller.check()]);
  assert.equal(loads, 1); assert.equal(actual.checks, 1); assert.equal(controller.snapshot().phase, 'available');
  assert.equal(actual.autoDownload, false); assert.equal(actual.autoInstallOnAppQuit, false);
  await controller.download(); assert.equal(controller.snapshot().phase, 'downloaded');
  controller.applyOnQuit(); assert.deepEqual(actual.installs, []);
  controller.install(); assert.deepEqual(actual.installs, [[true, true]]);
});
test('an update-module load failure can be retried without losing error events', async () => {
  const actual = new Updater(); let loads = 0;
  const lazy = new LazyUpdater(undefined, async () => { if (++loads === 1) throw new Error('load failed'); return actual as unknown as AppUpdater; });
  const controller = new UpdateController(lazy, { version: '0.2.2', supported: true, background: false, save: async () => {}, changed: () => {} });
  await controller.check(); assert.equal(controller.snapshot().phase, 'error');
  await controller.check(); assert.equal(controller.snapshot().phase, 'available'); assert.equal(loads, 2);
  actual.emit('error', new Error('offline')); assert.equal(controller.snapshot().message, 'offline');
});
