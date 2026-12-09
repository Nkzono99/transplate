import { build } from 'esbuild';
import { cp } from 'node:fs/promises';
await build({ entryPoints: ['electron/main.ts'], outfile: 'dist-electron/main.js', bundle: true, platform: 'node', format: 'esm', external: ['electron', 'electron-updater'], sourcemap: true });
await build({ entryPoints: ['electron/preload.ts'], outfile: 'dist-electron/preload.cjs', bundle: true, platform: 'node', format: 'cjs', external: ['electron'] });
await Promise.all(['cmaps', 'standard_fonts', 'wasm'].map(name => cp(`node_modules/pdfjs-dist/${name}`, `dist/pdf-assets/${name}`, { recursive: true })));
await cp('node_modules/pdfjs-dist/LICENSE', 'dist/pdf-assets/LICENSE');
await cp('docs/licenses/NightOwl-LICENSE.txt', 'dist/NightOwl-LICENSE.txt');
