import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  base: './',
  resolve: { alias: { './native/runtime': fileURLToPath(new URL(process.env.TRANSPLATE_TAURI ? './src/native/bridge.ts' : './src/native/runtime.ts', import.meta.url)) } },
  plugins: [react(), ...(process.env.TRANSPLATE_TAURI ? [{ name: 'native-csp', transformIndexHtml: (html: string) => html.replace(/\s*<meta http-equiv="Content-Security-Policy"[^>]*>/, '') }] : [])],
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  worker: { format: 'es' },
  build: { target: 'es2023', outDir: process.env.TRANSPLATE_TAURI ? 'dist-tauri' : 'dist' },
});
