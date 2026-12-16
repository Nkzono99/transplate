import type { EventEmitter } from 'node:events';
import type { UpdateState } from '../src/shared/types';

export interface UpdateTransport extends EventEmitter {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  autoRunAppAfterInstall: boolean;
  checkForUpdates(): Promise<unknown>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(silent: boolean, restart: boolean): void;
}

/** No timer or installer interrupts editing. Application shutdown is the apply point. */
export class UpdateController {
  private state: UpdateState;
  private checking?: Promise<void>;
  private downloading?: Promise<void>;
  private installing = false;
  constructor(private transport: UpdateTransport, private options: {
    version: string; supported: boolean; reason?: string; background: boolean;
    save: (background: boolean) => Promise<void>; changed: (state: UpdateState) => void;
  }) {
    this.state = { version: options.version, background: options.background, phase: options.supported ? 'idle' : 'unsupported', message: options.supported ? undefined : options.reason };
    transport.autoDownload = false;
    // Apply explicitly from will-quit, including when enabled after download.
    transport.autoInstallOnAppQuit = false;
    transport.autoRunAppAfterInstall = false;
    transport.on('update-available', (info: { version: string }) => this.change({ phase: 'available', availableVersion: info.version, percent: undefined, message: undefined }));
    transport.on('update-not-available', () => this.change({ phase: 'idle', checkedAt: Date.now(), availableVersion: undefined, percent: undefined, message: undefined }));
    transport.on('download-progress', (info: { percent: number }) => this.change({ phase: 'downloading', percent: Math.max(0, Math.min(100, info.percent)) }));
    transport.on('update-downloaded', (info: { version: string }) => this.change({ phase: 'downloaded', availableVersion: info.version, percent: 100, message: undefined }));
    transport.on('error', error => this.fail(error));
  }
  snapshot(): UpdateState { return { ...this.state }; }
  private change(next: Partial<UpdateState>) { this.state = { ...this.state, ...next }; this.options.changed(this.snapshot()); }
  private fail(error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    const offline = /net::ERR_(?:NAME_NOT_RESOLVED|INTERNET_DISCONNECTED|NETWORK_CHANGED|NETWORK_IO_SUSPENDED|ADDRESS_UNREACHABLE|TIMED_OUT|CONNECTION_\w+|PROXY_CONNECTION_FAILED)/.exec(message);
    this.change({ phase: 'error', message: offline ? `GitHub に接続できませんでした。ネットワークにつながってから、もう一度「更新を確認」してください（${offline[0]}）。` : message });
  }
  async setBackground(background: boolean) {
    if (typeof background !== 'boolean') throw new Error('Invalid update preference');
    await this.options.save(background);
    this.change({ background });
    if (background && this.state.phase === 'available') void this.download();
    else if (background && ['idle', 'error'].includes(this.state.phase)) void this.check();
    return this.snapshot();
  }
  async check(): Promise<void> {
    if (this.checking) return this.checking;
    if (!this.options.supported || ['downloading', 'downloaded'].includes(this.state.phase)) return;
    this.change({ phase: 'checking', message: undefined });
    this.checking = (async () => {
      try {
        await this.transport.checkForUpdates();
        this.change({ checkedAt: Date.now() });
        if (this.state.background && this.state.phase === 'available') await this.download();
      } catch (error) { this.fail(error); }
      finally { this.checking = undefined; }
    })();
    return this.checking;
  }
  async download(): Promise<void> {
    if (this.downloading) return this.downloading;
    if (!this.options.supported || !['available', 'error'].includes(this.state.phase) || !this.state.availableVersion) return;
    this.change({ phase: 'downloading', percent: 0, message: undefined });
    this.downloading = (async () => {
      try { await this.transport.downloadUpdate(); }
      catch (error) { this.fail(error); }
      finally { this.downloading = undefined; }
    })();
    return this.downloading;
  }
  install(restart = true) {
    if (!this.options.supported || this.state.phase !== 'downloaded' || this.installing) return;
    this.installing = true;
    this.transport.quitAndInstall(true, restart);
  }
  applyOnQuit() { if (this.state.background) this.install(false); }
}
