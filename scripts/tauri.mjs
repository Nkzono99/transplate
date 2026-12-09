import { spawn } from 'node:child_process';
import { cp, mkdir } from 'node:fs/promises';

const mode = process.argv[2];
if (mode === 'web') {
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', ...(process.argv.includes('--dev') ? [] : ['build'])], { stdio: 'inherit', env: { ...process.env, TRANSPLATE_TAURI: '1' } });
  const code = await new Promise(resolve => child.on('exit', resolve));
  if (code) process.exit(code);
  if (!process.argv.includes('--dev')) {
    for (const name of ['cmaps', 'standard_fonts', 'wasm']) await cp(`node_modules/pdfjs-dist/${name}`, `dist-tauri/pdf-assets/${name}`, { recursive: true });
    await mkdir('dist-tauri/licenses', { recursive: true });
    await cp('node_modules/pdfjs-dist/LICENSE', 'dist-tauri/licenses/pdfjs.txt');
  }
}
