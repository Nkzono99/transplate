import { sha256 } from '../sha256';

export function createHash(algorithm: string) {
  if (algorithm !== 'sha256') throw new Error(`Unsupported hash: ${algorithm}`);
  const parts: Uint8Array[] = [];
  const hash = {
    update(value: string | Uint8Array) { parts.push(typeof value === 'string' ? new TextEncoder().encode(value) : value); return hash; },
    digest(encoding: 'hex') {
      if (encoding !== 'hex') throw new Error(`Unsupported digest: ${encoding}`);
      const total = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
      let offset = 0; for (const part of parts) { total.set(part, offset); offset += part.length; }
      return sha256(total);
    },
  };
  return hash;
}
export const randomUUID = () => crypto.randomUUID();
