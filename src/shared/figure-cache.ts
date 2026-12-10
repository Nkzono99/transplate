import type { FigureAsset } from './types';

/** Bounded raw-file cache; visible components own their own decoded surfaces. */
export class FigureCache {
  private entries = new Map<string, { promise: Promise<FigureAsset>; bytes: number; value?: FigureAsset }>();
  constructor(private budget = 32 * 1024 * 1024, private limit = 24) {}
  peek(key: string) { return this.entries.get(key)?.value; }
  get(key: string, load: () => Promise<FigureAsset>) {
    const cached = this.entries.get(key);
    if (cached) { this.entries.delete(key); this.entries.set(key, cached); return cached.promise; }
    const entry = { promise: undefined as unknown as Promise<FigureAsset>, bytes: 0, value: undefined as FigureAsset | undefined };
    entry.promise = Promise.resolve().then(load).then(asset => { entry.value = asset; entry.bytes = asset.data.byteLength; this.trim(); return asset; }, error => { if (this.entries.get(key) === entry) this.entries.delete(key); throw error; });
    this.entries.set(key, entry); this.trim();
    return entry.promise;
  }
  private trim() {
    let bytes = [...this.entries.values()].reduce((sum, entry) => sum + entry.bytes, 0);
    while (bytes > this.budget || this.entries.size > this.limit) {
      const key = this.entries.keys().next().value!;
      bytes -= this.entries.get(key)!.bytes; this.entries.delete(key);
    }
  }
}
