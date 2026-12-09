/** Native work is injected: Electron uses Node; Tauri uses Rust without a Node sidecar. */
export interface BackendPlatform {
  path: {
    sep: string; delimiter: string;
    resolve(...paths: string[]): string; relative(from: string, to: string): string;
    join(...paths: string[]): string; dirname(path: string): string;
    basename(path: string, suffix?: string): string; extname(path: string): string; isAbsolute(path: string): boolean;
  };
  readFile: { (file: string, encoding: 'utf8'): Promise<string>; (file: string): Promise<Uint8Array> };
  writeFile(file: string, content: string, options?: 'utf8' | { flag: string }): Promise<unknown>;
  realpath(file: string): Promise<string>;
  stat(file: string): Promise<{ size: number; mtimeMs: number }>;
  mkdir(file: string, options: { recursive: boolean }): Promise<unknown>;
  rename(from: string, to: string): Promise<unknown>;
  rm(file: string, options: { force: boolean }): Promise<unknown>;
  hash(value: string): string;
  randomUUID(): string;
  homedir(): string;
  environment(): Record<string, string | undefined>;
  gunzip(data: Uint8Array): Promise<Uint8Array>;
  run(command: string, args: string[], cwd: string, env?: Record<string, string | undefined>, timeout?: number): Promise<string>;
}

let platform: BackendPlatform;
export function configurePlatform(value: BackendPlatform) { platform = value; }
export const path = new Proxy({} as BackendPlatform['path'], { get: (_target, key) => platform.path[key as keyof BackendPlatform['path']] });
export const readFile = ((file: string, encoding?: 'utf8') => encoding ? platform.readFile(file, encoding) : platform.readFile(file)) as BackendPlatform['readFile'];
export const writeFile: BackendPlatform['writeFile'] = (...args) => platform.writeFile(...args);
export const realpath: BackendPlatform['realpath'] = (...args) => platform.realpath(...args);
export const stat: BackendPlatform['stat'] = (...args) => platform.stat(...args);
export const mkdir: BackendPlatform['mkdir'] = (...args) => platform.mkdir(...args);
export const rename: BackendPlatform['rename'] = (...args) => platform.rename(...args);
export const rm: BackendPlatform['rm'] = (...args) => platform.rm(...args);
export const hash = (value: string) => platform.hash(value);
export const randomUUID = () => platform.randomUUID();
export const homedir = () => platform.homedir();
export const environment = () => platform.environment();
export const gunzip = (value: Uint8Array) => platform.gunzip(value);
export const run: BackendPlatform['run'] = (...args) => platform.run(...args);

export function encodeQuote(value: string) {
  return btoa(String.fromCharCode(...new TextEncoder().encode(value))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function decodeQuote(value: string) {
  try { return new TextDecoder('utf-8', { ignoreBOM: true }).decode(Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))); }
  catch { return ''; }
}
