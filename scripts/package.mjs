import { packager } from '@electron/packager';
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const staging = await mkdtemp(path.join(os.tmpdir(), 'transplate-package-'));
await Promise.all(['dist', 'dist-electron'].map(name => cp(name, path.join(staging, name), { recursive: true })));
const metadata = JSON.parse(await readFile('package.json', 'utf8'));
const runtime = JSON.parse(await readFile('node_modules/electron/package.json', 'utf8'));
await writeFile(path.join(staging, 'package.json'), JSON.stringify({ name: metadata.name, version: metadata.version, description: metadata.description, type: 'module', main: metadata.main }));
await mkdir('release', { recursive: true });
const outputs = await packager({ dir: staging, out: 'release', name: 'Transplate', executableName: 'Transplate', platform: process.platform, arch: process.arch, asar: true, prune: false, overwrite: true, appBundleId: 'io.transplate.desktop', appVersion: metadata.version, electronVersion: runtime.version, win32metadata: { CompanyName: 'Transplate', FileDescription: 'Bilingual LaTeX manuscript review', ProductName: 'Transplate' } });
console.log(`Packaged desktop app: ${outputs.join(', ')}`);
