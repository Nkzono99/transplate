import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { inside } from './manuscript';

type Source = { root: string; file: string; size: number; modified: number };

/** Opaque, bounded capabilities for project PDFs; no filesystem paths in renderer URLs. */
export class PdfSources {
  private sources = new Map<string, Source>();
  clear() { this.sources.clear(); }
  async add(root: string, file: string) {
    const info = await stat(await inside(root, file));
    if (!info.isFile()) throw new Error('PDF ファイルを選び直してください。');
    if (info.size > 150_000_000) throw new Error('PDF が 150 MB を超えています。');
    const token = randomUUID();
    this.sources.set(token, { root, file, size: info.size, modified: info.mtimeMs });
    while (this.sources.size > 8) this.sources.delete(this.sources.keys().next().value!);
    return `transplate-pdf://${token}/document.pdf`;
  }
  async respond(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const source = url.protocol === 'transplate-pdf:' && url.pathname === '/document.pdf' && !url.search && !url.username && !url.password ? this.sources.get(url.hostname) : undefined;
    const headers = new Headers({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Range', 'Access-Control-Expose-Headers': 'Accept-Ranges,Content-Length,Content-Range', 'Cache-Control': 'no-store', 'Content-Type': 'application/pdf', 'Accept-Ranges': 'bytes' });
    if (!source) return new Response(null, { status: 404, headers });
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405, headers });
    try {
      const absolute = await inside(source.root, source.file), info = await stat(absolute);
      if (info.size !== source.size || info.mtimeMs !== source.modified) return new Response(null, { status: 410, headers });
      let start = 0, end = source.size - 1;
      const range = request.headers.get('Range');
      if (range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(range);
        const a = match?.[1], b = match?.[2];
        if (!match || (!a && !b) || (a && !Number.isSafeInteger(Number(a))) || (b && !Number.isSafeInteger(Number(b)))) {
          headers.set('Content-Range', `bytes */${source.size}`); return new Response(null, { status: 416, headers });
        }
        if (a) { start = Number(a); if (b) end = Math.min(Number(b), end); }
        else { start = Math.max(0, source.size - Number(b)); }
        if (start > end || start >= source.size) { headers.set('Content-Range', `bytes */${source.size}`); return new Response(null, { status: 416, headers }); }
        headers.set('Content-Range', `bytes ${start}-${end}/${source.size}`);
      }
      headers.set('Content-Length', String(Math.max(0, end - start + 1)));
      if (request.method === 'HEAD' || source.size === 0) return new Response(null, { status: range ? 206 : 200, headers });
      const stream = createReadStream(absolute, { start, end });
      const abort = () => stream.destroy();
      request.signal.addEventListener('abort', abort, { once: true });
      stream.once('close', () => request.signal.removeEventListener('abort', abort));
      if (request.signal.aborted) stream.destroy();
      return new Response(Readable.toWeb(stream) as ReadableStream, { status: range ? 206 : 200, headers });
    } catch { return new Response(null, { status: 404, headers }); }
  }
}
