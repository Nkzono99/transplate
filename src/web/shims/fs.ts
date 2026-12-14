import path from 'path-browserify';
import { workingCopy } from '../vfs';

const missing = (file: string) => Object.assign(new Error(`ENOENT: no such file or directory, '${file}'`), { code: 'ENOENT' });
const normal = (file: string) => path.normalize(file).replace(/\/$/, '');

export async function readFile(file: string, encoding?: string | { encoding?: string }) {
  const copy = workingCopy(normal(file)), data = copy.read(copy.relative(normal(file)));
  if (!data) throw missing(file);
  return (typeof encoding === 'string' ? encoding : encoding?.encoding) ? new TextDecoder().decode(data) : data;
}
export async function writeFile(file: string, data: string | Uint8Array, options?: string | { flag?: string }) {
  const copy = workingCopy(normal(file)), relative = copy.relative(normal(file));
  if (typeof options === 'object' && options.flag === 'wx' && copy.read(relative)) throw Object.assign(new Error(`EEXIST: ${file}`), { code: 'EEXIST' });
  await copy.write(relative, typeof data === 'string' ? new TextEncoder().encode(data) : data);
}
export async function rename(from: string, to: string) {
  const copy = workingCopy(normal(from)), data = copy.read(copy.relative(normal(from)));
  if (!data) throw missing(from);
  await copy.write(copy.relative(normal(to)), data);
  await copy.remove(copy.relative(normal(from)));
}
export async function rm(file: string, options?: { force?: boolean }) {
  try { const copy = workingCopy(normal(file)); await copy.remove(copy.relative(normal(file))); }
  catch (error) { if (!options?.force) throw error; }
}
export async function mkdir() { /* directories exist implicitly */ }
export async function stat(file: string) {
  const copy = workingCopy(normal(file)), relative = copy.relative(normal(file)), data = copy.read(relative);
  if (!data && !copy.isDirectory(relative)) throw missing(file);
  return { size: data?.length ?? 0, mtimeMs: copy.modified(relative), isFile: () => !!data, isDirectory: () => !data };
}
export async function realpath(file: string) {
  await stat(file);
  return normal(file);
}
