import { Resvg } from '@resvg/resvg-js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

// Render the supplied SVG faithfully, including its transparent rounded corners.
const svg = await readFile(new URL('../src/assets/app-icon.svg', import.meta.url), 'utf8');
const render = size => new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();
const sizes = [16, 24, 32, 48, 64, 128, 256];
const images = sizes.map(render);
const directory = Buffer.alloc(6 + sizes.length * 16);
directory.writeUInt16LE(1, 2);
directory.writeUInt16LE(sizes.length, 4);
let offset = directory.length;
for (let index = 0; index < sizes.length; index++) {
  const entry = 6 + index * 16;
  directory[entry] = directory[entry + 1] = sizes[index] === 256 ? 0 : sizes[index];
  directory.writeUInt16LE(1, entry + 4);
  directory.writeUInt16LE(32, entry + 6);
  directory.writeUInt32LE(images[index].length, entry + 8);
  directory.writeUInt32LE(offset, entry + 12);
  offset += images[index].length;
}
await mkdir(new URL('../build/', import.meta.url), { recursive: true });
await writeFile(new URL('../build/icon.ico', import.meta.url), Buffer.concat([directory, ...images]));
await writeFile(new URL('../build/icon.png', import.meta.url), render(512));
