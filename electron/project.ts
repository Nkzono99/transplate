import { randomUUID } from 'node:crypto';
import { readFile, writeFile, rename, rm, mkdir, stat, realpath } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { run } from './process';
import { parse } from 'smol-toml';
import type { Alignment, RevisionBaseline, CommentRequest, FigureRequest, FigureAsset, GitBranch, Language, Project, PullMode, PullResult, SelectionRequest, SelectionResult } from '../src/shared/types';
import { estimatedCounterpart } from '../src/shared/reading-sync';
import { commentBlocks, hash, inside, isReviewLine, matchSelection, portable, readManuscript } from './manuscript';
import * as repository from './git';
import { resolveSelection } from '../src/shared/review-selection';
import { loadTexContext } from './tex-context';
import { auxReferences } from './math-numbering';
import { mergeAlignments, reapplyComments } from './reapply';
import { readable } from '../src/shared/manuscript-text';
import { expandTexMacros, resolveTexReferences } from '../src/shared/tex';
import { parseThebibliography } from '../src/shared/bibliography';
import { changedSentenceKeys } from '../src/shared/reading-progress';

const exists = async (file: string) => stat(file).then(() => true, () => false);
function languageCheck(language: string): asserts language is Language { if (language !== 'ja' && language !== 'en') throw new Error('言語が不正です。'); }

function splitSource(content: string) {
  const bom = content.startsWith('\uFEFF') ? '\uFEFF' : '';
  return { bom, parts: content.slice(bom.length).split(/(\r\n|\n|\r)/) };
}

export class ProjectService {
  root = '';
  project?: Project;
  private busy = false;
  /** The operation under `exclusive`, and the branch menu's fetch: each waits for the other, so Git never sees both at once. */
  private running?: Promise<unknown>;
  private fetching?: Promise<GitBranch[]>;

  async exclusive<T>(action: () => Promise<T>): Promise<T> {
    if (this.busy) throw new Error('実行中の処理が終わるまでお待ちください。');
    this.busy = true;
    const fetching = this.fetching;
    const run = (async () => { await fetching?.catch(() => undefined); return action(); })();
    this.running = run.catch(() => undefined);
    try { return await run; } finally { this.busy = false; }
  }

  async open(root: string) {
    const previous = this.root;
    // Windows TEMP and selected folders can use short names or directory junctions.
    // Keep identities and relative figure/source paths based on the same canonical root.
    this.root = await realpath(path.resolve(root));
    try { return await this.refresh(); } catch (error) { this.root = previous; throw error; }
  }

  async config(): Promise<any> {
    if (!this.root) throw new Error('プロジェクトを開いてください。');
    return parse(await readFile(await inside(this.root, 'paper.toml'), 'utf8'));
  }

  private mains(config: any): Record<Language, string> {
    const primary = String(config.paper?.main ?? 'manuscript/main.tex');
    const review = config.transplate ?? config.transpalate ?? {};
    return {
      ja: String(review.ja_main ?? (config.paper?.lang === 'en' ? 'manuscript/ja/main.tex' : primary)),
      en: String(review.en_main ?? (config.paper?.lang === 'en' ? primary : 'manuscript/en/main.tex')),
    };
  }

  async refresh(includeGit = true): Promise<Project> {
    const config = await this.config();
    const mains = this.mains(config);
    const documents = {} as Project['documents'];
    const comments: Project['comments'] = [];
    for (const language of ['ja', 'en'] as const) {
      const main = mains[language];
      if (!await exists(path.resolve(this.root, main))) {
        documents[language] = { main, stale: true, paragraphs: [] };
        continue;
      }
      const manuscript = await readManuscript(this.root, main, language);
      const tex = await loadTexContext(this.root, main, manuscript.files);
      comments.push(...manuscript.comments);
      const output = this.outputPath(main);
      let pdf: string | undefined;
      let pdfTime: number | undefined;
      let stale = true;
      if (await exists(path.join(this.root, output))) {
        const absolute = await inside(this.root, output);
        pdf = output; pdfTime = (await stat(absolute)).mtimeMs;
        const times = await Promise.all([...new Set([...manuscript.files.keys(), ...tex.files.keys()])].map(async f => (await stat(await inside(this.root, f))).mtimeMs));
        stale = times.some(t => t > pdfTime!);
      }
      const aux = output.replace(/\.pdf$/i, '.aux');
      if (await exists(path.join(this.root, aux))) {
        const absolute = await inside(this.root, aux), info = await stat(absolute);
        if (info.size < 5_000_000) {
          const seen = new Set<string>();
          let auxBytes = 0;
          const readAux = async (file: string): Promise<Record<string, string>> => {
            if (seen.size >= 100 || seen.has(file)) return {};
            seen.add(file);
            let resolved: string;
            try { resolved = await inside(this.root, file); } catch (error: any) { if (error.code === 'ENOENT') return {}; throw error; }
            const size = (await stat(resolved)).size;
            if (size > 5_000_000 || auxBytes + size > 10_000_000) return {};
            auxBytes += size;
            const raw = await readFile(resolved, 'utf8'), labels = auxReferences(raw);
            for (const input of raw.matchAll(/\\@input\s*\{([^}]+\.aux)\}/g)) Object.assign(labels, await readAux(portable(path.join(path.dirname(file), input[1]))));
            return labels;
          };
          Object.assign(tex.context.references!, await readAux(aux));
        }
      }
      const bbl = output.replace(/\.pdf$/i, '.bbl');
      if (await exists(path.join(this.root, bbl))) {
        const absolute = await inside(this.root, bbl), info = await stat(absolute);
        if (info.size < 5_000_000) {
          const fallback = parseThebibliography(await readFile(absolute, 'utf8'));
          if (Object.keys(fallback).length) {
            tex.context.citations = Object.assign(Object.create(null), fallback, tex.context.citations);
          }
        }
      }
      const paragraphs = manuscript.paragraphs.map(paragraph => ({ ...paragraph, text: readable(resolveTexReferences(expandTexMacros(paragraph.raw, tex.context.macros), tex.context.references)) }));
      documents[language] = { main, pdf, pdfTime, stale, paragraphs, headings: manuscript.headings, tex: tex.context };
    }
    // Share bibliography entries across languages as fallback when only one manuscript declares \bibliography.
    if (documents.ja?.tex && documents.en?.tex && (documents.ja.tex.citations || documents.en.tex.citations)) {
      const jaCites = documents.ja.tex.citations, enCites = documents.en.tex.citations;
      if (enCites) documents.ja.tex.citations = Object.assign(Object.create(null), enCites, jaCites);
      if (jaCites) documents.en.tex.citations = Object.assign(Object.create(null), jaCites, enCites);
    }
    let alignments: Alignment[] = [];
    for (const file of ['.transplate/alignment.json', '.transpalate/alignment.json']) {
      try {
        const saved = JSON.parse(await readFile(await inside(this.root, file), 'utf8'));
        if (Array.isArray(saved)) alignments = saved.filter(a => a && ['source', 'target', 'sourceHash', 'targetHash'].every(k => typeof a[k] === 'string'));
        break;
      } catch (error: any) { if (error.code !== 'ENOENT') throw error; }
    }
    const git = includeGit || !this.project ? await repository.status(this.root) : this.project.git;
    this.project = { root: this.root, title: String(config.paper?.title ?? path.basename(this.root)), documents, comments, alignments, git };
    return this.project;
  }

  outputPath(main: string) {
    const sub = path.relative('manuscript', path.dirname(main));
    const safeSub = sub.startsWith('..') || path.isAbsolute(sub) ? '' : sub;
    return portable(path.join('build', safeSub, `${path.basename(main, '.tex')}.pdf`));
  }

  async pdfFile(language: Language) {
    languageCheck(language);
    const document = this.project?.documents[language];
    if (!document?.pdf) return null;
    const absolute = await inside(this.root, document.pdf);
    if ((await stat(absolute)).size > 150_000_000) throw new Error('PDF が 150 MB を超えています。');
    return absolute;
  }

  async pdf(language: Language) {
    const absolute = await this.pdfFile(language);
    return absolute ? new Uint8Array(await readFile(absolute)) : null;
  }

  async figure(request: FigureRequest): Promise<FigureAsset> {
    languageCheck(request.language);
    if (request.root !== this.root) throw new Error('プロジェクトが切り替わりました。');
    if (typeof request.path !== 'string' || request.path.length > 2000 || /[\0\r\n]/.test(request.path)) throw new Error('図のパスが不正です。');
    const root = this.root, doc = this.project?.documents[request.language];
    if (!doc) throw new Error('原稿を開いてください。');
    const types: Record<string, string> = { '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.gif': 'image/gif' };
    const given = request.path.replace(/^\{(.+)\}$/, '$1').replace(/\\/g, '/');
    const extensions = path.extname(given) ? [''] : ['.pdf', '.png', '.jpg', '.jpeg', '.svg', '.webp'];
    const candidates = [path.dirname(doc.main), ...(doc.tex?.graphicsPaths ?? []).map(directory => path.join(path.dirname(doc.main), directory)), path.dirname(given) === '.' ? 'figures' : ''];
    for (const directory of [...new Set(candidates)]) for (const extension of extensions) {
      const relative = path.join(directory, given + extension), mime = types[path.extname(relative).toLowerCase()];
      if (!mime) continue;
      try {
        const file = await inside(root, relative);
        if ((await stat(file)).size > 60_000_000) throw new Error('図が 60 MB を超えています。');
        const data = new Uint8Array(await readFile(file));
        if (this.root !== root) throw new Error('プロジェクトが切り替わりました。');
        return { file: portable(path.relative(root, file)), mime, data };
      } catch (error: any) { if (error.code !== 'ENOENT') throw error; }
    }
    throw new Error(`図が見つかりません: ${request.path}`);
  }

  async select(request: SelectionRequest): Promise<SelectionResult> {
    languageCheck(request.language);
    const project = this.project ?? await this.refresh();
    const document = project.documents[request.language];
    const other = project.documents[request.language === 'ja' ? 'en' : 'ja'].paragraphs;
    let source = document.paragraphs.find(p => p.id === request.paragraphId);
    let location: SelectionResult['location'] = 'paragraph';
    if (!source) {
      let candidates: Set<string> | undefined;
      if (!document.stale && document.pdf && request.page) {
        candidates = await this.synctexCandidates(document.main, document.pdf, request.page, document.paragraphs);
      }
      try { source = matchSelection(document.paragraphs, request.quote, candidates); location = candidates?.size ? 'synctex' : 'text'; }
      catch { source = matchSelection(document.paragraphs, request.quote); location = 'text'; }
    }
    return resolveSelection(source, other, project.alignments, request, location, document.tex, paragraph => estimatedCounterpart(project, paragraph));
  }

  private async synctexCandidates(main: string, pdf: string, page: number, paragraphs: Project['documents']['ja']['paragraphs']) {
    const name = pdf.replace(/\.pdf$/i, '.synctex.gz');
    if (!await exists(path.join(this.root, name))) return undefined;
    const compressed = await readFile(await inside(this.root, name));
    const raw = new TextDecoder().decode(await promisify(gunzip)(compressed, { maxOutputLength: 100_000_000 }));
    const inputs = new Map<string, string>();
    const matched = new Set<string>();
    let currentPage = 0;
    for (const line of raw.split('\n')) {
      const input = /^Input:(\d+):(.*)$/.exec(line);
      if (input) inputs.set(input[1], portable(path.relative(this.root, path.resolve(this.root, path.dirname(main), input[2].trim()))));
      else if (/^\{\d+$/.test(line)) currentPage = Number(line.slice(1));
      else if (currentPage === page) {
        const record = /^[\[(hvxkg$](\d+),(\d+)/.exec(line);
        if (!record) continue;
        const file = inputs.get(record[1]); const lineno = Number(record[2]);
        for (const p of paragraphs) if (p.file === file && p.line <= lineno && p.endLine >= lineno) matched.add(p.id);
      }
    }
    return matched;
  }

  private async atomicWrite(relative: string, content: string, expected?: string) {
    const absolute = await inside(this.root, relative);
    const temporary = `${absolute}.transplate-${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, content, 'utf8');
      if (expected !== undefined && hash(await readFile(absolute, 'utf8')) !== expected) throw new Error('原稿が別のアプリで更新されました。再読込してコメントを付け直してください。');
      await rename(temporary, absolute);
    } finally { await rm(temporary, { force: true }); }
  }

  async comment(request: CommentRequest) {
    if (typeof request.body !== 'string' || !request.body.trim() || request.body.length > 20_000 || request.body.includes('\0')) throw new Error('コメントは 1〜20,000 文字で入力してください。');
    const project = await this.refresh(false);
    const paragraph = [...project.documents.ja.paragraphs, ...project.documents.en.paragraphs].find(p => p.id === request.paragraphId);
    if (!paragraph || paragraph.hash !== request.expectedHash) throw new Error('選択後に原稿が更新されました。選択し直してください。');
    const absolute = await inside(this.root, paragraph.file);
    const content = await readFile(absolute, 'utf8');
    const { bom, parts } = splitSource(content);
    const position = (paragraph.line - 1) * 2;
    const newline = parts[position + 1] ?? parts[position - 1] ?? '\n';
    const selectedText = String(request.quote).replace(/\s+/g, ' ').trim().slice(0, 8000);
    const inserted = [`%> [selection] ${selectedText}`, ...request.body.trim().replace(/\r\n?/g, '\n').split('\n').map(l => `%> ${l}`)];
    if (isReviewLine(parts[position - 2])) inserted.unshift('%');
    parts.splice(position, 0, ...inserted.flatMap(line => [line, newline]));
    await this.atomicWrite(paragraph.file, bom + parts.join(''), hash(content));
    return this.refresh();
  }

  async removeComment(id: string) {
    const project = await this.refresh(false);
    const comment = project.comments.find(c => c.id === id && c.managed);
    if (!comment) throw new Error('このコメントはアプリから削除できません。');
    const content = await readFile(await inside(this.root, comment.file), 'utf8');
    const { bom, parts } = splitSource(content);
    const lines = parts.filter((_, index) => index % 2 === 0);
    const block = commentBlocks(lines, comment.file, comment.language).find(entry => entry.comment.managed && entry.comment.id === id);
    if (!block) throw new Error('コメントが更新されました。再読込してください。');
    let { start, end } = block;
    if (lines[start - 1] === '%' && isReviewLine(lines[start - 2])) start--;
    else if (lines[end] === '%' && /^\s*%> \[selection\](?: |$)/.test(lines[end + 1] ?? '')) end++;
    parts.splice(start * 2, (end - start) * 2);
    await this.atomicWrite(comment.file, bom + parts.join(''), hash(content));
    return this.refresh();
  }

  /** Rewrites only the body lines, so the `[selection]` quote and the comment's place in the TeX stay as they were. */
  async updateComment(id: string, body: string) {
    if (typeof body !== 'string' || !body.trim() || body.length > 20_000 || body.includes('\0')) throw new Error('コメントは 1〜20,000 文字で入力してください。');
    const project = await this.refresh(false);
    const comment = project.comments.find(c => c.id === id && c.managed);
    if (!comment) throw new Error('このコメントはアプリから編集できません。');
    const content = await readFile(await inside(this.root, comment.file), 'utf8');
    const { bom, parts } = splitSource(content);
    const lines = parts.filter((_, index) => index % 2 === 0);
    const block = commentBlocks(lines, comment.file, comment.language).find(entry => entry.comment.managed && entry.comment.id === id);
    if (!block) throw new Error('コメントが更新されました。再読込してください。');
    const first = block.comment.line - 1;
    const bodyStart = /^\s*%>\s*\[selection\](?: |$)/.test(lines[first]) ? first + 1 : first;
    const newline = parts[bodyStart * 2 - 1] ?? parts[bodyStart * 2 + 1] ?? '\n';
    const replacement = body.trim().replace(/\r\n?/g, '\n').split('\n').map(line => `%> ${line}`);
    parts.splice(bodyStart * 2, (block.end - bodyStart) * 2, ...replacement.flatMap(line => [line, newline]));
    await this.atomicWrite(comment.file, bom + parts.join(''), hash(content));
    return this.refresh();
  }

  async align(sourceId: string, targetId: string) {
    const project = await this.refresh(false);
    const all = [...project.documents.ja.paragraphs, ...project.documents.en.paragraphs];
    const source = all.find(p => p.id === sourceId); const target = all.find(p => p.id === targetId);
    if (!source || !target || source.language === target.language) throw new Error('日英それぞれの段落を選んでください。');
    const alignments = project.alignments.filter(a => ![sourceId, targetId].includes(a.source) && ![sourceId, targetId].includes(a.target));
    alignments.push({ source: sourceId, target: targetId, sourceHash: source.hash, targetHash: target.hash });
    const directory = path.join(this.root, '.transplate');
    await mkdir(directory, { recursive: true });
    await inside(this.root, '.transplate');
    const file = path.join(directory, 'alignment.json');
    if (!await exists(file)) await writeFile(file, '[]\n', { flag: 'wx' });
    await this.atomicWrite('.transplate/alignment.json', `${JSON.stringify(alignments, null, 2)}\n`);
    return this.refresh();
  }

  async build(language: Language) {
    languageCheck(language);
    const project = await this.refresh(false);
    const main = project.documents[language].main;
    await inside(this.root, main);
    const config = await this.config();
    const engine = String(config.build?.engine ?? 'xelatex');
    if (!['xelatex', 'lualatex', 'pdflatex', 'uplatex', 'platex'].includes(engine)) throw new Error(`未対応の TeX エンジンです: ${engine}`);
    const bin = String(config.build?.tex_bin ?? '').replace(/^~(?=[/\\])/, os.homedir());
    const env = { ...process.env, PATH: bin ? `${bin}${path.delimiter}${process.env.PATH ?? ''}` : process.env.PATH };
    const workdir = path.dirname(await inside(this.root, main));
    const outdir = path.dirname(path.join(this.root, this.outputPath(main)));
    await mkdir(outdir, { recursive: true });
    await inside(this.root, portable(path.relative(this.root, outdir)));
    for (const paragraph of project.documents[language].paragraphs) {
      const relative = path.relative(workdir, path.join(this.root, paragraph.file));
      if (!relative.startsWith('..') && !path.isAbsolute(relative)) await mkdir(path.dirname(path.join(outdir, relative)), { recursive: true });
    }
    const job = path.basename(main, '.tex');
    const args = ['-no-shell-escape', '-interaction=nonstopmode', '-halt-on-error', '-file-line-error', '-synctex=1', `-output-directory=${outdir}`, path.basename(main)];
    let output = '';
    const inputs = `${workdir}${path.delimiter}${path.join(this.root, 'manuscript')}${path.delimiter}`;
    const buildEnv = { ...env, BIBINPUTS: inputs + (process.env.BIBINPUTS ?? ''), BSTINPUTS: inputs + (process.env.BSTINPUTS ?? '') };
    output += await run(engine, args, workdir, buildEnv, 180_000);
    const aux = await readFile(path.join(outdir, `${job}.aux`), 'utf8').catch(() => '');
    const bib = String(config.build?.bib ?? 'bibtex');
    if (bib === 'biber' && await exists(path.join(outdir, `${job}.bcf`))) output += await run('biber', [`--input-directory=${outdir}`, `--output-directory=${outdir}`, job], workdir, buildEnv);
    else if (bib === 'bibtex' && aux.includes('\\bibdata') && aux.includes('\\citation{')) output += await run('bibtex', [job], outdir, buildEnv);
    // Two further passes resolve bibliography and cross-references.
    for (let pass = 0; pass < 2; pass++) output += await run(engine, args, workdir, buildEnv, 180_000);
    if (engine.endsWith('platex')) output += await run('dvipdfmx', ['-o', `${job}.pdf`, `${job}.dvi`], outdir, buildEnv);
    if (!await exists(path.join(outdir, `${job}.pdf`))) throw new Error('TeX が PDF を出力しませんでした。');
    return { project: await this.refresh(), output: output.slice(-20000) };
  }

  async pull(mode?: PullMode): Promise<PullResult> {
    // Read the working tree again in case another editor committed changes since the last reload.
    // A missing or invalid manuscript may itself be repaired by the incoming commit.
    const before = await this.refresh(false).catch(() => undefined);
    const { output, diverged, conflict } = await repository.pull(this.root, mode);
    const project = await this.refresh();
    if (diverged) return { project, output, diverged };
    if (conflict) return { project, output, conflict };
    const changedSentences = before && {
      ja: changedSentenceKeys(before.documents.ja, project.documents.ja),
      en: changedSentenceKeys(before.documents.en, project.documents.en),
    };
    return { project, output, changedSentences };
  }
  /**
   * After a conflict, rebuilds this branch on the remote one: the remote files, with the review comments of the
   * local commits put back. Only comment lines may differ where both sides changed a file. The old commits stay
   * reachable from refs/transplate/before-reapply.
   */
  async reapplyComments() {
    const current = await repository.status(this.root);
    if (!current.available || !current.upstream) throw new Error('追跡先のある Git ブランチを開いてください。');
    if (current.files.length) throw new Error('変更をコミットしてから実行してください。');
    const git = (args: string[]) => repository.git(this.root, args);
    let output = await git(['fetch']);
    const base = (await git(['merge-base', 'HEAD', '@{upstream}'])).trim();
    const list = async (from: string, to: string) => (await git(['diff', '--name-only', '--no-renames', from, to])).split('\n').map(file => file.trim()).filter(Boolean);
    const ours = await list(base, 'HEAD'), theirs = new Set(await list(base, '@{upstream}'));
    const show = (revision: string, file: string) => git(['show', `${revision}:${file}`]).catch(() => undefined);
    const languageOf = (file: string): Language => this.project?.comments.find(comment => comment.file === file)?.language
      ?? (this.project?.documents.en.paragraphs.some(paragraph => paragraph.file === file) ? 'en' : 'ja');
    const writes = new Map<string, string>(), approximate: string[] = [];
    let placed = 0;
    for (const file of ours) {
      const local = await show('HEAD', file);
      if (local === undefined) throw new Error(`手元で削除したファイルがあるため付け直せません: ${file}。Git クライアントで解消してください。`);
      if (!theirs.has(file)) { writes.set(file, local); continue; }
      const remote = await show('@{upstream}', file), original = await show(base, file) ?? '';
      if (remote === undefined) throw new Error(`リモートで削除されたファイルがあるため付け直せません: ${file}。`);
      if (/(^|\/)alignment\.json$/.test(file)) { const merged = mergeAlignments(local, remote); if (merged) { writes.set(file, merged); continue; } }
      const result = reapplyComments(original, local, remote, file, languageOf(file));
      if (!result) throw new Error(`コメント以外の変更が競合しているため付け直せません: ${file}。Git クライアントで解消してください。`);
      writes.set(file, result.content); placed += result.placed; approximate.push(...result.approximate);
    }
    // The previous commits stay reachable, in case anything needs to be recovered by hand.
    await git(['update-ref', 'refs/transplate/before-reapply', 'HEAD']);
    output += await git(['reset', '--keep', '@{upstream}']);
    for (const [file, content] of writes) {
      const target = path.join(this.root, file);
      await mkdir(path.dirname(target), { recursive: true });
      await inside(this.root, portable(path.relative(this.root, path.dirname(target))));
      await writeFile(target, content, 'utf8');
    }
    const changed = (await repository.status(this.root)).files.map(file => file.path);
    if (changed.length) output += await repository.commit(this.root, `review: コメントを付け直して取り込み（${placed} 件）`, changed);
    return { project: await this.refresh(), output, approximate };
  }

  async commit(message: string, files: string[]) { const output = await repository.commit(this.root, message, files); return { project: await this.refresh(), output }; }
  async push() { const output = await repository.push(this.root); return { project: await this.refresh(), output }; }
  /** A fetch asked for during Sync starts after it; one already under way is shared rather than run twice. */
  branches(fetch = false) {
    if (!fetch) return repository.branches(this.root);
    const root = this.root, running = this.running;
    return this.fetching ??= (async () => { await running; return repository.branches(root, true); })().finally(() => { this.fetching = undefined; });
  }
  /** A branch whose manuscript cannot be read is left again, so the open project always matches the working tree. */
  async switchBranch(name: string) {
    const previous = (await repository.status(this.root)).branch;
    await repository.switchBranch(this.root, name);
    try { return await this.refresh(); } catch (error) {
      const back = previous && previous !== '(detached)' && await repository.switchBranch(this.root, previous).then(() => true, () => false);
      if (back) await this.refresh().catch(() => undefined);
      throw new Error(`ブランチ ${name} の原稿を読み込めませんでした。${back ? `${previous} に戻しました。` : ''}\n${(error as Error).message}`);
    }
  }
  revisions() { return repository.revisions(this.root); }
  /** The paragraphs of both manuscripts at `sha`, with paper.toml as it was then; a manuscript missing then has none. */
  async baseline(sha: string): Promise<RevisionBaseline> {
    if (!this.root) throw new Error('プロジェクトを開いてください。');
    const root = this.root, read = (file: string) => repository.fileAt(root, sha, file);
    const config = await read('paper.toml').then(parse, () => undefined) ?? await this.config();
    const mains = this.mains(config);
    const documents = { ja: [], en: [] } as RevisionBaseline['documents'];
    for (const language of ['ja', 'en'] as const) {
      const manuscript = await readManuscript(root, mains[language], language, read).catch(() => undefined);
      documents[language] = manuscript?.paragraphs.map(paragraph => paragraph.raw) ?? [];
    }
    if (!documents.ja.length && !documents.en.length) throw new Error(`${sha.slice(0, 7)} には原稿が見つかりません。`);
    return { sha, documents };
  }
  async diff(files: string[]) {
    const current = await repository.status(this.root);
    if (files.some(file => !current.files.some(f => f.path === file))) throw new Error('変更ファイルを選び直してください。');
    if (!files.length) return '';
    const paths = files.map(f => `:(literal)${f}`);
    const unstaged = await repository.git(this.root, ['diff', '--no-ext-diff', '--', ...paths]);
    const staged = await repository.git(this.root, ['diff', '--cached', '--no-ext-diff', '--', ...paths]);
    const untracked = await Promise.all(files.filter(f => current.files.some(s => s.path === f && s.status === '??')).map(async f => `+++ ${f}\n${(await readFile(await inside(this.root, f), 'utf8')).slice(0, 100000)}`));
    return [unstaged, staged, ...untracked].filter(Boolean).join('\n').slice(0, 200000);
  }
}
