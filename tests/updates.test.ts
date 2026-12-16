import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { UpdateController } from '../electron/update-controller';
const config = createRequire(import.meta.url)('../electron-builder.config.cjs');

class Transport extends EventEmitter {
  autoDownload = true; autoInstallOnAppQuit = true; autoRunAppAfterInstall = true;
  checks = 0; downloads = 0; installs: boolean[][] = [];
  async checkForUpdates() { this.checks++; this.emit('update-available', { version: '0.2.0' }); }
  async downloadUpdate() { this.downloads++; this.emit('download-progress', { percent: 60 }); this.emit('update-downloaded', { version: '0.2.0' }); }
  quitAndInstall(silent: boolean, restart: boolean) { this.installs.push([silent, restart]); }
}
function fixture(background = false, supported = true) {
  const transport = new Transport(); const saved: boolean[] = [];
  const controller = new UpdateController(transport, { version: '0.1.0', supported, background, save: async value => { saved.push(value); }, changed: () => {} });
  return { transport, controller, saved };
}
test('manual mode checks and downloads without applying on exit', async () => {
  const { transport, controller } = fixture();
  await controller.check(); assert.equal(controller.snapshot().phase, 'available'); assert.equal(transport.downloads, 0);
  await controller.download(); controller.applyOnQuit(); assert.equal(controller.snapshot().phase, 'downloaded'); assert.deepEqual(transport.installs, []);
  controller.install(); controller.install(); assert.deepEqual(transport.installs, [[true, true]]);
});
test('background mode downloads but only applies silently on normal shutdown', async () => {
  const { transport, controller } = fixture(true);
  await Promise.all([controller.check(), controller.check()]);
  assert.equal(transport.checks, 1); assert.equal(transport.downloads, 1); assert.deepEqual(transport.installs, []);
  controller.applyOnQuit(); controller.applyOnQuit(); assert.deepEqual(transport.installs, [[true, false]]);
  assert.equal(transport.autoInstallOnAppQuit, false);
});
test('background setting can be enabled or disabled after download', async () => {
  const { transport, controller, saved } = fixture();
  await controller.check(); await controller.download();
  await controller.setBackground(true); await controller.setBackground(false); controller.applyOnQuit();
  assert.deepEqual(transport.installs, []); assert.deepEqual(saved, [true, false]);
  await controller.setBackground(true); controller.applyOnQuit(); assert.deepEqual(transport.installs, [[true, false]]);
});
test('download errors are recoverable and never install an incomplete file', async () => {
  const { transport, controller } = fixture(true);
  transport.downloadUpdate = async () => { throw new Error('offline'); };
  await controller.check(); assert.equal(controller.snapshot().phase, 'error'); controller.applyOnQuit(); assert.deepEqual(transport.installs, []);
  transport.downloadUpdate = Transport.prototype.downloadUpdate;
  await controller.download(); assert.equal(controller.snapshot().phase, 'downloaded');
});
test('a network failure says to retry once connected, keeping the code', async () => {
  const { transport, controller } = fixture();
  transport.checkForUpdates = async () => { throw new Error('net::ERR_NAME_NOT_RESOLVED'); };
  await controller.check();
  assert.match(controller.snapshot().message!, /GitHub に接続できませんでした.*net::ERR_NAME_NOT_RESOLVED/);
});
test('development/folder builds never contact the feed or invoke an installer', async () => {
  const { transport, controller } = fixture(true, false);
  await controller.check(); await controller.download(); controller.install(); controller.applyOnQuit();
  assert.equal(controller.snapshot().phase, 'unsupported'); assert.equal(transport.checks + transport.downloads + transport.installs.length, 0);
});
test('failed preference persistence keeps the previous policy', async () => {
  const transport = new Transport();
  const controller = new UpdateController(transport, { version: '0.1.0', supported: true, background: false, save: async () => { throw new Error('disk full'); }, changed: () => {} });
  await assert.rejects(controller.setBackground(true), /disk full/);
  assert.equal(controller.snapshot().background, false); assert.equal(transport.checks, 0);
});
test('installer stays per user and never ships an elevation helper', () => {
  assert.equal(config.nsis.perMachine, false); assert.equal(config.nsis.allowElevation, false);
  assert.equal(config.nsis.packElevateHelper, false); assert.equal(config.win.requestedExecutionLevel, 'asInvoker');
  assert.equal(config.nsis.deleteAppDataOnUninstall, false);
});
