/** Checkouts of GitHub repositories kept on the device, so manuscripts open and take comments offline. */
export interface CheckoutMeta {
  root: string; owner: string; repo: string; branch: string;
  /** The commit the base files come from, and its tree. */
  commit: string; tree: string;
  /** The remote head seen at the last successful contact, for "behind". */
  remoteHead?: string;
  title: string; lastOpened: number; fetchedAt: number;
}
/** `base` is the file at `commit`; `work` is the local edit (null: deleted). */
export interface FileRecord { base?: Uint8Array; baseSha?: string; work?: Uint8Array | null; modified?: number }

const name = 'transplate', version = 1;
let opened: Promise<IDBDatabase> | undefined;
function database() {
  return opened ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(name, version);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('checkouts')) db.createObjectStore('checkouts', { keyPath: 'root' });
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function done<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
}
async function store(names: 'checkouts' | 'files', mode: IDBTransactionMode) { return (await database()).transaction(names, mode).objectStore(names); }
const fileKey = (root: string, path: string) => `${root}\n${path}`;
const range = (root: string) => IDBKeyRange.bound(`${root}\n`, `${root}\n￿`);

export async function checkouts(): Promise<CheckoutMeta[]> { return done((await store('checkouts', 'readonly')).getAll()); }
export async function checkout(root: string): Promise<CheckoutMeta | undefined> { return done((await store('checkouts', 'readonly')).get(root)); }
export async function saveCheckout(meta: CheckoutMeta) { await done((await store('checkouts', 'readwrite')).put(meta)); }

export async function loadFiles(root: string) {
  const files = (await store('files', 'readonly'));
  const [keys, values] = await Promise.all([done(files.getAllKeys(range(root))), done(files.getAll(range(root)))]);
  return new Map(keys.map((key, index) => [String(key).slice(root.length + 1), values[index] as FileRecord]));
}
/** Writes several files in one transaction, so a pull or commit is stored entirely or not at all. */
export async function saveFiles(root: string, changes: Iterable<[string, FileRecord | undefined]>, meta?: CheckoutMeta) {
  const db = await database();
  const transaction = db.transaction(meta ? ['files', 'checkouts'] : ['files'], 'readwrite');
  const files = transaction.objectStore('files');
  for (const [path, record] of changes) record ? files.put(record, fileKey(root, path)) : files.delete(fileKey(root, path));
  if (meta) transaction.objectStore('checkouts').put(meta);
  await new Promise<void>((resolve, reject) => { transaction.oncomplete = () => resolve(); transaction.onerror = () => reject(transaction.error); transaction.onabort = () => reject(transaction.error); });
}
export async function removeCheckout(root: string) {
  const db = await database();
  const transaction = db.transaction(['files', 'checkouts'], 'readwrite');
  transaction.objectStore('files').delete(range(root));
  transaction.objectStore('checkouts').delete(root);
  await new Promise<void>((resolve, reject) => { transaction.oncomplete = () => resolve(); transaction.onerror = () => reject(transaction.error); });
}
