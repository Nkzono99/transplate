import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { readFileSync, readdirSync } from 'node:fs';
import { Resvg } from '@resvg/resvg-js';

/**
 * The iPad/browser build. The desktop project code (electron/project.ts and its helpers) runs unchanged on
 * top of shims: the file system is the checkout in IndexedDB, and git is the GitHub API.
 */
const local = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const version = JSON.parse(readFileSync(local('./package.json'), 'utf8')).version as string;
const shims: Record<string, string> = {
  'node:fs/promises': local('./src/web/shims/fs.ts'),
  'node:path': local('./node_modules/path-browserify/index.js'),
  'node:crypto': local('./src/web/shims/crypto.ts'),
  'node:os': local('./src/web/shims/os.ts'),
  'node:zlib': local('./src/web/shims/zlib.ts'),
  'node:util': local('./src/web/shims/util.ts'),
};
const electronModules: Record<string, string> = { './git': local('./src/web/git.ts'), './process': local('./src/web/shims/process.ts') };

function browserBackend(): Plugin {
  return {
    name: 'transplate-browser-backend', enforce: 'pre',
    resolveId(source, importer) {
      if (shims[source]) return shims[source];
      if (importer && /[\\/]electron[\\/]/.test(importer) && electronModules[source]) return electronModules[source];
    },
  };
}

/** Home-screen icons and a service worker that keeps every built file for offline use. */
function installable(): Plugin {
  return {
    name: 'transplate-installable', apply: 'build',
    generateBundle(_options, bundle) {
      // iOS rounds the corners itself and shows transparency as black, so draw the tile full-bleed.
      const svg = readFileSync(local('./src/assets/app-icon.svg'), 'utf8').replace(/<rect [^>]*\/>/, '<rect width="160" height="160" fill="#403F53"/>');
      for (const size of [180, 192, 512]) this.emitFile({ type: 'asset', fileName: `icon-${size}.png`, source: new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng() });
      this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: JSON.stringify({
        name: 'Transplate', short_name: 'Transplate', lang: 'ja', start_url: './', scope: './', display: 'standalone',
        background_color: '#F0F0F0', theme_color: '#F0F0F0',
        icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png' }],
      }, null, 2) });
      // PDF.js reads character maps, standard fonts and its image decoders from here (see pdf-runtime.ts).
      const pdfPrefetch: string[] = [];
      for (const folder of ['cmaps', 'standard_fonts', 'wasm']) for (const name of readdirSync(local(`./node_modules/pdfjs-dist/${folder}`))) {
        const fileName = `pdf-assets/${folder}/${name}`;
        this.emitFile({ type: 'asset', fileName, source: readFileSync(local(`./node_modules/pdfjs-dist/${folder}/${name}`)) });
        // Background-warm only practical PDF assets (skip LICENSE files and rare legacy cmaps; those are cached on demand).
        if (!/^LICENSE/i.test(name) && (folder !== 'cmaps' || /^(?:Adobe-Japan1|UniJIS|90ms|H\.bcmap|V\.bcmap|RKSJ)/i.test(name))) {
          pdfPrefetch.push(`./${fileName}`);
        }
      }
      this.emitFile({ type: 'asset', fileName: 'pdf-assets/LICENSE', source: readFileSync(local('./node_modules/pdfjs-dist/LICENSE')) });
      // Keep the install precache small (HTML, JS, CSS, WOFF2 fonts, icons) so iPadOS installs quickly and reliably.
      // Legacy .ttf/.woff fonts and PDF assets are cached on demand and in a shared cache across app updates.
      const coreFiles = [
        './',
        ...Object.keys(bundle).filter(name => !/\.(?:ttf|woff)$/i.test(name)).map(name => `./${name}`),
        './icon-180.png', './icon-192.png', './icon-512.png', './manifest.webmanifest',
      ];
      const cache = `transplate-${version}-${Date.now().toString(36)}`;
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: `const CACHE = ${JSON.stringify(cache)};
const PDF_CACHE = 'transplate-pdf-assets-v1';
const FILES = ${JSON.stringify([...new Set(coreFiles)])};
const PDF_PREFETCH = ${JSON.stringify([...new Set(pdfPrefetch)])};
self.addEventListener('install', event => { event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES)).then(() => self.skipWaiting())); });
// A page opened before an update still loads its own chunks lazily, so the previous version's cache is kept.
const stamp = key => parseInt(key.slice(key.lastIndexOf('-') + 1), 36) || 0;
async function warmPdfAssets() {
  const cache = await caches.open(PDF_CACHE);
  const queue = PDF_PREFETCH.slice();
  const worker = async () => {
    while (queue.length) {
      const file = queue.shift();
      if (!file) break;
      try {
        if (await cache.match(file)) continue;
        const response = await fetch(file);
        if (response.ok) await cache.put(file, response);
      } catch {}
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
}
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => {
    const previous = keys.filter(key => key !== CACHE && key !== PDF_CACHE && key.startsWith('transplate-')).sort((a, b) => stamp(b) - stamp(a))[0];
    return Promise.all(keys.filter(key => key !== CACHE && key !== PDF_CACHE && key !== previous).map(key => caches.delete(key)));
  }).then(() => self.clients.claim()));
  void warmPdfAssets().catch(() => {});
});
const ROOT = new URL('./', self.registration.scope).href;
const OWN = new Set(FILES.map(file => new URL(file, self.registration.scope).href));
const ASSETS = new URL('assets/', self.registration.scope).href;
const PDF_ASSETS = new URL('pdf-assets/', self.registration.scope).href;
// This version's cache first, then shared PDF assets, then any previous version's cache for open tabs.
const match = request => caches.open(CACHE).then(cache => cache.match(request, { ignoreSearch: true }))
  .then(hit => hit || caches.open(PDF_CACHE).then(cache => cache.match(request, { ignoreSearch: true })))
  .then(hit => hit || caches.match(request, { ignoreSearch: true }));
// Only the app's own files are served from the cache; everything else goes to the network as usual.
self.addEventListener('fetch', event => {
  const request = event.request, url = new URL(request.url);
  url.search = '';
  if (request.method !== 'GET') return;
  if (request.mode === 'navigate') {
    event.respondWith(match(ROOT).then(hit => hit || fetch(request).catch(() => match(ROOT))));
    return;
  }
  const isPdfAsset = url.href.startsWith(PDF_ASSETS);
  if (!(OWN.has(url.href) || url.href.startsWith(ASSETS) || isPdfAsset)) return;
  event.respondWith(match(request).then(hit => hit || fetch(request).then(response => {
    if (response.ok) {
      const copy = response.clone();
      const target = isPdfAsset ? PDF_CACHE : CACHE;
      void caches.open(target).then(cache => cache.put(request, copy)).catch(() => {});
    }
    return response;
  })));
});
` });
    },
  };
}

export default defineConfig({
  root: local('./web'),
  base: './',
  publicDir: false,
  plugins: [browserBackend(), react(), installable()],
  resolve: {
    // Safari lacks APIs the modern PDF.js build uses (Map.prototype.getOrInsertComputed); its legacy build carries them.
    alias: [
      { find: /^pdfjs-dist$/, replacement: local('./node_modules/pdfjs-dist/legacy/build/pdf.mjs') },
      { find: /^pdfjs-dist\/build\/pdf\.worker\.min\.mjs/, replacement: local('./node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs') },
    ],
  },
  define: { 'import.meta.env.VITE_APP_VERSION': JSON.stringify(version) },
  server: { host: '127.0.0.1', port: 5174, strictPort: true, fs: { allow: [local('.')] } },
  preview: { host: '127.0.0.1', port: 4174, strictPort: true },
  build: { target: 'es2023', outDir: local('./dist-web'), emptyOutDir: true },
});
