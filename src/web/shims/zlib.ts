/** SyncTeX files are gzip; the browser decompresses them with DecompressionStream. */
export function gunzip(data: Uint8Array, options: { maxOutputLength?: number }, callback: (error: Error | null, value: Uint8Array) => void) {
  new Response(new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer().then(buffer => {
    if (options.maxOutputLength && buffer.byteLength > options.maxOutputLength) throw new Error('SyncTeX が大きすぎます。');
    callback(null, new Uint8Array(buffer));
  }, error => callback(error, new Uint8Array()));
}
