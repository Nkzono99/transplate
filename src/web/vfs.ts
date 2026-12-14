import { saveFiles, type CheckoutMeta, type FileRecord } from './store';

/** The open checkout, read and written through the `node:fs/promises` shim the desktop project code uses. */
export class WorkingCopy {
  /** atomicWrite's temporary files live only in memory. */
  private temporary = new Map<string, Uint8Array>();
  constructor(public meta: CheckoutMeta, public files: Map<string, FileRecord>) {}

  relative(path: string) {
    const root = this.meta.root;
    if (path === root) return '';
    if (!path.startsWith(`${root}/`)) throw Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' });
    return path.slice(root.length + 1);
  }
  read(relative: string): Uint8Array | undefined {
    const temporary = this.temporary.get(relative);
    if (temporary) return temporary;
    const record = this.files.get(relative);
    if (!record) return;
    return record.work === undefined ? record.base : record.work ?? undefined;
  }
  isDirectory(relative: string) {
    if (!relative) return true;
    const prefix = `${relative}/`;
    for (const [path, record] of this.files) if (path.startsWith(prefix) && (record.work !== null)) return true;
    return false;
  }
  modified(relative: string) { return this.files.get(relative)?.modified ?? this.meta.fetchedAt; }

  async write(relative: string, data: Uint8Array) {
    if (/\.transplate-[\w-]+\.tmp$/.test(relative)) { this.temporary.set(relative, data); return; }
    const record = { ...this.files.get(relative) };
    if (record.base && equal(record.base, data)) { delete record.work; delete record.modified; }
    else { record.work = data; record.modified = Date.now(); }
    this.files.set(relative, record);
    await saveFiles(this.meta.root, [[relative, record]]);
  }
  async remove(relative: string) {
    if (this.temporary.delete(relative)) return;
    const record = this.files.get(relative);
    if (!record) throw Object.assign(new Error(`ENOENT: ${relative}`), { code: 'ENOENT' });
    if (record.base) { const next = { ...record, work: null, modified: Date.now() }; this.files.set(relative, next); await saveFiles(this.meta.root, [[relative, next]]); }
    else { this.files.delete(relative); await saveFiles(this.meta.root, [[relative, undefined]]); }
  }
  /** Local edits, in the form of `git status`. */
  changes() {
    return [...this.files].flatMap(([path, record]) => record.work === undefined ? [] : [{ path, status: record.work === null ? ' D' : record.base ? ' M' : '??' }]).sort((a, b) => a.path.localeCompare(b.path));
  }
}

export function equal(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

let mounted: WorkingCopy | null = null;
export const mount = (copy: WorkingCopy | null) => { mounted = copy; };
export function workingCopy(path?: string) {
  if (!mounted || (path !== undefined && path !== mounted.meta.root && !path.startsWith(`${mounted.meta.root}/`))) throw Object.assign(new Error(`ENOENT: ${path ?? ''}`), { code: 'ENOENT' });
  return mounted;
}
