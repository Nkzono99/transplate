export interface SurfaceResource { bytes: number; dispose(): void }

/** Idle decoded surfaces only. Taking transfers ownership to a visible component. */
export class SurfaceCache<T extends SurfaceResource> {
  private entries = new Map<string, T>();
  private bytes = 0;
  constructor(private budget = 24 * 1024 * 1024, private limit = 12) {}
  take(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (entry) { this.entries.delete(key); this.bytes -= entry.bytes; }
    return entry;
  }
  put(key: string, entry: T) {
    this.take(key)?.dispose();
    if (entry.bytes > this.budget || this.limit < 1) { entry.dispose(); return; }
    this.entries.set(key, entry); this.bytes += entry.bytes;
    while (this.bytes > this.budget || this.entries.size > this.limit) this.take(this.entries.keys().next().value!)!.dispose();
  }
  clear() { for (const entry of this.entries.values()) entry.dispose(); this.entries.clear(); this.bytes = 0; }
}
