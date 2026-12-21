export type Language = 'ja' | 'en';
export type PdfSource = Uint8Array | string;
export interface Paragraph {
  id: string;
  language: Language;
  file: string;
  key: string;
  ordinal: number;
  line: number;
  endLine: number;
  raw: string;
  text: string;
  hash: string;
  section: string;
  headingId?: string;
  marker?: string;
}
export interface ReviewComment {
  id: string;
  file: string;
  language: Language;
  line: number;
  body: string;
  quote: string;
  managed: boolean;
}
export interface DocumentInfo {
  main: string;
  pdf?: string;
  pdfTime?: number;
  stale: boolean;
  paragraphs: Paragraph[];
  headings?: ManuscriptHeading[];
  tex?: TexContext;
}
export interface ManuscriptHeading { id: string; title: string; level: number; kind?: string; number?: string; appendix?: boolean; labels?: string[]; paragraphId?: string }
export interface TexMacro { body: string; args: number; optional?: string }
export interface EquationReference { tex: string; tag?: string }
export interface CitationEntry {
  key: string;
  authors?: string;
  year?: string;
  title?: string;
  titleItalic?: boolean;
  containerPrefix?: string;
  container?: string;
  containerItalic?: boolean;
  volume?: string;
  issue?: string;
  pages?: string;
  note?: string;
  publisher?: string;
  doi?: string;
  url?: string;
  /** Fallback text for plain `\bibitem` entries. */
  raw?: string;
}
export interface TexContext {
  macros: Record<string, TexMacro>;
  graphicsPaths: string[];
  references?: Record<string, string>;
  equations?: Record<string, string[]>;
  captions?: Record<string, string>;
  equationLabels?: Record<string, EquationReference>;
  citations?: Record<string, CitationEntry>;
}
export interface FigureRequest { language: Language; path: string; root: string }
export interface FigureAsset { file: string; mime: string; data: Uint8Array }
export interface RecentProject { root: string; title: string; lastOpened: number }
export interface GitFile { path: string; status: string }
export interface GitStatus {
  available: boolean;
  branch: string;
  remote?: string;
  upstream?: string;
  ahead: number;
  behind: number;
  files: GitFile[];
}
/** `remote`: only on origin; switching to it creates a local branch that tracks it. `gone`: deleted on origin. */
export interface GitBranch { name: string; current: boolean; remote: boolean; gone?: boolean; subject?: string; date?: number }
export interface Alignment { source: string; target: string; sourceHash: string; targetHash: string }
export interface Project {
  root: string;
  title: string;
  documents: Record<Language, DocumentInfo>;
  comments: ReviewComment[];
  alignments: Alignment[];
  git: GitStatus;
}
export interface SelectionRequest {
  language: Language;
  quote: string;
  paragraphId?: string;
  page?: number;
  x?: number;
  y?: number;
  sentenceIndices?: number[];
  interaction?: 'flip';
}
export interface SentenceMatch {
  sourceIndices: number[];
  targetIndices: number[];
  sourceRaw: string;
  targetRaw: string;
  estimated: boolean;
}
export interface SelectionResult {
  selectedIndices?: number[];
  source: Paragraph;
  target?: Paragraph;
  quote: string;
  match: 'confirmed' | 'marker' | 'estimated' | 'none';
  location: 'text' | 'synctex' | 'paragraph';
  sentences: SentenceMatch[];
}
export interface PdfKeyboardCommand { id: number; data: PdfSource; selection: SelectionResult; quote: string; flip: boolean; direction: number }
export interface CommentRequest {
  paragraphId: string;
  expectedHash: string;
  body: string;
  quote: string;
}
export interface OperationResult { project: Project; output: string }
/** A tag or commit the preview can show changes against. */
export interface GitRevision { kind: 'tag' | 'commit'; name: string; sha: string; subject: string; date?: number }
/** The manuscript's paragraphs (their TeX) at a revision, by language. */
export interface RevisionBaseline { sha: string; documents: Record<Language, string[]> }
export const pullModes = ['ff', 'merge', 'rebase'] as const;
/** ff: fast-forward only; merge: `merge --no-ff`; rebase: rebase local commits onto the upstream. */
export type PullMode = typeof pullModes[number];
/** `conflict`: the merge or rebase was aborted and the branch restored; comments can be re-applied instead. */
export type PullResult = OperationResult & { changedSentences?: Record<Language, string[]>; diverged?: { ahead: number; behind: number }; conflict?: { files: string[] } };
/** `approximate`: quotes of comments whose sentence was not found and that were placed nearby. */
export type ReapplyResult = OperationResult & { approximate: string[] };
export interface GitHubRepository { name: string; visibility: 'public' | 'private' | 'internal' }
export type GitHubRepositories =
  | { status: 'ready'; account: string; repositories: GitHubRepository[] }
  | { status: 'missing' | 'signed-out' | 'error' };
export type CloneRequest = { url: string } | { repository: string };
export interface UpdateState {
  version: string;
  background: boolean;
  phase: 'unsupported' | 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'error';
  availableVersion?: string;
  percent?: number;
  checkedAt?: number;
  message?: string;
  /** Web version: whether the service worker has cached the app for offline startup. */
  offlineReady?: boolean;
}
export interface DesktopAPI {
  /** 'web' is the iPad/browser version: GitHub instead of folders, no TeX build, no update installer. */
  platform?: 'desktop' | 'web';
  /** Browser version: stores the GitHub token used for the repository list, downloads and commits. */
  githubToken?(token: string): Promise<void>;
  updates(): Promise<UpdateState>;
  updateBackground(enabled: boolean): Promise<UpdateState>;
  checkUpdate(): Promise<void>;
  downloadUpdate(): Promise<void>;
  installUpdate(): Promise<void>;
  onUpdate(listener: (state: UpdateState) => void): () => void;
  onUpdateSettings(listener: () => void): () => void;
  closeCommentWindow(): Promise<void>;
  focusReviewWindow(target: 'document' | 'comment'): Promise<void>;
  pinCommentWindow(pinned: boolean): Promise<void>;
  onCommentWindowClosed(listener: () => void): () => void;
  initial(): Promise<Project | null>;
  recent(): Promise<RecentProject[]>;
  activate(root: string): Promise<Project>;
  open(): Promise<Project | null>;
  githubRepositories(): Promise<GitHubRepositories>;
  clone(request: CloneRequest): Promise<Project | null>;
  refresh(): Promise<Project>;
  pdf(language: Language): Promise<PdfSource | null>;
  figure(request: FigureRequest): Promise<FigureAsset>;
  select(request: SelectionRequest): Promise<SelectionResult>;
  comment(request: CommentRequest): Promise<Project>;
  removeComment(id: string): Promise<Project>;
  updateComment(id: string, body: string): Promise<Project>;
  build(language: Language): Promise<OperationResult>;
  pull(mode?: PullMode): Promise<PullResult>;
  /** After a conflict: take the remote version and put this side's review comments back onto it. */
  reapplyComments(): Promise<ReapplyResult>;
  commit(message: string, files: string[]): Promise<OperationResult>;
  push(): Promise<OperationResult>;
  /** Branches as last fetched; with `fetch`, asks the remote first, which needs the network. */
  branches(fetch?: boolean): Promise<GitBranch[]>;
  /** Refused while tracked files have uncommitted changes, so review comments stay on the branch they were written on. */
  switchBranch(name: string): Promise<Project>;
  diff(files: string[]): Promise<string>;
  /** Tags and recent commits; the browser version asks GitHub, so it needs the network. */
  revisions(): Promise<GitRevision[]>;
  baseline(sha: string): Promise<RevisionBaseline>;
}
declare global { interface Window { transplate?: DesktopAPI } }
