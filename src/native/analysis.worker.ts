import path from 'pathe';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { configurePlatform, type BackendPlatform } from '../backend/platform';
import { ProjectService } from '../backend/project';

let sequence = 0;
const pending = new Map<number, { resolve(value: any): void; reject(error: Error): void }>();
function native(operation: string, args: unknown[]): Promise<any> {
  return new Promise((resolve, reject) => {
    const id = ++sequence; pending.set(id, { resolve, reject });
    postMessage({ native: id, operation, args });
  });
}
let boot: { home: string; environment: Record<string, string> };
configurePlatform({
  path: { ...path, sep: '/', delimiter: ';' },
  hash: value => bytesToHex(sha256(new TextEncoder().encode(value))),
  randomUUID: () => crypto.randomUUID(), homedir: () => boot.home, environment: () => boot.environment,
  readFile: ((...args: unknown[]) => native('read', args)) as BackendPlatform['readFile'],
  realpath: file => native('realpath', [file]), stat: file => native('stat', [file]),
  writeFile: (...args) => native('write', args), mkdir: (...args) => native('mkdir', args),
  rename: (...args) => native('rename', args), rm: (...args) => native('rm', args),
  run: (...args) => native('run', args),
  gunzip: async data => {
    const stream = new Blob([new Uint8Array(data)]).stream().pipeThrough(new DecompressionStream('gzip'));
    const reader = stream.getReader(); const parts: Uint8Array[] = []; let size = 0;
    try { for (;;) { const { value, done } = await reader.read(); if (done) break; size += value.length; if (size > 100_000_000) throw new Error('SyncTeX が大きすぎます。'); parts.push(value); } }
    finally { await reader.cancel(); }
    const result = new Uint8Array(size); let offset = 0;
    for (const part of parts) { result.set(part, offset); offset += part.length; } return result;
  },
});
const service = new ProjectService();
const mutations = new Set(['open', 'refresh', 'comment', 'removeComment', 'align', 'build', 'pull', 'commit', 'push']);
onmessage = async ({ data }) => {
  if (data.nativeResult) {
    const promise = pending.get(data.nativeResult); pending.delete(data.nativeResult);
    if (data.error) promise?.reject(Object.assign(new Error(data.error.message), { code: data.error.code }));
    else promise?.resolve(data.result); return;
  }
  const { id, method, args } = data;
  try {
    let result;
    if (method === 'initialize') { boot = args[0]; result = true; }
    else {
      if (!['open', 'refresh', 'pdf', 'figure', 'select', 'comment', 'removeComment', 'align', 'build', 'pull', 'commit', 'push', 'diff'].includes(method)) throw new Error('Unknown analysis operation');
      const action = () => (service[method as keyof ProjectService] as (...args: any[]) => any).apply(service, args);
      result = await (mutations.has(method) ? service.exclusive(action) : action());
    }
    const data = result instanceof Uint8Array ? result : result?.data instanceof Uint8Array ? result.data : null;
    postMessage({ id, result }, { transfer: data ? [data.buffer] : [] });
  } catch (error: any) { postMessage({ id, error: { message: error.message, code: error.code } }); }
};
