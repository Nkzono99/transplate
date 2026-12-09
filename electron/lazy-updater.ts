import { EventEmitter } from 'node:events';
import type { AppUpdater } from 'electron-updater';
import type { UpdateTransport } from './update-controller';

/** Load HTTP/update dependencies only when the user actually checks for updates. */
export class LazyUpdater extends EventEmitter implements UpdateTransport {
  autoDownload = false;
  autoInstallOnAppQuit = false;
  autoRunAppAfterInstall = false;
  private loaded?: AppUpdater;
  private pending?: Promise<AppUpdater>;
  constructor(private feed?: string, private factory = async () => (await import('electron-updater')).default.autoUpdater) { super(); }
  private ready() {
    return this.pending ??= this.factory().then(updater => {
      this.loaded = updater;
      updater.autoDownload = this.autoDownload;
      updater.autoInstallOnAppQuit = this.autoInstallOnAppQuit;
      updater.autoRunAppAfterInstall = this.autoRunAppAfterInstall;
      if (this.feed) updater.setFeedURL({ provider: 'generic', url: this.feed });
      for (const event of ['update-available', 'update-not-available', 'download-progress', 'update-downloaded', 'error']) (updater as EventEmitter).on(event, (...args: unknown[]) => this.emit(event, ...args));
      return updater;
    }).catch(error => { this.pending = undefined; throw error; });
  }
  async checkForUpdates() { return (await this.ready()).checkForUpdates(); }
  async downloadUpdate() { return (await this.ready()).downloadUpdate(); }
  quitAndInstall(silent: boolean, restart: boolean) { this.loaded?.quitAndInstall(silent, restart); }
}
