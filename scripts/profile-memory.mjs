// Read-only workload: isolated profile, synthetic manuscript by default, no TeX/Git writes.
import { _electron as electron } from 'playwright';
import electronPath from 'electron';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { launchTauri } from './tauri-session.mjs';

const option = name => { const index = process.argv.indexOf(name); return index < 0 ? undefined : process.argv[index + 1]; };
const base = await mkdtemp(path.join(os.tmpdir(), 'transplate-memory-'));
const output = option('--output') ?? 'artifacts/memory.json';
const supplied = option('--project');
const root = supplied ? path.resolve(supplied) : path.join(base, 'paper');
const pages = Number(option('--pages') ?? 40);
if (!supplied) {
  await cp('examples/demo-paper', root, { recursive: true });
  await mkdir(path.join(root, 'build/en'), { recursive: true });
  await mkdir(path.join(root, 'figures'), { recursive: true });
  const pdf = await PDFDocument.create(); const font = await pdf.embedFont(StandardFonts.TimesRoman);
  for (let number = 1; number <= pages; number++) {
    const page = pdf.addPage([595, 842]);
    page.drawText(`Memory benchmark page ${number}`, { x: 50, y: 775, font, size: 20 });
    for (let line = 0; line < 32; line++) page.drawText(`This is selectable manuscript text on line ${line + 1}.`, { x: 50, y: 730 - line * 19, font, size: 12 });
  }
  await writeFile(path.join(root, 'build/en/main.pdf'), await pdf.save());
  const figure = await PDFDocument.create();
  const page = figure.addPage([800, 500]);
  page.drawRectangle({ x: 25, y: 25, width: 750, height: 450, color: rgb(.16, .63, .6) });
  const data = await figure.save();
  let figures = '\n\\section{Figure workload}\n\n';
  for (let i = 1; i <= 16; i++) {
    await writeFile(path.join(root, `figures/chart-${i}.pdf`), data);
    figures += `Figure ${i}.\n\n\\includegraphics[width=0.9\\linewidth]{../figures/chart-${i}.pdf}\n\n`;
  }
  const main = path.join(root, 'manuscript/main.tex');
  await writeFile(main, (await readFile(main, 'utf8')).replace('\\end{document}', `${figures}\\end{document}`));
}
const env = { ...process.env, TRANSPLATE_SMOKE: '1' };
delete env.ELECTRON_RUN_AS_NODE; delete env.TRANSPLATE_PROJECT; delete env.TRANSPLATE_DEV_URL;
const packaged = option('--packaged');
const native = option('--tauri') ? await launchTauri({ executable: option('--tauri'), base, folders: [root] }) : null;
const app = native ? null : await electron.launch({ executablePath: packaged ? path.resolve(packaged) : electronPath, args: [...(packaged ? [] : [option('--app') ? path.resolve(option('--app')) : '.']), `--user-data-dir=${path.join(base, 'profile')}`, '--disable-features=CalculateNativeWinOcclusion'], env });
const samples = []; const errors = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let window;
async function sample(stage) {
  await sleep(2000);
  const processes = native ? await native.metrics() : await app.evaluate(({ app }) => app.getAppMetrics().map(({ type, memory }) => ({ type, privateMiB: (memory.privateBytes ?? 0) / 1024, workingSetMiB: memory.workingSetSize / 1024 })));
  const surfaces = await window.evaluate(() => {
    const canvases = [...document.querySelectorAll('canvas')];
    return { canvasCount: canvases.filter(canvas => canvas.width > 0 && canvas.height > 0).length, canvasMiB: canvases.reduce((bytes, canvas) => bytes + canvas.width * canvas.height * 4, 0) / 1024 ** 2, textSpans: document.querySelectorAll('.textLayer span').length, pdfPages: document.querySelectorAll('.pdf-page').length, figures: document.querySelectorAll('.embedded-figure').length };
  });
  const result = { stage, privateMiB: processes.reduce((sum, item) => sum + item.privateMiB, 0), workingSetMiB: processes.reduce((sum, item) => sum + item.workingSetMiB, 0), workers: window.workers().length, processes, ...surfaces };
  samples.push(result); console.log(JSON.stringify(result));
}
try {
  window = native?.window ?? await app.firstWindow(); window.setDefaultTimeout(20000);
  await window.setViewportSize({ width: 1480, height: 900 });
  window.on('pageerror', error => errors.push(error.message));
  await window.locator('.welcome').waitFor(); await sample('welcome');
  if (app) await app.evaluate(({ dialog }, root) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [root] }); }, root);
  await window.getByRole('button', { name: '開く', exact: true }).click();
  await window.locator('.sidebar').waitFor();
  await window.getByRole('button', { name: '本文', exact: true }).click(); await sample('reader-top');
  await window.locator('.paragraph-action').first().click();
  await window.getByLabel('添削コメント', { exact: true }).waitFor();
  const response = await window.evaluate(async () => {
    const input = document.querySelector('textarea[aria-label="添削コメント"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    const typing = [], flipping = [], warmup = [];
    // setTimeout(0) is clamped/coalesced on Windows; use an unclamped next task.
    const channel = new MessageChannel(); let next;
    channel.port1.onmessage = () => next();
    const nextTask = () => new Promise(resolve => { next = resolve; channel.port2.postMessage(null); });
    for (let i = 0; i < 126; i++) {
      const start = performance.now();
      setter.call(input, `Memory profile draft ${i}`);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await nextTask();
      (i < 6 ? warmup : typing).push(performance.now() - start);
    }
    channel.port1.close(); channel.port2.close();
    await new Promise(resolve => setTimeout(resolve, 400));
    if (!localStorage.getItem('transplate.views').includes('Memory profile draft 125')) throw new Error('React input was not exercised');
    for (let i = 0; i < 60; i++) {
      const sentence = document.querySelector('[data-paragraph] [data-sentence="0"]');
      const before = sentence.getAttribute('data-flipped');
      const start = performance.now();
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => { observer.disconnect(); reject(new Error('Flip timed out')); }, 10000);
        const observer = new MutationObserver(() => {
          if (sentence.getAttribute('data-flipped') !== before) { observer.disconnect(); clearTimeout(timer); resolve(); }
        });
        observer.observe(sentence, { attributes: true });
        sentence.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, shiftKey: true }));
      });
      flipping.push(performance.now() - start);
    }
    const summarize = values => { const sorted = [...values].sort((a, b) => a - b); return { medianMs: sorted[Math.floor(sorted.length / 2)], p95Ms: sorted[Math.ceil(sorted.length * .95) - 1], samples: values }; };
    return { timing: 'input to MessageChannel task (6 warmup, 120 samples); flip to DOM mutation (60 samples)', warmup, typing: summarize(typing), flipping: summarize(flipping), mathNodes: document.querySelectorAll('.katex').length, domNodes: document.querySelectorAll('*').length };
  });
  samples.push({ stage: 'response', ...response }); console.log(JSON.stringify({ stage: 'response', ...response }));
  if (!process.argv.includes('--response-only')) {
  for (let position = 0; position <= 1; position += .1) {
    await window.locator('.document-scroll').evaluate((area, ratio) => { area.scrollTop = (area.scrollHeight - area.clientHeight) * ratio; }, position); await sleep(300);
  }
  await sample('reader-after-scroll');
  const project = await window.evaluate(() => window.transplate.refresh());
  const language = project.documents.en.pdf ? 'en' : 'ja';
  await window.getByRole('button', { name: language === 'en' ? 'EN English' : 'JA 日本語', exact: true }).click();
  await window.getByRole('button', { name: 'PDF', exact: true }).click();
  await window.locator('.pdf-page').first().waitFor();
  await window.locator('.pdf-page').first().evaluate(element => element.scrollIntoView({ block: 'center' }));
  await window.waitForFunction(() => document.querySelector('.pdf-page canvas')?.width > 0);
  await sample('pdf-top');
  const count = await window.locator('.pdf-page').count();
  for (let i = 0; i < count; i++) {
    await window.locator('.pdf-page').nth(i).evaluate(element => element.scrollIntoView({ block: 'center' }));
    await window.waitForFunction(i => { const page = document.querySelectorAll('.pdf-page')[i]; const canvas = page.querySelector('canvas'); return canvas?.width > 300 && page.querySelector('.textLayer span'); }, i);
    await sleep(180);
  }
  await sample('pdf-after-all-pages');
  await window.locator('.pdf-page').first().evaluate(element => element.scrollIntoView({ block: 'center' }));
  await window.waitForFunction(() => document.querySelector('.pdf-page .textLayer span'));
  await sample('pdf-return-top');
  if (process.argv.includes('--assert-bounds')) {
    for (const row of samples.filter(row => row.stage.startsWith('pdf-'))) {
      if (row.canvasCount > 6 || row.canvasMiB > 48 || row.workers > (native ? 2 : 1)) throw new Error(`Unbounded PDF resources: ${JSON.stringify(row)}`);
    }
    for (const row of samples.filter(row => row.stage.startsWith('reader-'))) {
      if (row.workers > (native ? 2 : 1)) throw new Error(`PDF figures did not share a worker: ${row.workers}`);
    }
  }
  await window.getByRole('button', { name: '本文', exact: true }).click(); await sample('reader-after-pdf');
  }
  if (errors.length) throw new Error(errors.join('\n'));
} finally {
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify({ runtime: native ? 'Tauri + WebView2' : 'Electron', version: native ? (await window.evaluate(() => window.transplate.updates())).version : await app.evaluate(({ app }) => app.getVersion()).catch(() => 'unknown'), workload: supplied ? 'local manuscript (path omitted)' : `synthetic ${pages} pages and 16 PDF figures`, samples, errors }, null, 2));
  if (native) await native.close(); else await app.close();
}
