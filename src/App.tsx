import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, ArrowUpRight, BookOpen, Check, ChevronUp, MoreHorizontal, ListTree, Search, Repeat2, CircleCheck, CircleDashed, ChevronDown, ChevronRight, Circle, Code2, Download, FileText, Flag, FolderOpen, GitBranch, GitCommitHorizontal, GitCompare, Highlighter, EyeOff, Github, Languages, LoaderCircle, MessageSquare, PanelRightClose, PanelRightOpen, Plus, RefreshCw, Send, Settings, Sparkles, X, ZoomIn, ZoomOut } from 'lucide-react';
import type { Language, PdfSource, Paragraph, Project, ReviewComment, SelectionRequest, SelectionResult, RecentProject, UpdateState, ManuscriptHeading, PdfKeyboardCommand, PullMode, GitBranch as BranchInfo, GitRevision, RevisionBaseline } from './shared/types';
import { UpdateSettings } from './components/UpdateSettings';
import { CommentComposer } from './components/CommentComposer';
import { FloatingComment, openCommentHost } from './components/FloatingComment';
import { CloneForm } from './components/CloneForm';
import { FindBar } from './components/FindBar';
import { ReadingGauge } from './components/ReadingGauge';
import { useReadingProgress } from './components/use-reading-progress';
import { useImmediateTaps } from './components/use-immediate-taps';
import { useReviewMarks, useReviewMasks } from './components/use-review-marks';
import appIcon from './assets/app-icon.svg';
import { TexContent } from './components/TexContent';
import { SentenceText } from './components/SentenceText';
import { ReaderBody, type SentenceFlips } from './components/ReaderBody';
import { findCommentParagraph, indexCommentHighlights, selectParagraph, selectionComments } from './shared/review-selection';
import { CommentCard } from './components/CommentCard';
import { ReferencePopover } from './components/ReferencePopover';
import { PreviewProvider } from './components/PreviewContext';
import { readInteraction, mouseFlips, revealSentence, selectionContainsPoint, shortcut, shortcutLabel } from './shared/interaction';
import { splitSentences } from './shared/sentences';
import { headingNumber } from './shared/float-labels';
import { correspondingPosition } from './shared/reading-sync';
import { readable } from './shared/manuscript-text';
import { resolveTexReferences } from './shared/tex';
import { readReaderFonts, readerFontStyle } from './shared/reader-fonts';
import { indexReading } from './shared/reading-progress';
import { diffRevision } from './shared/revision-diff';
import { filterReviewMasks, readMarkers, showsMarker, type MarkerKind } from './shared/markers';
import { normalizeQuickComment, quickCommentSlot, readQuickComments } from './shared/quick-comments';
const PdfViewer = lazy(() => import('./components/PdfViewer').then(module => ({ default: module.PdfViewer })));

const api = window.transplate;
/** The iPad/browser version: GitHub repositories, no folders, no TeX build. */
const web = api?.platform === 'web';
/** Without a mouse and keyboard, a toolbar offers what keys and right-click do on the desktop. */
const touch = web || matchMedia('(pointer: coarse)').matches;
/** A phone held upright: one column, and the review panel becomes a sheet from the bottom. */
const phoneQuery = matchMedia('(max-width: 700px) and (orientation: portrait)');
const subscribePhone = (listener: () => void) => { phoneQuery.addEventListener('change', listener); return () => phoneQuery.removeEventListener('change', listener); };
/** peek: the translation and actions; full: everything about the sentence; compose: the comment input above the keyboard. */
type Sheet = 'peek' | 'full' | 'compose';
const names = { ja: '日本語', en: 'English' };
function editingText() {
  return !!document.activeElement?.matches('input,textarea,select,[contenteditable="true"]');
}
function blockedTouchSelection(node: Node | null, longPress: boolean, currentMode: 'pdf' | 'reader' | 'tex') {
  const element = node?.nodeType === Node.ELEMENT_NODE ? node as Element : node?.parentElement;
  if (!element || element.closest('input,textarea,select,[contenteditable="true"]')) return false;
  if (element.closest('button,.touch-toolbar,.app-header,.sidebar,.document-footer,.review-tabs,.review-panel-footer,.handoff-bar,.sheet-top,.paper-eyebrow,.paper-end,.workspace.review-closed>.review-panel')) return true;
  return longPress && currentMode !== 'tex' && !!element.closest('.manuscript-prose');
}
const noHeadings: ManuscriptHeading[] = [];
const noPositions: number[] = [];
type Modal = 'clone' | 'git' | 'log' | null;
type ScrollAnchor = { id: string; offset: number };
/** Reading position carried across a language switch: the counterpart paragraph, or the scroll ratio when none is found. */
type LanguageAnchor = { id: string; offset: number; progress: number } | { ratio: number };
type ReadingMenu = { root: string; language: Language; headingId: string; x: number; y: number; trigger: HTMLButtonElement };
type ProjectView = { language: Language; mode: 'pdf' | 'reader' | 'tex'; drafts: Record<string, string>; selection: SelectionResult | null; zoom: number; scroll: number; anchor?: ScrollAnchor };
function restoredViews(): Map<string, ProjectView> {
  try {
    const entries = JSON.parse(localStorage.getItem('transplate.views') ?? '[]');
    return new Map(entries.filter(([root, view]: [string, ProjectView]) => typeof root === 'string' && view && ['ja', 'en'].includes(view.language) && ['pdf', 'reader', 'tex'].includes(view.mode) && typeof view.drafts === 'object').slice(-20));
  } catch { return new Map(); }
}

export function App() {
  const [project, setProject] = useState<Project | null>(null);
  const [assetVersion, setAssetVersion] = useState(0);
  const [language, setLanguage] = useState<Language>('ja');
  const [mode, setMode] = useState<'pdf' | 'reader' | 'tex'>('pdf');
  const [selection, setSelection] = useState<SelectionResult | null>(null);
  const [flips, setFlips] = useState<SentenceFlips>({});
  const [flipReset, setFlipReset] = useState(0);
  const [interaction, setInteraction] = useState(() => readInteraction(localStorage.getItem('transplate.interaction')));
  const [fonts, setFonts] = useState(() => readReaderFonts(localStorage.getItem('transplate.readerFonts')));
  const fontStyles = useMemo(() => {
    const ja = readerFontStyle('ja', fonts.ja), en = readerFontStyle('en', fonts.en);
    return { '--manuscript-font-ja': ja.family, '--manuscript-font-en': en.family, '--manuscript-weight-ja': ja.weight, '--manuscript-weight-en': en.weight } as React.CSSProperties;
  }, [fonts]);
  const [focusCommentOnSelect, setFocusCommentOnSelect] = useState(() => localStorage.getItem('transplate.focusCommentOnSelect') === 'true');
  /** Commit & Push pushes right after committing unless the reader prefers to push separately. */
  const [pushAfterCommit, setPushAfterCommit] = useState(() => localStorage.getItem('transplate.pushAfterCommit') !== 'false');
  /** One Sync button in place of Pull and Commit & Push. */
  const [gitSync, setGitSync] = useState(() => (localStorage.getItem('transplate.gitSync') ?? String(web)) === 'true');
  /** Sync rebases a diverged history by itself; a conflict aborts it and restores the branch. */
  const [syncRebase, setSyncRebase] = useState(() => localStorage.getItem('transplate.syncRebase') !== 'false');
  const [longPressFlip, setLongPressFlip] = useState(() => localStorage.getItem('transplate.longPressFlip') !== 'false');
  /** Set while Sync waits for the reader to choose merge or rebase; the push follows the chosen pull. */
  const syncing = useRef(false);
  /** The Sync key handler outlives renders; it calls the current sync. */
  const syncRef = useRef<() => Promise<void>>(async () => {});
  const [readingMode, setReadingMode] = useState(() => (localStorage.getItem('transplate.readingMode') ?? String(web)) === 'true');
  const [readingMenu, setReadingMenu] = useState<ReadingMenu | null>(null);
  const [quickComments, setQuickComments] = useState(() => readQuickComments(localStorage.getItem('transplate.quickComments')));
  const [pullChoice, setPullChoice] = useState<{ ahead: number; behind: number } | null>(null);
  const [flagsCleared, setFlagsCleared] = useState(false);
  const focusAfterSelection = focusCommentOnSelect && !readingMode;
  const [recentProjects, setRecentProjects] = useState<RecentProject[]>([]);
  const [projectPicker, setProjectPicker] = useState(false);
  /** The tags and commits offered as what to compare with, while that menu is open. */
  const [revisionMenu, setRevisionMenu] = useState<GitRevision[] | null>(null);
  const [compare, setCompare] = useState<{ root: string; revision: GitRevision; baseline: RevisionBaseline }>();
  const [markers, setMarkers] = useState(() => readMarkers(localStorage.getItem('transplate.markers')));
  const [markerMenu, setMarkerMenu] = useState(false);
  /** The project menu's branches: those known locally at once, then the remote's when the fetch answers. */
  const [branchList, setBranchList] = useState<{ branches: BranchInfo[]; checking: boolean; failed?: boolean }>({ branches: [], checking: false });
  const [updateState, setUpdateState] = useState<UpdateState | null>(null);
  const [showUpdates, setShowUpdates] = useState(false);
  /** The browser version's notice of a new version, closed until the next one. */
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const [commentAction, setCommentAction] = useState<{ request: SelectionRequest; x: number; y: number } | null>(null);
  const views = useRef<Map<string, ProjectView>>(null!);
  if (!views.current) views.current = restoredViews();
  const currentView = useRef<{ root: string; language: Language; mode: 'pdf' | 'reader' | 'tex'; drafts: Record<string,string>; selection: SelectionResult | null; zoom: number } | null>(null);
  const scrollToRestore = useRef<{ top: number; anchor?: ScrollAnchor } | null>(null);
  const languageAnchor = useRef<LanguageAnchor | null>(null);
  const drafts = useRef<Record<string, string>>({});
  const persistenceTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [modal, setModal] = useState<Modal>(null);
  const [cloneURL, setCloneURL] = useState('');
  const [log, setLog] = useState('');
  const [pdf, setPdf] = useState<PdfSource | null>(null);
  const [zoom, setZoom] = useState(1.05);
  const [commentFilter, setCommentFilter] = useState<'all' | Language>('all');
  const [sideTab, setSideTab] = useState<'review' | 'comments'>('review');
  const [shift, setShift] = useState(false);
  const [pickedFiles, setPickedFiles] = useState<string[]>([]);
  const [message, setMessage] = useState('review: 原稿に添削コメントを追加');
  const [diff, setDiff] = useState('');
  const sequence = useRef(0);
  const shifted = useRef(false);
  const lastTap = useRef<{ key: string; time: number }>(undefined);
  const press = useRef<{ id: number; pen: boolean; x: number; y: number; down: number; timer: number; fired: boolean }>(undefined);
  const penUsed = useRef(-Infinity);
  const tapHandled = useRef(-Infinity);
  const selectionInput = useRef<HTMLTextAreaElement>(null);
  const [commentHost, setCommentHost] = useState<HTMLElement | null>(null);
  const documentArea = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const sentenceReveal = useRef(0);
  const pdfCommandSequence = useRef(0);
  // The sentence reached with the next-flag key. While it stays selected, saving a comment moves on to the next flag.
  const sweepTarget = useRef<{ id: string; index: number } | undefined>(undefined);
  const afterSave = useRef<'next' | 'flag' | undefined>(undefined);
  const selectionAnchor = useRef<{ id: string; position: number } | undefined>(undefined);
  const [pdfCommand, setPdfCommand] = useState<PdfKeyboardCommand>();
  /** A pull that conflicted and was undone; comments can be re-applied onto the remote version. */
  const [conflict, setConflict] = useState<{ files: string[] } | null>(null);
  /** Comments whose sentence was gone after re-applying, placed near their old position. */
  const [approximate, setApproximate] = useState<string[]>([]);
  /** 0 while the find bar is closed; each Ctrl+F increments it to focus the input again. */
  const [find, setFind] = useState(0);
  /** Narrow screens show the outline over the manuscript on request. */
  const [outlineOpen, setOutlineOpen] = useState(false);
  const phone = useSyncExternalStore(subscribePhone, () => touch && phoneQuery.matches);
  const phoneRef = useRef(phone); phoneRef.current = phone;
  const [sheet, setSheet] = useState<Sheet>('peek');
  const [phoneMenu, setPhoneMenu] = useState(false);
  /** iPad: the translation and comment panel is closed by default, leaving the manuscript the whole width. */
  const tablet = touch && !phone;
  const [reviewOpen, setReviewOpen] = useState(() => (localStorage.getItem('transplate.reviewPanel') ?? (touch ? 'closed' : 'open')) === 'open');
  /** Opened only to write a comment; closes again once the comment is saved. */
  const reviewTemporary = useRef(false);
  const tabletRef = useRef(tablet); tabletRef.current = tablet;
  const reviewOpenRef = useRef(reviewOpen); reviewOpenRef.current = reviewOpen;
  const focusDocument = useCallback(() => {
    if (commentHost && !document.hasFocus()) void api?.focusReviewWindow('document').catch(() => {});
    documentArea.current?.focus({ preventScroll: true });
  }, [commentHost]);
  const focusComment = useCallback(() => {
    // Focus inside the tap itself, so iOS opens the keyboard; the sheet grows when the input gains focus.
    if (phoneRef.current) setSheet('compose');
    if (tabletRef.current && !reviewOpenRef.current) { reviewTemporary.current = true; setReviewOpen(true); }
    const input = selectionInput.current;
    if (input) {
      input.focus({ preventScroll: true });
      if (input.ownerDocument !== document) void api?.focusReviewWindow('comment').catch(() => {});
    }
    else {
      setSideTab('review');
      requestAnimationFrame(() => {
        if (!document.querySelector('[role="dialog"]')) selectionInput.current?.focus({ preventScroll: true });
      });
    }
  }, []);
  const doc = project?.documents[language];
  const showPdfComments = mode === 'pdf' && !!doc?.pdf;
  const commentHighlights = useMemo(() => doc && project?.comments.length
    ? indexCommentHighlights(doc, project.comments.filter(comment => comment.language === language), showPdfComments)
    : undefined, [doc, project?.comments, language, showPdfComments]);
  const reviewMarks = useReviewMarks(project, language, setError);
  const reading = useReadingProgress(project, language, readingMode, setError, reviewMarks.flags, commentHighlights?.masks);
  const toolbarTaps = useImmediateTaps();
  const reviewMasks = useReviewMasks(doc, reviewMarks.flags, reviewMarks.changes, reading.readKeys);
  const navigation = useMemo(() => (doc?.paragraphs ?? []).flatMap(paragraph => splitSentences(paragraph.raw).flatMap(sentence => {
    const quote = readable(resolveTexReferences(sentence.renderRaw ?? sentence.raw, doc?.tex?.references));
    return /[\p{L}\p{N}]/u.test(quote) ? [{ paragraph, index: sentence.index, quote }] : [];
  })), [doc?.paragraphs, doc?.tex]);
  const flagPositions = useMemo(() => {
    if (!doc || !reviewMarks.flags.size) return noPositions;
    const index = indexReading(doc);
    return navigation.flatMap((item, position) => {
      const key = index.byParagraph.get(item.paragraph.id)?.keys[item.index];
      return key && reviewMarks.flags.has(key) ? [position] : [];
    });
  }, [doc, navigation, reviewMarks.flags]);
  const draftKey = selection ? `${selection.source.id}:${selection.sentences.flatMap(match => match.sourceIndices).join(',') || 'paragraph'}` : '';
  const other = language === 'ja' ? 'en' : 'ja';
  currentView.current = project ? { root: project.root, language, mode, drafts: drafts.current, selection, zoom } : null;
  function rememberView(persist = true) {
    const view = currentView.current;
    const area = document.querySelector('.document-scroll');
    let anchor: ScrollAnchor | undefined;
    if (area && view) {
      const top = area.getBoundingClientRect().top;
      // Read group boxes only; inspecting offscreen text would force its layout.
      const group = [...area.querySelectorAll('.paragraph-group')].find(group => group.getBoundingClientRect().bottom > top);
      const paragraph = group?.querySelector<HTMLElement>('[data-paragraph]');
      if (paragraph) anchor = { id: paragraph.dataset.paragraph!, offset: paragraph.getBoundingClientRect().top - top };
    }
    if (view) { views.current.delete(view.root); views.current.set(view.root, { ...view, scroll: area?.scrollTop ?? 0, anchor }); }
    // Synchronous persistence also runs before Electron closes windows for an update.
    if (persist) localStorage.setItem('transplate.views', JSON.stringify([...views.current].slice(-20)));
  }
  function scheduleViewSave() {
    clearTimeout(persistenceTimer.current);
    persistenceTimer.current = setTimeout(() => {
      try { rememberView(); } catch { setError('入力途中のコメントをPCに保持できませんでした。終了前に TeX に保存してください。'); }
    }, 250);
  }
  const recordDraft = useCallback((key: string, value: string) => {
    drafts.current[key] = value;
    if (currentView.current) currentView.current.drafts = drafts.current;
    scheduleViewSave();
  }, []);
  function displayProject(next: Project) {
    setAssetVersion(value => value + 1);
    setReadingMenu(null);
    const view = views.current.get(next.root);
    setProject(next); setLanguage(view?.language ?? 'ja'); setMode(view?.mode ?? (readingMode ? 'reader' : 'pdf'));
    drafts.current = { ...(view?.drafts ?? {}) }; setZoom(view?.zoom ?? 1.05); setFlips({}); setFlipReset(value => value + 1);
    const source = view?.selection && next.documents[view.language].paragraphs.find(p => p.id === view.selection!.source.id && p.hash === view.selection!.source.hash);
    const target = view?.selection?.target && next.documents[view.language === 'ja' ? 'en' : 'ja'].paragraphs.find(p => p.id === view.selection!.target!.id && p.hash === view.selection!.target!.hash);
    setSelection(source && view?.selection ? { ...view.selection, source, target, sentences: target ? view.selection.sentences : [], match: target ? view.selection.match : 'none' } : null);
    setProjectPicker(false); setCommentAction(null); setModal(null); scrollToRestore.current = { top: view?.scroll ?? 0, anchor: view?.anchor };
  }
  async function openProject() {
    if (!api || busy) return; rememberView(); ++sequence.current;
    await perform('プロジェクトを開く', () => api.open(), next => { if (next) displayProject(next); });
  }
  async function activateProject(root: string) {
    if (!api || busy || root === currentView.current?.root) { setProjectPicker(false); return; }
    rememberView(); ++sequence.current;
    await perform('プロジェクトを切り替え', () => api.activate(root), displayProject);
  }

  async function switchBranch(branch: BranchInfo) {
    setProjectPicker(false);
    if (!api || busy || branch.current) return;
    await perform('ブランチを切り替え', () => api.switchBranch(branch.name), next => {
      ++sequence.current; syncing.current = false;
      setProject(next); setAssetVersion(value => value + 1); setSelection(null); setPullChoice(null); setConflict(null);
      setNotice(`${branch.name} に切り替えました`);
    });
  }

  const perform = useCallback(async <T,>(label: string, operation: () => Promise<T>, apply?: (result: T) => void) => {
    setBusy(label); setError('');
    try { const result = await operation(); apply?.(result); return result; }
    catch (err) { setError((err as Error).message.replace(/^Error invoking remote method '[^']+': Error: /, '')); }
    finally { setBusy(''); }
  }, []);

  useEffect(() => { if (api) void perform('読込み中', () => api.initial(), next => { if (next) displayProject(next); }); }, []);
  useEffect(() => {
    if (!api) return;
    const stop = api.onUpdate(setUpdateState);
    const stopOpen = api.onUpdateSettings(() => setShowUpdates(true));
    api.updates().then(setUpdateState).catch(() => {});
    return () => { stop(); stopOpen(); };
  }, []);
  useEffect(() => api?.onCommentWindowClosed(() => {
    setCommentHost(null);
    setSideTab('review');
  }), []);
  useEffect(() => {
    rememberView(false);
    scheduleViewSave();
    return () => clearTimeout(persistenceTimer.current);
  }, [project?.root, language, mode, selection, zoom]);
  useEffect(() => {
    const save = () => { try { rememberView(); } catch { /* a visible error is already shown by autosave */ } };
    window.addEventListener('beforeunload', save);
    return () => window.removeEventListener('beforeunload', save);
  }, []);
  useEffect(() => {
    function down(event: KeyboardEvent) {
      if (!event.defaultPrevented && !event.isComposing && event.keyCode !== 229 && !modal && !showUpdates && interaction.sync && shortcut(event) === interaction.sync) {
        event.preventDefault();
        if (!event.repeat && currentView.current) void syncRef.current();
        return;
      }
      if (!event.defaultPrevented && !event.isComposing && event.keyCode !== 229 && !modal && !showUpdates && shortcut(event) === interaction.focus) {
        event.preventDefault(); if (event.repeat) return;
        if (selection && documentArea.current?.contains(document.activeElement)) focusComment();
        else focusDocument();
        return;
      }
      if (event.key === 'Shift') setShift(true);
      if (event.key === 'Escape' && !modal) { setPullChoice(null); syncing.current = false; setCommentAction(null); setProjectPicker(false); ++sequence.current; setFlips({}); setFlipReset(value => value + 1); setSelection(null); window.getSelection()?.removeAllRanges(); }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f' && !modal && !showUpdates && currentView.current) { event.preventDefault(); setFind(value => value + 1); return; }
      if ((event.ctrlKey || event.metaKey) && event.key === 'o' && !web) { event.preventDefault(); if (api && !busy) void openProject(); }
    }
    const up = (e: KeyboardEvent) => { if (e.key === 'Shift') setShift(false); };
    const blur = () => setShift(false);
    window.addEventListener('keydown', down); window.addEventListener('keyup', up); window.addEventListener('blur', blur);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur); };
  }, [busy, perform, modal, showUpdates, interaction.focus, interaction.sync, selection, focusComment, focusDocument]);
  useEffect(() => { if (phone && mode !== 'reader') setMode('reader'); }, [phone, mode]);
  // Lock the root viewport on touch screens and keep the top header anchored to the visual viewport when zoomed or panned.
  useEffect(() => {
    if (!touch) return;
    document.documentElement.classList.add('touch-locked');
    const syncHeader = () => {
      if (!editingText() && (window.scrollX || window.scrollY)) window.scrollTo(0, 0);
      const header = headerRef.current, vv = window.visualViewport;
      if (!header || !vv) return;
      const scale = vv.scale || 1;
      const moved = scale > 1.005 || Math.abs(vv.offsetTop) > 0.5 || Math.abs(vv.offsetLeft) > 0.5;
      if (!moved) { header.style.transform = ''; header.style.width = ''; return; }
      header.style.transform = `translate3d(${vv.offsetLeft}px, ${vv.offsetTop}px, 0) scale(${1 / scale})`;
      header.style.width = `${Math.round(vv.width * scale)}px`;
    };
    syncHeader();
    const vv = window.visualViewport;
    let blurTimer: number | undefined;
    const onFocusOut = () => { clearTimeout(blurTimer); blurTimer = window.setTimeout(syncHeader, 120); };
    const header = headerRef.current;
    // Block touch-dragging the header bar itself (except inside the scrollable project menu) so Safari never drags it off-screen.
    // Only preventDefault once the touch actually drags (>8px) or multi-touches: Apple Pencil emits micro-touchmove jitter even on
    // a stationary tap, and preventing default on that first touchmove makes iPadOS Safari cancel the synthetic click event.
    let dragStart: { id: number; x: number; y: number } | undefined;
    let penTap: { id: number; button: HTMLButtonElement; x: number; y: number } | undefined;
    let penClick: { button: HTMLButtonElement; timer: number } | undefined;
    const onHeaderTouchStart = (event: TouchEvent) => {
      if ((event.target as Element | null)?.closest('.project-menu,.header-menu')) { dragStart = undefined; return; }
      const t = event.changedTouches[0];
      if (t) dragStart = { id: t.identifier, x: t.clientX, y: t.clientY };
    };
    const blockHeaderDrag = (event: TouchEvent) => {
      if ((event.target as Element | null)?.closest('.project-menu,.header-menu')) return;
      if (event.touches.length > 1) { event.preventDefault(); return; }
      if (!dragStart) return;
      const t = Array.from(event.touches).find(item => item.identifier === dragStart!.id);
      if (t && Math.hypot(t.clientX - dragStart.x, t.clientY - dragStart.y) > 8) event.preventDefault();
    };
    const clearHeaderTouch = () => { dragStart = undefined; };
    // Safety net for iPadOS Safari: when touch-action:none is active on the header, Apple Pencil taps can occasionally skip the
    // synthetic click. If no native click follows a stationary pen pointerup, trigger the button once.
    const onHeaderPointerDown = (event: PointerEvent) => {
      if (event.pointerType !== 'pen' || !event.isPrimary) return;
      if (penClick) { clearTimeout(penClick.timer); penClick = undefined; }
      const button = (event.target as Element | null)?.closest<HTMLButtonElement>('button:not(:disabled)');
      if (!button || button.closest('.project-menu,.header-menu')) { penTap = undefined; return; }
      penTap = { id: event.pointerId, button, x: event.clientX, y: event.clientY };
    };
    const onHeaderPointerUp = (event: PointerEvent) => {
      if (!penTap || penTap.id !== event.pointerId) return;
      const tap = penTap; penTap = undefined;
      if (Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 14) return;
      if (!tap.button.contains(event.target as Node) && (event.target as Element | null)?.closest('button') !== tap.button) return;
      const button = tap.button;
      const timer = window.setTimeout(() => {
        if (penClick?.timer === timer) penClick = undefined;
        if (button.isConnected && !button.disabled) button.click();
      }, 40);
      penClick = { button, timer };
    };
    const onHeaderPointerCancel = (event: PointerEvent) => {
      if (penTap?.id === event.pointerId) penTap = undefined;
    };
    const onHeaderClickCapture = (event: MouseEvent) => {
      if (penClick && (penClick.button === event.target || penClick.button.contains(event.target as Node))) {
        clearTimeout(penClick.timer); penClick = undefined;
      }
    };
    header?.addEventListener('touchstart', onHeaderTouchStart, { passive: true });
    header?.addEventListener('touchmove', blockHeaderDrag, { passive: false });
    header?.addEventListener('touchend', clearHeaderTouch, { passive: true });
    header?.addEventListener('touchcancel', clearHeaderTouch, { passive: true });
    header?.addEventListener('pointerdown', onHeaderPointerDown);
    header?.addEventListener('pointerup', onHeaderPointerUp);
    header?.addEventListener('pointercancel', onHeaderPointerCancel);
    header?.addEventListener('click', onHeaderClickCapture, true);
    vv?.addEventListener('resize', syncHeader);
    vv?.addEventListener('scroll', syncHeader);
    window.addEventListener('scroll', syncHeader, { passive: true });
    window.addEventListener('resize', syncHeader);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      clearTimeout(blurTimer);
      if (penClick) clearTimeout(penClick.timer);
      document.documentElement.classList.remove('touch-locked');
      header?.removeEventListener('touchstart', onHeaderTouchStart);
      header?.removeEventListener('touchmove', blockHeaderDrag);
      header?.removeEventListener('touchend', clearHeaderTouch);
      header?.removeEventListener('touchcancel', clearHeaderTouch);
      header?.removeEventListener('pointerdown', onHeaderPointerDown);
      header?.removeEventListener('pointerup', onHeaderPointerUp);
      header?.removeEventListener('pointercancel', onHeaderPointerCancel);
      header?.removeEventListener('click', onHeaderClickCapture, true);
      vv?.removeEventListener('resize', syncHeader);
      vv?.removeEventListener('scroll', syncHeader);
      window.removeEventListener('scroll', syncHeader);
      window.removeEventListener('resize', syncHeader);
      document.removeEventListener('focusout', onFocusOut);
      if (headerRef.current) { headerRef.current.style.transform = ''; headerRef.current.style.width = ''; }
    };
  }, []);
  useEffect(() => { setSheet('peek'); }, [selection?.source.id, selection?.selectedIndices?.join(',')]);
  useEffect(() => { if (!flagsCleared) return; const timer = setTimeout(() => setFlagsCleared(false), 850); return () => clearTimeout(timer); }, [flagsCleared]);
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(''), 4500); return () => clearTimeout(timer); }, [notice]);
  useEffect(() => {
    let canceled = false; setPdf(null);
    if (api && mode === 'pdf' && doc?.pdf) api.pdf(language).then(data => { if (!canceled) setPdf(data); }).catch(err => { if (!canceled) setError(err.message); });
    return () => { canceled = true; };
  }, [project?.root, language, doc?.pdfTime, mode, assetVersion]);

  useEffect(() => { localStorage.setItem('transplate.interaction', JSON.stringify(interaction)); }, [interaction]);
  useEffect(() => { localStorage.setItem('transplate.readerFonts', JSON.stringify(fonts)); }, [fonts]);
  useEffect(() => { localStorage.setItem('transplate.focusCommentOnSelect', String(focusCommentOnSelect)); }, [focusCommentOnSelect]);
  useEffect(() => { localStorage.setItem('transplate.pushAfterCommit', String(pushAfterCommit)); }, [pushAfterCommit]);
  useEffect(() => { localStorage.setItem('transplate.gitSync', String(gitSync)); }, [gitSync]);
  useEffect(() => { if (!reviewTemporary.current) localStorage.setItem('transplate.reviewPanel', reviewOpen ? 'open' : 'closed'); }, [reviewOpen]);
  useEffect(() => { localStorage.setItem('transplate.syncRebase', String(syncRebase)); }, [syncRebase]);
  useEffect(() => { localStorage.setItem('transplate.longPressFlip', String(longPressFlip)); }, [longPressFlip]);
  useEffect(() => { localStorage.setItem('transplate.markers', JSON.stringify(markers)); }, [markers]);
  useEffect(() => { localStorage.setItem('transplate.readingMode', String(readingMode)); }, [readingMode]);
  useEffect(() => { localStorage.setItem('transplate.quickComments', JSON.stringify(quickComments)); }, [quickComments]);
  useEffect(() => { if (api) api.recent().then(setRecentProjects).catch(() => {}); }, [project?.root]);
  useEffect(() => {
    if (!api || !projectPicker || !project?.git.available) return;
    let live = true;
    setBranchList({ branches: [], checking: true });
    api.branches().then(branches => { if (live) setBranchList(list => list.checking ? { ...list, branches } : list); }, () => {});
    api.branches(true).then(branches => { if (live) setBranchList({ branches, checking: false }); }, () => { if (live) setBranchList(list => ({ ...list, checking: false, failed: true })); });
    return () => { live = false; };
  }, [projectPicker, project?.root, project?.git.branch, project?.git.available]);
  useEffect(() => {
    if (scrollToRestore.current === null) return;
    const scroll = scrollToRestore.current; scrollToRestore.current = null;
    requestAnimationFrame(() => {
      const area = document.querySelector('.document-scroll'); if (!area) return;
      const target = scroll.anchor && document.getElementById(scroll.anchor.id);
      if (target && scroll.anchor) {
        target.scrollIntoView({ block: 'start', behavior: 'instant' });
        area.scrollTop += target.getBoundingClientRect().top - area.getBoundingClientRect().top - scroll.anchor.offset;
      } else area.scrollTop = scroll.top;
    });
  }, [project?.root]);
  useLayoutEffect(() => {
    const anchor = languageAnchor.current, area = documentArea.current;
    languageAnchor.current = null;
    if (!anchor || !area) return;
    if ('ratio' in anchor) { area.scrollTop = anchor.ratio * (area.scrollHeight - area.clientHeight); return; }
    const place = () => {
      const target = document.getElementById(anchor.id); if (!target) return 0;
      const rect = target.getBoundingClientRect(), delta = rect.top + anchor.progress * rect.height - (area.getBoundingClientRect().top + anchor.offset);
      if (Math.abs(delta) > 1) area.scrollTop += delta;
      return delta;
    };
    // Lay out only the counterpart; paragraphs above keep their estimated size.
    document.getElementById(anchor.id)?.scrollIntoView({ block: 'start', behavior: 'instant' });
    place();
    // Paragraphs and figures that come into view settle over the next frames; follow them until the reader scrolls.
    let frames = 0, frame = 0;
    const stop = () => { cancelAnimationFrame(frame); frames = Infinity; };
    const settle = () => { if (frames++ < 30) { place(); frame = requestAnimationFrame(settle); } };
    frame = requestAnimationFrame(settle);
    const events = ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const;
    events.forEach(name => area.addEventListener(name, stop, { passive: true }));
    return () => { stop(); events.forEach(name => area.removeEventListener(name, stop)); };
  }, [language]);
  useEffect(() => {
    const close = (event: PointerEvent) => {
      if (!(event.target as Element).closest('.project-switcher')) setProjectPicker(false);
      if (!(event.target as Element).closest('.revision-switcher')) setRevisionMenu(null);
      if (!(event.target as Element).closest('.marker-switcher')) setMarkerMenu(false);
      if (!(event.target as Element).closest('.phone-menu,.phone-menu-button')) setPhoneMenu(false);
      if (!(event.target as Element).closest('.selection-comment-action')) setCommentAction(null);
      if (!(event.target as Element).closest('.reading-context-menu')) setReadingMenu(null);
    };
    window.addEventListener('pointerdown', close); return () => window.removeEventListener('pointerdown', close);
  }, []);
  useEffect(() => {
    if (!project) return;
    const paragraphs = [...project.documents.ja.paragraphs, ...project.documents.en.paragraphs];
    setFlips(previous => Object.fromEntries(Object.entries(previous).filter(([id, entry]) => paragraphs.some(p => p.id === id && p.hash === entry.hash) && paragraphs.some(p => p.id === entry.targetId && p.hash === entry.targetHash))));
    // Keep selection's paragraph hash in step after Sync/comment refreshes so read/flag toggles never silently stall.
    setSelection(previous => {
      if (!previous) return null;
      const latest = project.documents[previous.source.language]?.paragraphs.find(p => p.id === previous.source.id);
      if (!latest) return null;
      if (latest.hash === previous.source.hash) return previous;
      return selectParagraph(project, { language: previous.source.language, paragraphId: latest.id, quote: previous.quote, sentenceIndices: previous.selectedIndices });
    });
  }, [project]);

  const choose = useCallback(async (request: SelectionRequest, focus?: boolean) => {
    if (!api || busy) return;
    const id = ++sequence.current;
    try {
      const result = request.paragraphId && project ? selectParagraph(project, request) : await api.select(request);
      if (id !== sequence.current) return;
      setSelection(result); setSideTab('review'); setError('');
      if (request.interaction === 'flip' && request.paragraphId && !(mode === 'pdf' && pdf) && result.target && result.sentences.length) {
        const target = result.target;
        setFlips(previous => {
          let matches = previous[result.source.id]?.hash === result.source.hash ? previous[result.source.id].matches : [];
          for (const match of result.sentences) {
            const exists = matches.some(current => current.sourceIndices.join(',') === match.sourceIndices.join(','));
            matches = matches.filter(current => !current.sourceIndices.some(i => match.sourceIndices.includes(i)));
            if (!exists) matches = [...matches, match];
          }
          return { [result.source.id]: { hash: result.source.hash, targetHash: target.hash, targetId: target.id, matches } };
        });
      }
      if (request.interaction === 'flip') window.getSelection()?.removeAllRanges();
      if (focus !== false) requestAnimationFrame(() => {
        if (id !== sequence.current || document.querySelector('[role="dialog"]')) return;
        if (focus ?? focusAfterSelection) focusComment();
        else focusDocument();
      });
      return result;
    } catch (err) { if (id === sequence.current) setError((err as Error).message); }
  }, [busy, project, focusAfterSelection, mode, pdf, focusComment, focusDocument]);

  const offerComment = useCallback((request: SelectionRequest, point: { x: number; y: number }) => {
    void choose({ ...request, interaction: undefined });
    if (focusAfterSelection) return;
    setCommentAction({ request: { ...request, interaction: undefined }, x: Math.min(window.innerWidth - 120, Math.max(10, point.x)), y: Math.min(window.innerHeight - 50, point.y + 7) });
  }, [focusAfterSelection, choose]);
  const beginComment = useCallback(async (request: SelectionRequest) => {
    setCommentAction(null);
    await choose({ ...request, interaction: undefined }, true);
  }, [choose]);
  function onReaderSelect(event: React.MouseEvent<HTMLElement>, right = false) {
    // A double tap or a long press already acted on this touch; the mouse events Safari sends after it select nothing.
    if (touch && performance.now() - tapHandled.current < 700) return true;
    if (!right && event.button !== 0) return false;
    const modifier = shifted.current || event.shiftKey;
    shifted.current = false;
    if ((event.target as Element).closest('button,.embedded-figure,.tex-ref')) return false;
    const picked = window.getSelection();
    const hasSelection = !!picked?.rangeCount && !picked.isCollapsed;
    const inPaper = hasSelection && event.currentTarget.contains(picked!.anchorNode) && event.currentTarget.contains(picked!.focusNode);
    // Discard stale selections outside the manuscript (or accidental selections while long-press flip is on)
    // so tapping a sentence never stalls waiting on an unrecoverable selection.
    if (hasSelection && (!inPaper || (touch && longPressFlip && mode !== 'tex'))) picked!.removeAllRanges();
    const dragging = inPaper && !(touch && longPressFlip && mode !== 'tex') && (!right || selectionContainsPoint(picked, event.clientX, event.clientY));
    const request = dragging ? rangeRequest(picked!) : sentenceRequest(event.target as Element);
    if (!request) return false;
    if (dragging && !modifier && !right) {
      const rect = picked!.getRangeAt(0).getBoundingClientRect(); offerComment(request, { x: rect.left, y: rect.bottom });
    } else void choose({ ...request, interaction: mouseFlips(interaction.mouse, right, modifier) ? 'flip' : undefined });
    if (touch) settleTap();
    return true;
  }

  /** The sentences that text selected within one paragraph touches, quoting the text. */
  function rangeRequest(picked: Selection): SelectionRequest | undefined {
    const range = picked.getRangeAt(0);
    const element = (node: Node) => (node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement)?.closest<HTMLElement>('[data-paragraph]');
    const paragraph = element(range.startContainer);
    if (!paragraph?.dataset.paragraph || paragraph !== element(range.endContainer)) return;
    const spans = [...paragraph.querySelectorAll<HTMLElement>('[data-sentence]')].filter(span => range.intersectsNode(span));
    const indices = [...new Set(spans.flatMap(span => (span.dataset.sourceIndices ?? '').split(',').map(Number)))];
    if (!indices.length) return;
    return { language, paragraphId: paragraph.dataset.paragraph, quote: picked.toString(), sentenceIndices: indices };
  }
  // Without the long-press flip, Safari selects text on a long press but sends no mouse events after adjusting it:
  // offer the comment once the selection settles.
  useEffect(() => {
    if (!touch || longPressFlip) return;
    let timer = 0;
    const settle = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        const picked = window.getSelection();
        if (!picked?.rangeCount || picked.isCollapsed || !documentArea.current?.contains(picked.anchorNode)) return;
        const request = rangeRequest(picked);
        const rect = picked.getRangeAt(0).getBoundingClientRect();
        if (request) offerComment(request, { x: rect.left, y: rect.bottom });
      }, 500);
    };
    document.addEventListener('selectionchange', settle);
    return () => { clearTimeout(timer); document.removeEventListener('selectionchange', settle); };
  }, [longPressFlip, language, offerComment]);
  // Keep Safari on touch screens from jumping its selection onto controls (such as the bottom toolbar),
  // which can otherwise trap taps and leave the reader unable to dismiss the selection.
  useEffect(() => {
    if (!touch) return;
    const guardStart = (event: Event) => {
      if (!editingText() && blockedTouchSelection(event.target as Node | null, longPressFlip, mode)) event.preventDefault();
    };
    const guardChange = () => {
      if (editingText()) return;
      const picked = window.getSelection();
      if (!picked?.rangeCount || picked.isCollapsed) return;
      if (blockedTouchSelection(picked.anchorNode, longPressFlip, mode) || blockedTouchSelection(picked.focusNode, longPressFlip, mode)) {
        picked.removeAllRanges();
      }
    };
    document.addEventListener('selectstart', guardStart);
    document.addEventListener('selectionchange', guardChange);
    return () => {
      document.removeEventListener('selectstart', guardStart);
      document.removeEventListener('selectionchange', guardChange);
    };
  }, [longPressFlip, mode]);
  /** Selecting on a tap can keep a slow device busy past the second touch of a double tap, whose handler then runs late.
   *  The double tap is timed from when that work is done (after rendering, then after painting), not from the lift. */
  function settleTap() {
    const entry = lastTap.current;
    if (!entry) return;
    const mark = () => { if (lastTap.current === entry) entry.time = Math.max(entry.time, performance.now()); };
    queueMicrotask(mark);
    requestAnimationFrame(() => setTimeout(mark));
  }
  /** The sentence under a finger, as a click on it would select it. */
  function sentenceRequest(target: Element): SelectionRequest | undefined {
    if (target.closest('button,.embedded-figure,.tex-ref')) return;
    const sentence = target.closest<HTMLElement>('[data-sentence]'), paragraph = sentence?.closest<HTMLElement>('[data-paragraph]');
    const indices = [...new Set((sentence?.dataset.sourceIndices ?? '').split(',').map(Number))];
    if (!paragraph?.dataset.paragraph || !indices.length) return;
    return { language, paragraphId: paragraph.dataset.paragraph, quote: '', sentenceIndices: indices };
  }
  // Touch gestures on the manuscript: a long press flips the sentence, a double tap on the selected sentence reads it
  // (as the toolbar's buttons do). Pointer events are used because Safari may keep the second tap's click to itself.
  // While a pen is in use, touches are the resting palm: they must not take over the pen's press or break its double tap.
  function onTouchDown(event: React.PointerEvent<HTMLElement>) {
    if (event.pointerType === 'mouse') return;
    const pen = event.pointerType === 'pen', now = performance.now(), held = press.current;
    // A press whose long press fired may never see its pointerup: flipping can take the touched text off the page,
    // and Safari may then send the lift there. Such a press is no longer held down.
    const holding = !!held && held.id !== event.pointerId && !held.fired && now - held.down < 5000;
    if (pen) penUsed.current = now;
    else if ((holding && held.pen) || now - penUsed.current < 1500) return;
    // A second finger (a pinch) is told apart by a press still held, not by isPrimary: while the page is pinch-zoomed,
    // Safari keeps the first tap's pointer until its click commits and may send the second tap of a double tap as not primary.
    else if (holding) { clearTimeout(held.timer); press.current = undefined; lastTap.current = undefined; return; }
    if ((event.target as Element).closest('.tex-ref')) return;
    tapHandled.current = -Infinity;
    if (press.current) clearTimeout(press.current.timer);
    if (document.activeElement instanceof HTMLElement && document.activeElement.closest('.touch-toolbar')) document.activeElement.blur();
    const picked = window.getSelection();
    if (!editingText() && picked?.rangeCount && !picked.isCollapsed) {
      const inPaper = event.currentTarget.contains(picked.anchorNode) && event.currentTarget.contains(picked.focusNode);
      if (!inPaper || (longPressFlip && mode !== 'tex')) picked.removeAllRanges();
    }
    const target = event.target as Element;
    const current = { id: event.pointerId, pen, x: event.clientX, y: event.clientY, down: now, timer: 0, fired: false };
    current.timer = window.setTimeout(() => {
      const request = longPressFlip && mode !== 'tex' ? sentenceRequest(target) : undefined;
      if (!request) return;
      current.fired = true; tapHandled.current = performance.now(); lastTap.current = undefined;
      if (current.pen) penUsed.current = tapHandled.current;
      window.getSelection()?.removeAllRanges();
      void choose({ ...request, interaction: 'flip' });
      requestAnimationFrame(() => window.getSelection()?.removeAllRanges());
    }, 450);
    press.current = current;
  }
  function onTouchMove(event: React.PointerEvent<HTMLElement>) {
    const current = press.current;
    if (current?.id !== event.pointerId) return;
    // The long press gives up on a small slide, but a tap keeps the slack its lift allows.
    const distance = Math.hypot(event.clientX - current.x, event.clientY - current.y);
    if (distance > 10) clearTimeout(current.timer);
    if (distance > 18) press.current = undefined;
  }
  function onTouchUp(event: React.PointerEvent<HTMLElement>) {
    const current = press.current;
    if (current?.id !== event.pointerId) return;
    clearTimeout(current.timer); press.current = undefined;
    if (current.pen) penUsed.current = performance.now();
    if (current.fired) { tapHandled.current = performance.now(); window.getSelection()?.removeAllRanges(); return; }
    if (event.type !== 'pointerup' || Math.hypot(event.clientX - current.x, event.clientY - current.y) > 18) return;
    const request = sentenceRequest(event.target as Element);
    const key = request && `${request.paragraphId}|${request.sentenceIndices!.join(',')}`, now = performance.now(), last = lastTap.current;
    lastTap.current = key ? { key, time: now } : undefined;
    // Timed from the first lift to the second touch, since a pen's second tap tends to stay down longer than a finger's.
    if (key && readingMode && mode !== 'tex' && last?.key === key && current.down - last.time < 450) {
      const selected = selection && `${selection.source.id}|${(selection.selectedIndices ?? selection.sentences.flatMap(match => match.sourceIndices)).join(',')}`;
      const target = selected === key && selection ? selection : project && request ? selectParagraph(project, request) : null;
      if (!target) return;
      if (target !== selection) setSelection(target);
      lastTap.current = undefined; tapHandled.current = now;
      toggleSelectedRead(target);
    }
  }

  function selectedPositions(base: SelectionResult | null = selection) {
    const selected = base?.selectedIndices ?? base?.sentences.flatMap(match => match.sourceIndices) ?? [];
    return navigation.flatMap((item, index) => item.paragraph.id === base?.source.id && selected.includes(item.index) ? [index] : []);
  }
  async function showSentence(item: typeof navigation[number], indices: number[], flip: boolean, direction: number, quote = item.quote) {
    const result = await choose({ language, paragraphId: item.paragraph.id, sentenceIndices: indices, quote, interaction: flip ? 'flip' : undefined }, false);
    if (!result) return false;
    if (mode === 'pdf' && pdf) setPdfCommand({ id: ++pdfCommandSequence.current, data: pdf, selection: result, quote, flip, direction });
    else {
      cancelAnimationFrame(sentenceReveal.current);
      sentenceReveal.current = requestAnimationFrame(() => {
        const paragraph = document.getElementById(item.paragraph.id);
        const sentence = paragraph?.querySelector(`[data-sentence="${item.index}"]`) ?? paragraph?.querySelector('.sentence-selected');
        const area = documentArea.current;
        if (!sentence || !area) return;
        const { top, bottom } = (sentence.querySelector('.figure-prose') ?? sentence).getBoundingClientRect();
        revealSentence(area, top, bottom);
      });
    }
    return true;
  }
  async function navigateSentence(direction: number, flip = false, base: SelectionResult | null = selection) {
    window.getSelection()?.removeAllRanges();
    if (!navigation.length) return;
    const selected = base?.selectedIndices ?? base?.sentences.flatMap(match => match.sourceIndices) ?? [];
    const positions = selectedPositions(base);
    let position = direction > 0 ? positions.at(-1) : positions[0];
    if (position === undefined) {
      const visible = navigation.findIndex(item => { const node = document.getElementById(item.paragraph.id); return node && node.getBoundingClientRect().bottom >= (documentArea.current?.getBoundingClientRect().top ?? 0); });
      position = Math.max(0, visible);
    } else if (direction) position = Math.max(0, Math.min(navigation.length - 1, position + direction));
    const item = navigation[position];
    const indices = flip && base?.source.id === item.paragraph.id && selected.length ? selected : [item.index];
    await showSentence(item, indices, flip, direction);
  }
  /** Clearing the last flag is rewarded like finishing a chapter. */
  function celebrateFlagsCleared() {
    setNotice('フラグをすべて消化しました');
    setFlagsCleared(true);
  }
  /** Shift+↑／↓ grows or shrinks the selection from its anchor, within one paragraph because a comment belongs to one paragraph. */
  async function extendSelection(direction: number) {
    window.getSelection()?.removeAllRanges();
    const positions = selectedPositions();
    if (!selection || !positions.length) return navigateSentence(direction);
    const first = positions[0], last = positions.at(-1)!;
    const anchor = selectionAnchor.current?.id === selection.source.id && positions.includes(selectionAnchor.current.position) ? selectionAnchor.current.position : direction > 0 ? first : last;
    const focus = (anchor === first ? last : first) + direction;
    const item = navigation[focus];
    if (!item || item.paragraph.id !== selection.source.id) return;
    const range = navigation.slice(Math.min(anchor, focus), Math.max(anchor, focus) + 1);
    if (await showSentence(item, range.map(entry => entry.index), false, direction, range.map(entry => entry.quote).join(' '))) selectionAnchor.current = { id: item.paragraph.id, position: anchor };
  }
  function sweeping() {
    const target = sweepTarget.current;
    return !!target && selection?.source.id === target.id && !!selection.selectedIndices?.includes(target.index);
  }
  /** Visits flagged sentences in manuscript order and wraps around; `headingId` starts at that section's first flag. */
  async function goToFlag(headingId?: string, cleared = false) {
    window.getSelection()?.removeAllRanges();
    let candidates = flagPositions;
    if (headingId && doc) {
      const index = indexReading(doc);
      const inSection = candidates.filter(position => index.byParagraph.get(navigation[position].paragraph.id)?.headings.includes(headingId));
      if (inSection.length) candidates = [inSection[0]];
    }
    if (!candidates.length) {
      sweepTarget.current = undefined;
      if (cleared) celebrateFlagsCleared();
      else setNotice('フラグの付いた文はありません');
      return;
    }
    const here = headingId ? -1 : selectedPositions().at(-1) ?? -1;
    const item = navigation[candidates.find(position => position > here) ?? candidates[0]];
    if (await showSentence(item, [item.index], false, 1)) sweepTarget.current = { id: item.paragraph.id, index: item.index };
  }
  useEffect(() => {
    const advance = afterSave.current;
    afterSave.current = undefined;
    if (advance === 'flag') void goToFlag(undefined, true);
    else if (advance) void navigateSentence(1);
  }, [project]);
  function cancelParagraphPulse(id: string) {
    for (const animation of document.getElementById(id)?.getAnimations() ?? []) {
      if (animation.id === 'paragraph-reading-complete') animation.cancel();
    }
  }

  function markSentenceRead(selected: SelectionResult | null) {
    const result = reading.markRead(selected);
    if (result?.completedParagraph && !(mode === 'pdf' && pdf) && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      document.getElementById(result.completedParagraph)?.animate([
        { backgroundColor: 'transparent' },
        { backgroundColor: 'color-mix(in srgb, var(--theme-accent-soft) 62%, transparent)', offset: .22 },
        { backgroundColor: 'transparent' },
      ], { id: 'paragraph-reading-complete', duration: 560, easing: 'ease-out' });
    }
    return result;
  }

  function toggleSelectedFlag() {
    window.getSelection()?.removeAllRanges();
    if (!selection) return;
    const flagged = reviewMarks.toggleFlag(selection);
    if (flagged) markSentenceRead(selection);
    const selected = selectedPositions();
    if (flagged === false && flagPositions.length && flagPositions.every(position => selected.includes(position))) celebrateFlagsCleared();
    else if (flagged !== undefined && mode === 'pdf' && pdf) setNotice(flagged ? 'あとで確認に追加しました。フラグは本文で表示されます。' : 'フラグを外しました');
  }
  /** Read and move on, as Space does; a read sentence goes back to unread, as Shift+Space does. */
  function toggleSelectedRead(target: SelectionResult | null = selection) {
    window.getSelection()?.removeAllRanges();
    if (!target) return;
    if (reading.isRead(target)) { const paragraphId = reading.markUnread(target); if (paragraphId) cancelParagraphPulse(paragraphId); }
    else if (markSentenceRead(target)) void navigateSentence(1, false, target);
  }

  function onDocumentKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (modal || showUpdates || event.nativeEvent.isComposing || (event.target as Element).closest('input,textarea,select,button,[contenteditable=true]')) return;
    const key = shortcut(event.nativeEvent);
    if (interaction.keyboard && key && key === interaction.flag && selection && !busy) {
      event.preventDefault();
      if (!event.repeat) toggleSelectedFlag();
      return;
    }
    if (interaction.keyboard && key && key === interaction.markers) {
      event.preventDefault();
      if (!event.repeat) toggleMarkers();
      return;
    }
    if (interaction.keyboard && key && key === interaction.nextFlag && !busy) {
      event.preventDefault();
      if (!event.repeat) void goToFlag();
      return;
    }
    if ((key === 'Space' || key === 'Shift+Space') && readingMode && mode !== 'tex' && selection && !busy) {
      if (event.repeat) { event.preventDefault(); return; }
      if (key === 'Shift+Space') {
        const paragraphId = reading.markUnread(selection);
        if (paragraphId) { event.preventDefault(); cancelParagraphPulse(paragraphId); return; }
      } else if (markSentenceRead(selection)) {
        event.preventDefault();
        void navigateSentence(1);
        return;
      }
    }
    if (!interaction.keyboard) return;
    if (key === interaction.previous || key === interaction.next) { event.preventDefault(); void navigateSentence(key === interaction.previous ? -1 : 1); }
    else if (key === interaction.flip && selection) { event.preventDefault(); if (!event.repeat) void navigateSentence(0, true); }
    else if (key === 'Shift+ArrowUp' || key === 'Shift+ArrowDown') {
      event.preventDefault();
      void extendSelection(key === 'Shift+ArrowUp' ? -1 : 1);
    } else if (key === 'Ctrl+ArrowUp' || key === 'Ctrl+ArrowDown') {
      event.preventDefault();
      cancelAnimationFrame(sentenceReveal.current);
      setPdfCommand(undefined);
      event.currentTarget.scrollBy({ top: key === 'Ctrl+ArrowUp' ? -72 : 72, behavior: 'instant' });
    } else if (key === 'ArrowRight' && selection) {
      event.preventDefault();
      if (!event.repeat) focusComment();
    } else {
      const slot = quickCommentSlot(key);
      const body = slot === undefined ? '' : normalizeQuickComment(quickComments[slot] ?? '');
      if (!body || !selection) return;
      event.preventDefault();
      if (!event.repeat && !busy) void saveQuickComment(slot!, body);
    }
  }

  /** Saves a preset as an ordinary `%>` comment and moves on, so reading keeps its rhythm. */
  async function saveQuickComment(slot: number, body: string) {
    if (!api || !selection) return;
    const selected = selection;
    const advance = sweeping() ? 'flag' : 'next';
    await perform('コメントを保存', () => api.comment({ paragraphId: selected.source.id, expectedHash: selected.source.hash, quote: selected.quote, body }), p => {
      markSentenceRead(selected);
      reviewMarks.clearFlags(selected);
      afterSave.current = advance;
      setProject(p);
      setNotice(`定型コメント ${slot + 1}「${body}」を保存しました`);
    });
  }

  async function saveComment(body: string) {
    if (!api || !selection || !body.trim() || busy) return false;
    const selected = selection;
    const selectedDraftKey = draftKey;
    const selectionSequence = sequence.current;
    const inSweep = sweeping();
    const saved = await perform('コメントを保存', () => api.comment({ paragraphId: selected.source.id, expectedHash: selected.source.hash, quote: selected.quote, body }), p => {
      markSentenceRead(selected);
      reviewMarks.clearFlags(selected);
      const draftUnchanged = drafts.current[selectedDraftKey] === body;
      if (draftUnchanged) drafts.current = { ...drafts.current, [selectedDraftKey]: '' };
      if (currentView.current) currentView.current.drafts = drafts.current;
      scheduleViewSave();
      setProject(p);
      setNotice(`${names[selected.source.language]}の TeX にコメントを保存しました`);
      if (reviewTemporary.current) { reviewTemporary.current = false; setReviewOpen(false); }
      if (draftUnchanged && sequence.current === selectionSequence && !document.querySelector('[role="dialog"]')) {
        focusDocument();
        afterSave.current = inSweep ? 'flag' : 'next';
      }
    });
    return !!saved;
  }

  function detachComment() {
    if (commentHost || !api) return;
    const host = openCommentHost();
    if (!host) { setError('添削コメントの別ウィンドウを開けませんでした。'); return; }
    setCommentHost(host);
    requestAnimationFrame(focusComment);
  }

  const composer = project && selection ? <CommentComposer
    key={`${project.root}:${draftKey}`} draft={drafts.current[draftKey] ?? ''} draftKey={draftKey}
    language={selection.source.language} busy={!!busy || !!modal || showUpdates} inputRef={selectionInput}
    onDraft={recordDraft} onSave={saveComment} presets={quickComments}
    onReturnToDocument={interaction.keyboard && !modal && !showUpdates ? focusDocument : undefined}
    headingAction={!commentHost && api && !web ? <button className="icon-button" title="別ウィンドウで開く" aria-label="添削コメントを別ウィンドウで開く" onClick={detachComment}><ArrowUpRight size={15} /></button> : undefined}
  /> : null;

  async function commitPicked() {
    if (!api || !project) return;
    const push = pushAfterCommit && !!project.git.remote;
    const committed = await perform('コミット中', () => api.commit(message, pickedFiles), r => {
      setProject(r.project); setAssetVersion(value => value + 1); setLog(r.output); setPickedFiles([]); setDiff(''); if (!push) setNotice('コミットしました');
    });
    // A failed push leaves the commit in place; the error banner says so and Push can be retried.
    if (committed && push) await pullThenPush(committed.project, 'コミットして Push しました');
  }

  /**
   * Brings in the remote before pushing, as Sync does, so a push is not refused for being behind.
   * Pull needs a clean tree; with other changes left uncommitted the push is tried as it is.
   */
  async function pullThenPush(current: Project, done: string) {
    if (current.git.upstream && !current.git.files.length) {
      const pulled = await pullStep(syncRebase ? 'rebase' : undefined);
      if (!pulled) return;
      if (pulled.diverged || pulled.conflict) { syncing.current = true; return; }
      current = pulled.project;
    }
    await finishSync(current, true, done);
  }

  /** Files committed without asking: manuscripts with review comments and the saved pairs. */
  function reviewedFiles(current: Project) {
    const reviewFiles = new Set(current.comments.map(c => c.file));
    return current.git.files.filter(f => reviewFiles.has(f.path) || ['.transplate/alignment.json', '.transpalate/alignment.json'].includes(f.path)).map(f => f.path);
  }
  function showGit(current = project) {
    if (!current) return;
    setPickedFiles(reviewedFiles(current));
    setDiff(''); setModal('git');
  }

  /** Commit reviewed files, bring in the remote, then push. Other changes are left to the Commit & Push dialog. */
  syncRef.current = () => sync();
  async function sync() {
    if (!api || busy) return;
    syncing.current = false;
    let current = await perform('状態を確認', () => api.refresh(), p => setProject(p));
    if (!current) return;
    // The browser version merges remote changes under uncommitted ones, so it brings them in first.
    /** Whether anything came in from the remote, such as comments written on another device. */
    let received = false;
    const took = (output: string) => { if (!/Already up to date/i.test(output)) received = true; };
    if (web && current.git.upstream) {
      const pulled = await pullStep();
      if (!pulled) return;
      if (pulled.conflict) { syncing.current = true; return; }
      took(pulled.output);
      current = pulled.project;
    }
    const files = reviewedFiles(current);
    if (current.git.files.length > files.length) {
      setError('添削以外の変更があります。コミットするファイルを選んでください。');
      showGit(current); return;
    }
    if (files.length) {
      const committed = await perform('コミット中', () => api.commit(message, files), r => { setProject(r.project); setLog(r.output); });
      if (!committed) return;
      current = committed.project;
    }
    if (current.git.upstream) {
      // With automatic rebase a fast-forward still happens as usual; only a diverged history is rebased.
      const pulled = await pullStep(syncRebase ? 'rebase' : undefined);
      if (!pulled) return;
      if (pulled.diverged || pulled.conflict) { syncing.current = true; return; }
      took(pulled.output);
      current = pulled.project;
    }
    await finishSync(current, !!files.length || received);
  }
  async function finishSync(current: Project, committed: boolean, done = '同期しました') {
    syncing.current = false;
    if (!current.git.remote) { setNotice(committed ? 'コミットしました' : '同期済みです'); return; }
    // The browser version's commits are already on GitHub, so nothing is left to push.
    if (current.git.upstream && !current.git.ahead) { setNotice(committed ? '同期しました' : '同期済みです'); return; }
    await perform('Push 中', () => api!.push(), r => { setProject(r.project); setAssetVersion(value => value + 1); setLog(r.output); setNotice(done); });
  }

  /** The counterpart of the first paragraph on screen, placed as the current one is. */
  /** The point of the manuscript at the top of the view, carried to the corresponding point of the other language. */
  function readingAnchor(next: Language): LanguageAnchor | null {
    const area = documentArea.current;
    if (!area || !project || (mode === 'pdf' && pdf)) return null;
    const box = area.getBoundingClientRect();
    // Read group boxes only; inspecting offscreen text would force its layout.
    const group = [...area.querySelectorAll('.paragraph-group')].find(group => group.getBoundingClientRect().bottom > box.top && group.querySelector('[data-paragraph]'));
    const node = group?.querySelector<HTMLElement>('[data-paragraph]');
    const rect = node?.getBoundingClientRect();
    const position = node && rect && correspondingPosition(project, language, node.dataset.paragraph!, rect.height ? (box.top - rect.top) / rect.height : 0);
    if (position && rect) return { id: position.id, progress: position.progress, offset: Math.max(0, rect.top - box.top) };
    const range = area.scrollHeight - area.clientHeight;
    return { ratio: range > 0 ? area.scrollTop / range : 0 };
  }


  function focusParagraph(p: Paragraph) {
    setLanguage(p.language); setMode('reader');
    requestAnimationFrame(() => document.querySelector(`[data-paragraph="${CSS.escape(p.id)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }

  function jumpToComment(comment: ReviewComment) {
    if (!project || busy) return;
    const paragraph = findCommentParagraph(project.documents[comment.language], comment);
    if (!paragraph) { setError('コメントの対象段落が見つかりません。'); return; }
    const result = selectParagraph(project, { language: comment.language, paragraphId: paragraph.id, quote: comment.quote });
    const id = ++sequence.current;
    setLanguage(comment.language);
    setMode('reader');
    setSelection(result.selectedIndices?.length ? result : { ...result, quote: paragraph.text });
    setFlips({});
    setFlipReset(value => value + 1);
    setCommentAction(null);
    setError('');
    window.getSelection()?.removeAllRanges();
    cancelAnimationFrame(sentenceReveal.current);
    sentenceReveal.current = requestAnimationFrame(() => {
      if (id !== sequence.current) return;
      const node = document.getElementById(paragraph.id);
      const sentence = node?.querySelector('.sentence-selected');
      (sentence ?? node)?.scrollIntoView({ block: 'center', behavior: 'instant' });
      focusDocument();
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const target = sentence?.querySelector('.figure-prose, .sentence-original:not(:has(.embedded-figure))') ?? node;
      if (target) target.animate([
        { backgroundColor: 'color-mix(in srgb, var(--theme-accent) 36%, var(--theme-paper))' },
        { backgroundColor: getComputedStyle(target).backgroundColor },
      ], { duration: 650, easing: 'ease-out' });
    });
  }

  const paragraphs = doc?.paragraphs ?? [];
  const revisionDiff = useMemo(() => compare && doc && compare.root === project?.root && mode !== 'tex' && !(mode === 'pdf' && pdf)
    ? diffRevision(compare.baseline.documents[language], doc.paragraphs) : undefined, [compare, doc, project?.root, mode, pdf, language]);
  async function openRevisions() {
    if (revisionMenu) { setRevisionMenu(null); return; }
    if (!api || busy) return;
    await perform('比較できる版を取得', () => api.revisions(), setRevisionMenu);
  }
  async function compareWith(revision: GitRevision) {
    setRevisionMenu(null);
    if (!api || !project) return;
    const root = project.root;
    await perform('比較する版を読み込み', () => api.baseline(revision.sha), baseline => {
      setCompare({ root, revision, baseline });
      if (mode === 'tex' || (mode === 'pdf' && pdf)) setMode('reader');
    });
  }
  function toggleMarkers() {
    const hidden = !markers.hidden;
    setMarkers({ ...markers, hidden });
    setNotice(hidden ? 'マーカーを隠しました' : 'マーカーを表示しました');
  }
  const shows = (kind: MarkerKind) => showsMarker(markers, kind);
  const shownReviewMasks = useMemo(() => filterReviewMasks(reviewMasks, shows('flags'), shows('pulled')), [reviewMasks, markers]);
  const comparing = !!compare && compare.root === project?.root;
  /** Doubles as the legend: each kind with the colour it marks sentences in. */
  const markerRows: { kind: MarkerKind; label: string; available: boolean }[] = [
    { kind: 'unread', label: '未読', available: readingMode },
    { kind: 'comments', label: 'コメント', available: true },
    { kind: 'flags', label: 'フラグ', available: true },
    { kind: 'pulled', label: 'Pull で変わった文', available: true },
    { kind: 'revision', label: '版との差分', available: comparing },
  ];
  const revisionChoice = (revision: GitRevision) => <button key={`${revision.kind}:${revision.name}`} role="menuitemradio" aria-checked={compare?.revision.sha === revision.sha && compare.revision.name === revision.name} disabled={!!busy} onClick={() => void compareWith(revision)}>
    <span className="revision-choice"><strong>{revision.name}</strong><small>{[revision.subject, revision.date && new Date(revision.date).toLocaleDateString()].filter(Boolean).join(' · ')}</small></span>{compare?.revision.sha === revision.sha && compare.revision.name === revision.name && <Check size={14} />}</button>;
  const sections = doc?.headings ?? noHeadings;
  const readingSummary = reading.summary;
  const sectionMenuCount = readingMenu && readingMenu.root === project?.root && readingMenu.language === language
    ? readingSummary?.sections.get(readingMenu.headingId) : undefined;
  const readingComplete = !!readingSummary?.total && readingSummary.read === readingSummary.total;
  const chaptered = sections.some(heading => heading.kind === 'chapter');
  const selectedComments = useMemo(() => doc && project && selection?.source.language === language ? selectionComments(doc, project.comments, selection) : [], [doc, project, selection, language]);
  const selectedCommentIds = useMemo(() => new Set(selectedComments.map(comment => comment.id)), [selectedComments]);
  const updateComment = useCallback(async (id: string, body: string) => !!await perform('コメントを更新', () => api!.updateComment(id, body), p => { setProject(p); setNotice('コメントを更新しました'); }), [perform]);
  const removeComment = useCallback((id: string) => { void perform('コメントを削除', () => api!.removeComment(id), setProject); }, [perform]);
  const pullStep = (mode?: PullMode) => {
    setPullChoice(null);
    return perform(mode === 'merge' ? 'マージ中' : mode === 'rebase' ? 'リベース中' : 'Pull 中', () => api!.pull(mode), r => {
      setLog(r.output);
      setConflict(null);
      if (r.diverged) { setProject(r.project); setPullChoice(r.diverged); return; }
      if (r.conflict) { setProject(r.project); setConflict(r.conflict); return; }
      ++sequence.current;
      reviewMarks.recordPull(r.project.root, r.changedSentences);
      setProject(r.project);
      setAssetVersion(value => value + 1);
      setSelection(null);
      setNotice(mode === 'merge' ? 'マージで取り込みました' : mode === 'rebase' ? 'リベースで取り込みました' : 'Pull が完了しました');
    });
  };
  const pull = async (mode?: PullMode) => {
    const resumed = syncing.current;
    const result = await pullStep(mode);
    // A Sync that stopped for the merge/rebase choice goes on to push.
    if (resumed && result && !result.diverged && !result.conflict) await finishSync(result.project, false);
    else if (!result) syncing.current = false;
  };
  /** Takes the remote version with this side's comments put back, then lets an interrupted Sync go on. */
  async function reapply() {
    if (!api || busy) return;
    const resume = syncing.current;
    setConflict(null);
    const result = await perform('コメントを付け直し中', () => api.reapplyComments(), r => {
      ++sequence.current;
      setProject(r.project); setAssetVersion(value => value + 1); setLog(r.output); setSelection(null);
      setApproximate(r.approximate);
      setNotice('リモートの変更を取り込み、コメントを付け直しました');
    });
    if (result && resume) await sync();
  }
  const actionBar = <div className="touch-toolbar" role="toolbar" aria-label="選択した文の操作" {...toolbarTaps} onContextMenu={event => event.preventDefault()}>
            <button aria-label="前の文" disabled={!selection || !!busy} onClick={() => void navigateSentence(-1)}><ChevronUp size={18} /></button>
            <button aria-label="次の文" disabled={!selection || !!busy} onClick={() => void navigateSentence(1)}><ChevronDown size={18} /></button>
            <span className="touch-divider" />
            <button aria-label="反転" disabled={!selection || !!busy} onClick={() => void navigateSentence(0, true)}><Repeat2 size={17} /><span>反転</span></button>
            {readingMode && mode !== 'tex' && <button aria-label={selection && reading.isRead(selection) ? '未読に戻す' : '既読にして次へ'} disabled={!selection || !!busy} aria-pressed={!!selection && !!reading.isRead(selection)} onClick={() => toggleSelectedRead()}>
              {selection && reading.isRead(selection) ? <><CircleDashed size={17} /><span>未読に戻す</span></> : <><CircleCheck size={17} /><span>既読にして次へ</span></>}</button>}
            <button aria-label={selection && reviewMarks.isFlagged(selection) ? 'フラグを外す' : 'フラグ'} disabled={!selection || !!busy} aria-pressed={!!selection && reviewMarks.isFlagged(selection)} onClick={toggleSelectedFlag}><Flag size={16} /><span>{selection && reviewMarks.isFlagged(selection) ? 'フラグを外す' : 'フラグ'}</span></button>
            <button aria-label="コメント" disabled={!selection} onClick={focusComment}><MessageSquare size={16} /><span>コメント</span></button>
            <span className="touch-divider" />
            <button aria-label="次のフラグへ" title="次のフラグへ" disabled={!flagPositions.length || !!busy} onClick={() => void goToFlag()}><Flag size={14} /><ChevronDown size={14} /></button>
          </div>;
  const comments = useMemo(() => project?.comments.filter(c => commentFilter === 'all' || c.language === commentFilter) ?? [], [project?.comments, commentFilter]);

  return <PreviewProvider project={project} language={language} assetVersion={assetVersion} fonts={fonts}><div className={`app${shift ? ' is-shifting' : ''}${touch ? ' is-touch' : ''}${touch && longPressFlip ? ' long-press-flip' : ''}${phone ? ' is-phone' : ''}`} style={fontStyles}>
    <header ref={headerRef} className="app-header">
      <div className="brand"><span className="brand-symbol"><img src={appIcon} alt="" aria-hidden="true" /></span><span>transplate<span className="brand-period">.</span></span><span className="preview-tag">DESKTOP</span></div>
      <div className="project-switcher">
        <button className="header-project" aria-label="論文プロジェクトを切り替え" aria-expanded={projectPicker} disabled={!!busy} onClick={() => setProjectPicker(open => !open)}>{project ? <>
          <span className="path-dot" /><span className="repo-name" title={project.root}>{project.root.split(/[\\/]/).at(-1)}</span><span className="slash">/</span><GitBranch size={13} />
          <span className="branch-name" title={project.git.branch || 'Git 未接続'}>{project.git.branch || 'local'}</span>
          {project.git.available && <span className="git-distance" title={`未 Push ${project.git.ahead} · 未 Pull ${project.git.behind}`}>↑{project.git.ahead} ↓{project.git.behind}</span>}
        </> : <span>プロジェクトを選ぶ</span>}<ChevronDown size={13} /></button>
        {projectPicker && <div className="project-menu"><div className="project-menu-title">論文プロジェクト</div>{recentProjects.map(recent => <button key={recent.root} disabled={!!busy} onClick={() => void activateProject(recent.root)}><span className="project-choice"><strong>{recent.title}</strong><small>{recent.root}</small></span>{project?.root === recent.root && <Check size={14} />}</button>)}
          {project?.git.available && <>
            <div className="project-menu-title branch-menu-title"><GitBranch size={11} />ブランチ{branchList.checking ? <LoaderCircle className="spin" size={11} aria-label="リモートを確認中" /> : branchList.failed && <span>リモートを確認できませんでした</span>}</div>
            {branchList.branches.map(branch => <button key={`${branch.remote}:${branch.name}`} className="branch-choice" disabled={!!busy} aria-current={branch.current || undefined} onClick={() => void switchBranch(branch)}><span className="project-choice"><strong>{branch.name}</strong>{(branch.remote || branch.gone || branch.subject) && <small>{[branch.remote && 'リモートのみ', branch.gone && 'リモートで削除済み', branch.subject].filter(Boolean).join(' · ')}</small>}</span>{branch.current && <Check size={14} />}</button>)}
          </>}
          <button className="project-menu-open" disabled={!!busy} onClick={() => { if (web) { setProjectPicker(false); setModal('clone'); } else void openProject(); }}>{web ? <><Github size={14} />GitHub から開く</> : <><FolderOpen size={14} />別のプロジェクトを開く</>}</button></div>}
      </div>
      {project && <div className="header-reader-controls">
        <button className="icon-button outline-toggle" title="目次" aria-label="目次" aria-expanded={outlineOpen} onClick={() => setOutlineOpen(open => !open)}><ListTree size={16} /></button>
        <div className="view-toggle" role="group" aria-label="原稿の言語">
          {(['ja', 'en'] as const).map(l => (
            <button key={l} className={language === l ? 'active' : ''} aria-pressed={language === l} disabled={!!busy}
              onClick={() => { if (l !== language) languageAnchor.current = readingAnchor(l); ++sequence.current; setLanguage(l); setSelection(null); setFlips({}); setFlipReset(value => value + 1); }}>
              {l.toUpperCase()} {names[l]}
            </button>
          ))}
        </div>
        <div className="view-toggle" role="group" aria-label="原稿の表示形式">
          <button className={mode === 'pdf' ? 'active' : ''} aria-pressed={mode === 'pdf'} onClick={() => setMode('pdf')} title="TeX PDF"><FileText size={14} />PDF</button>
          <button className={mode === 'reader' ? 'active' : ''} aria-pressed={mode === 'reader'} onClick={() => setMode('reader')}><BookOpen size={14} />本文</button>
          <button className={mode === 'tex' ? 'active' : ''} aria-pressed={mode === 'tex'} onClick={() => setMode('tex')} title="TeX ソース"><Code2 size={15} /></button>
        </div>
        <div className="marker-switcher">
          <button className={`icon-button${markers.hidden ? ' active' : ''}`} title={`マーカーの表示${interaction.markers ? `（${shortcutLabel(interaction.markers)} で切替）` : ''}`} aria-label="マーカーの表示" aria-haspopup="menu" aria-expanded={markerMenu} onClick={() => setMarkerMenu(open => !open)}>{markers.hidden ? <EyeOff size={15} /> : <Highlighter size={15} />}</button>
          {markerMenu && <div className="header-menu marker-menu" role="group" aria-label="マーカーの表示">
            <label className="marker-all"><input type="checkbox" checked={!markers.hidden} onChange={toggleMarkers} /><span>マーカーを表示</span>{interaction.markers && <kbd>{shortcutLabel(interaction.markers)}</kbd>}</label>
            {markerRows.filter(row => row.available).map(row => <label key={row.kind} className={markers.hidden ? 'is-muted' : ''}><input type="checkbox" checked={markers[row.kind]} onChange={event => { const checked = event.currentTarget.checked; setMarkers(current => ({ ...current, hidden: false, [row.kind]: checked })); }} /><span className={`marker-swatch marker-${row.kind}`} aria-hidden="true" /><span>{row.label}</span></label>)}
          </div>}
        </div>
        {project.git.available && <div className="revision-switcher">
          <button className={`icon-button${compare?.root === project.root ? ' active' : ''}`} title="タグやコミットからの変更を本文に表示" aria-label="変更を比べる版" aria-haspopup="menu" aria-expanded={!!revisionMenu} disabled={!!busy && !revisionMenu} onClick={() => void openRevisions()}><GitCompare size={15} /></button>
          {revisionMenu && <div className="header-menu revision-menu" role="menu" aria-label="変更を比べる版">
            {compare?.root === project.root && <button className="revision-off" role="menuitem" onClick={() => { setCompare(undefined); setRevisionMenu(null); }}><X size={13} />差分を表示しない</button>}
            {!revisionMenu.length && <div className="project-menu-title">タグもコミットもありません</div>}
            {revisionMenu.some(revision => revision.kind === 'tag') && <div className="project-menu-title">タグ</div>}
            {revisionMenu.filter(revision => revision.kind === 'tag').map(revisionChoice)}
            {revisionMenu.some(revision => revision.kind === 'commit') && <div className="project-menu-title">コミット</div>}
            {revisionMenu.filter(revision => revision.kind === 'commit').map(revisionChoice)}
          </div>}
        </div>}
        <div className="header-zoom" role="group" aria-label="表示倍率">
          <button className="icon-button" title="縮小" onClick={() => setZoom(z => Math.max(.65, z - .1))}><ZoomOut size={14} /></button>
          <span>{Math.round(zoom * 100)}%</span>
          <button className="icon-button" title="拡大" onClick={() => setZoom(z => Math.min(1.8, z + .1))}><ZoomIn size={14} /></button>
        </div>
      </div>}
      <div className="header-actions">
        {touch && project && !phone && <button className="icon-button" title="原稿内を検索" aria-label="原稿内を検索" onClick={() => setFind(value => value + 1)}><Search size={16} /></button>}
        {tablet && project && <button className="icon-button" title={reviewOpen ? '対訳とコメントの欄を閉じる' : '対訳とコメントの欄を開く'} aria-label={reviewOpen ? '対訳とコメントの欄を閉じる' : '対訳とコメントの欄を開く'} aria-pressed={reviewOpen} onClick={() => {
          reviewTemporary.current = false; setReviewOpen(open => !open);
        }}>{reviewOpen ? <PanelRightClose size={17} /> : <PanelRightOpen size={17} />}</button>}
        {phone && <div className="phone-menu-anchor"><button className="icon-button phone-menu-button" aria-label="メニュー" aria-expanded={phoneMenu} onClick={() => setPhoneMenu(open => !open)}><MoreHorizontal size={18} /></button>
          {phoneMenu && <div className="phone-menu" role="menu">
            {project && <button role="menuitem" onClick={() => { setPhoneMenu(false); setFind(value => value + 1); }}><Search size={15} />原稿内を検索</button>}
            {project && <button role="menuitem" disabled={!project.git.available || !!busy} onClick={() => { setPhoneMenu(false); showGit(); }}><GitCommitHorizontal size={15} />コミットするファイルを選ぶ</button>}
            <button role="menuitem" disabled={!!busy || !api} onClick={() => { setPhoneMenu(false); setModal('clone'); }}><Github size={15} />GitHub から開く</button>
            <button role="menuitem" onClick={() => { setPhoneMenu(false); setShowUpdates(true); }}><Settings size={15} />設定と更新</button>
          </div>}</div>}
        {!web && <button className="quiet" disabled={!!busy || !api} onClick={() => void openProject()}><FolderOpen size={15} />開く</button>}
        <button className="icon-button" title={web ? 'GitHub から開く' : 'GitHub からクローン'} aria-label={web ? 'GitHub から開く' : 'GitHub からクローン'} disabled={!!busy || !api} onClick={() => setModal('clone')}><Github size={17} /></button>
        <div className="divider" />
        {gitSync ? <>
          <button className="icon-button" title="コミットするファイルを選ぶ" aria-label="コミットするファイルを選ぶ" disabled={!project?.git.available || !!busy} onClick={() => showGit()}><GitCommitHorizontal size={16} /></button>
          <button className="button-dark" disabled={!project?.git.available || !!busy} onClick={() => void sync()} title={project?.git.available ? `Sync${interaction.sync ? `（${shortcutLabel(interaction.sync)}）` : ''} · 未 Push ${project.git.ahead} · 未 Pull ${project.git.behind} · 変更 ${project.git.files.length}` : undefined}><RefreshCw size={15} />Sync{project && project.git.files.length > 0 && <span className="dark-count">{project.git.files.length}</span>}</button>
        </> : <>
          <button className="quiet" disabled={!project?.git.upstream || !!busy} onClick={() => void pull()}><ArrowDown size={15} />Pull</button>
          <button className="button-dark" disabled={!project?.git.available || !!busy} onClick={() => showGit()}><GitCommitHorizontal size={16} />Commit & Push{project && project.git.files.length > 0 && <span className="dark-count">{project.git.files.length}</span>}</button>
        </>}
      </div>
    </header>

    {error && <div className="error-banner" role="alert"><span>{error}</span><button aria-label="エラーを閉じる" onClick={() => setError('')}><X size={16} /></button></div>}
    {pullChoice && !busy && <div className="handoff-bar pull-choice" role="alert">
      <GitBranch size={14} aria-hidden="true" />
      <span className="handoff-summary"><strong>ローカルとリモートの履歴が分かれています</strong><small>未 Push {pullChoice.ahead} 件 · 未 Pull {pullChoice.behind} 件。競合した場合は取り込みを中止して元に戻します。</small></span>
      <button className="button-outline" onClick={() => pull('merge')}>マージで取り込む</button>
      <button className="button-outline" onClick={() => pull('rebase')}>リベースで取り込む</button>
      <button className="icon-button" title="閉じる" aria-label="Pull の選択を閉じる" onClick={() => { syncing.current = false; setPullChoice(null); }}><X size={14} /></button>
    </div>}
    {conflict && !busy && <div className="handoff-bar pull-choice conflict-choice" role="alert">
      <GitBranch size={14} aria-hidden="true" />
      <span className="handoff-summary"><strong>リモートの変更と競合したため、取り込みを中止して元に戻しました</strong><small>競合: {conflict.files.slice(0, 3).join('、')}{conflict.files.length > 3 ? ` ほか ${conflict.files.length - 3} 件` : ''}。リモートの原稿を優先し、手元で付けたコメントを同じ文の前に付け直せます。本文を手元でも書き換えていた場合は Git クライアントで解消してください。</small></span>
      <button className="button-dark" onClick={() => void reapply()}>コメントを付け直して取り込む</button>
      <button className="icon-button" title="閉じる" aria-label="競合の案内を閉じる" onClick={() => { syncing.current = false; setConflict(null); }}><X size={14} /></button>
    </div>}
    {web && updateState?.phase === 'downloaded' && !updateDismissed && <div className="handoff-bar pull-choice" role="status">
      <Download size={14} aria-hidden="true" />
      <span className="handoff-summary"><strong>新しいバージョン{updateState.availableVersion ? `（${updateState.availableVersion}）` : ''}があります</strong><small>再読み込みすると切り替わります。入力途中のコメントと未 Sync のコメントはこの端末に残ります。</small></span>
      <button className="button-outline" disabled={!!busy} onClick={() => { rememberView(); void api!.installUpdate(); }}>再読み込み</button>
      <button className="icon-button" title="閉じる" aria-label="更新の案内を閉じる" onClick={() => setUpdateDismissed(true)}><X size={14} /></button>
    </div>}
    {approximate.length > 0 && !busy && <div className="handoff-bar pull-choice" role="status">
      <MessageSquare size={14} aria-hidden="true" />
      <span className="handoff-summary"><strong>元の文が見つからなかったコメント {approximate.length} 件を、近い段落の前に置きました</strong><small>{approximate.slice(0, 3).map(quote => `「${quote.slice(0, 40)}」`).join(' ')}{approximate.length > 3 ? ' ほか' : ''}　右側の「コメント」一覧から場所を確認し、必要なら付け直してください。</small></span>
      <button className="button-outline" onClick={() => { setSideTab('comments'); setApproximate([]); }}>コメント一覧を開く</button>
      <button className="icon-button" title="閉じる" aria-label="付け直しの案内を閉じる" onClick={() => setApproximate([])}><X size={14} /></button>
    </div>}
    {busy && <div className="busy-bar"><LoaderCircle className="spin" size={13} />{busy}…</div>}
    {notice && <div className="toast" role="status"><Check size={16} />{notice}</div>}

    {!project ? <main className="welcome">
      <div className="welcome-label"><span className="path-dot" />A QUIETER WAY TO REVIEW</div>
      <h1>原稿を、<br />ふたつの言葉で読む。</h1>
      <p className="welcome-copy">数式も、文脈も、そのままに。<br />日本語と英語を行き来しながら、論文に言葉を添える。</p>
      <div className="welcome-buttons">{web ? <button className="button-dark large" disabled={!!busy} onClick={() => setModal('clone')}><Github size={18} />GitHub のリポジトリを開く<ArrowUpRight size={16} /></button> : <><button className="button-dark large" disabled={!api || !!busy} onClick={() => void openProject()}><FolderOpen size={18} />原稿フォルダーを開く<ArrowUpRight size={16} /></button><button className="button-outline large" disabled={!api || !!busy} onClick={() => setModal('clone')}><Github size={17} />GitHub からクローン</button></>}</div>
      {!api && <p className="browser-note">デスクトップアプリで利用できます。ターミナルで <code>npm run dev</code> を実行してください。</p>}
      <div className="welcome-example"><div className="example-label"><span>日本語原稿</span><span>{touch ? 'タップで選択 · 下のボタンで反転' : '左クリックで選択 · 右クリックで反転'}</span></div><p>本研究では、<mark>境界条件が計算結果に与える影響</mark>を調べた。</p><div className="example-translation"><Languages size={17} /><div><small>ENGLISH · 対応する文章</small><p>We examine the effect of boundary conditions on the simulation results.</p></div></div><div className="example-foot"><MessageSquare size={14} />コメントは、いま読んでいる言語の TeX 原稿に。</div></div>
      <button className="quiet" onClick={() => setShowUpdates(true)}><Settings size={14} />設定と更新</button><div className="welcome-bottom"><span>01 <strong>TeX をレンダリング</strong></span><span>02 <strong>{touch ? 'タップして対訳を確認' : '右クリックで対訳を確認'}</strong></span><span>03 <strong>添削して Git へ</strong></span></div>
    </main> : <>
      <main className={`workspace${outlineOpen ? ' outline-open' : ''}${tablet ? (reviewOpen ? ' review-overlay' : ' review-closed') : ''}`}>
        <aside className="sidebar" onClick={event => { if ((event.target as Element).closest('.outline button')) setOutlineOpen(false); }}>
          <div className="sidebar-label">
            MANUSCRIPT
            <div className="sidebar-count">
              <span>{paragraphs.length} blocks</span>
              <button className="icon-button manuscript-refresh" title="原稿を再読込み" aria-label="原稿を再読込み" disabled={!!busy}
                onClick={() => void perform('再読込み', () => api!.refresh(), p => {
                  setProject(p);
                  setAssetVersion(value => value + 1);
                  setSelection(null);
                  setNotice('原稿を再読込みしました');
                })}><RefreshCw size={12} /></button>
            </div>
          </div>
          <h2 className="project-title" title={project.title}>{project.title}</h2>
          <div className="project-file"><FileText size={13} /><span title={doc?.main}>{doc?.main}</span></div>
          <div className="outline-heading">目次<span>{sections.length}</span></div>
          {readingSummary && <div className="reading-overview" aria-live="polite">
            <span>{readingComplete ? '読了' : `${readingSummary.read}/${readingSummary.total} 文既読`}</span>
            {readingSummary.total > 0 && <ReadingGauge count={readingSummary} label={`${names[language]}の読了状況`} celebrating={reading.celebration?.all} cleared={flagsCleared} />}
          </div>}
          <nav className="outline" onScroll={() => setReadingMenu(null)}>{sections.map(heading => {
            const count = readingSummary?.sections.get(heading.id);
            return <button key={heading.id} aria-haspopup={count ? 'menu' : undefined} style={{ paddingLeft: `${Math.max(0, heading.level - (chaptered ? 0 : 1)) * 10}px` }} onClick={() => { setMode('reader'); requestAnimationFrame(() => document.getElementById(heading.id)?.scrollIntoView({ behavior: 'smooth', block: 'center' })); }} onContextMenu={event => {
              if (!count || busy) return;
              event.preventDefault();
              const trigger = event.currentTarget;
              const bounds = trigger.getBoundingClientRect();
              setReadingMenu({ root: project.root, language, headingId: heading.id, trigger,
                x: Math.max(8, Math.min(event.clientX || bounds.left, window.innerWidth - 210)),
                y: Math.max(8, Math.min(event.clientY || bounds.bottom, window.innerHeight - 52)),
              });
            }}>
              <span className="section-number">{headingNumber(heading, language, doc?.tex) ?? ''}</span><span>{heading.title}{count && <ReadingGauge count={count} label={heading.title} celebrating={reading.celebration?.headings.has(heading.id)} />}</span><ChevronRight size={12} />
            </button>;
          })}</nav>
          <div className="sidebar-bottom"><button className="quiet update-settings-button" onClick={() => setShowUpdates(true)}><Settings size={13} />設定と更新{updateState?.phase === 'downloaded' && <span className="path-dot" />}</button></div>
        </aside>

        <section className="document-area" onPointerDown={() => { if (outlineOpen) setOutlineOpen(false); }}>
          <div className="document-scroll" ref={documentArea} tabIndex={0} role="region" aria-label="原稿の選択操作" onKeyDown={onDocumentKeyDown} onScroll={() => setCommentAction(null)}>
            {!paragraphs.length ? <div className="empty-document"><Languages size={36} /><h3>{names[language]}の原稿がありません</h3><p>{doc?.main}</p><p>原稿を追加するか、paper.toml の<br /><code>[transplate] {language}_main</code> を指定してください。</p></div> : mode === 'pdf' && pdf ? <><div className="pdf-state">{doc?.stale ? '原稿は PDF の作成後に更新されています。再ビルドで反映できます。' : 'TeX PDF · テキストを選択できます'}{!web && <button disabled={!!busy} onClick={() => void perform('TeX をビルド', () => api!.build(language), r => { setProject(r.project); setAssetVersion(value => value + 1); setLog(r.output); setNotice('PDF を更新しました'); })}>再ビルド</button>}</div><Suspense fallback={<div className="loading">PDF を準備しています…</div>}><PdfViewer data={pdf} language={language} scale={zoom} resetKey={flipReset} mouseMode={interaction.mouse} commentQuotes={shows('comments') ? commentHighlights?.pdfQuotes : undefined} keyboardCommand={pdfCommand?.data === pdf ? pdfCommand : undefined} onComment={offerComment} onSelect={choose} onError={setError} /></Suspense></> : <>
              {revisionDiff && compare && shows('revision') && <div className="revision-state" role="status"><GitCompare size={13} /><span><strong>{compare.revision.name}</strong> からの変更{compare.revision.kind === 'tag' ? '' : `（${compare.revision.subject}）`}<small>{revisionDiff.counts.modified + revisionDiff.counts.added + revisionDiff.counts.removed ? `変更 ${revisionDiff.counts.modified} · 追加 ${revisionDiff.counts.added} · 削除 ${revisionDiff.counts.removed} 段落` : '本文の変更はありません'}</small></span><button onClick={() => setCompare(undefined)}><X size={12} />差分を閉じる</button></div>}
              {mode === 'pdf' && web && <div className="build-banner"><FileText size={19} /><div><strong>PDF がありません</strong><span>現在は本文プレビューです。PC でビルドした PDF をリポジトリに含めると、ここで表示できます。</span></div></div>}
              {mode === 'pdf' && !web && <div className="build-banner"><FileText size={19} /><div><strong>まだ PDF がありません</strong><span>現在は本文プレビューです。TeX をビルドすると組版された PDF を表示します。</span></div><button className="button-outline" disabled={!!busy} onClick={() => void perform('TeX をビルド', () => api!.build(language), r => { setProject(r.project); setAssetVersion(value => value + 1); setLog(r.output); setNotice('PDF を作成しました'); })}>TeX をビルド</button></div>}
              <article className={`paper ${mode === 'tex' ? 'source-paper' : 'manuscript-prose'}`} lang={language} style={{ '--reader-scale': zoom } as React.CSSProperties}
                onMouseDown={e => { shifted.current = e.shiftKey; if (e.shiftKey) window.getSelection()?.removeAllRanges(); }} onMouseUp={onReaderSelect} onPointerDown={touch ? onTouchDown : undefined} onPointerMove={touch ? onTouchMove : undefined} onPointerUp={touch ? onTouchUp : undefined} onPointerCancel={touch ? onTouchUp : undefined} onContextMenu={event => { if (touch && longPressFlip && mode !== 'tex') { event.preventDefault(); event.stopPropagation(); return; } if (interaction.mouse !== 'shift-flip' && onReaderSelect(event, true)) { event.preventDefault(); event.stopPropagation(); } }}>
                <div className="paper-eyebrow">{language === 'ja' ? '日本語原稿' : 'ENGLISH MANUSCRIPT'}<span>{mode === 'tex' ? 'TEX SOURCE' : 'READING VIEW'}</span></div><h1>{project.title}</h1><div className="paper-rule" />
                <ReaderBody paragraphs={paragraphs} headings={sections} commentMasks={shows('comments') ? commentHighlights?.masks : undefined} language={language} code={mode === "tex"} selectedId={selection?.source.id} selectedIndices={selection?.selectedIndices} flips={flips} onComment={beginComment} readingMasks={mode === 'tex' || !shows('unread') ? undefined : readingSummary?.masks} reviewMasks={shownReviewMasks} revision={shows('revision') ? revisionDiff : undefined} />
                <div className="paper-end">{language === 'ja' ? '原稿の終わり' : 'END OF MANUSCRIPT'}</div>
              </article>
            </>}
          </div>
          {touch && !phone && actionBar}
          {find > 0 && <FindBar scroller={documentArea} focusRequest={find} onClose={() => { setFind(0); focusDocument(); }} />}
          <footer className="document-footer"><span><Circle size={7} fill="currentColor" />{mode === 'pdf' && pdf ? 'PDF' : mode === 'tex' ? 'TeX ソース' : '本文プレビュー'}</span><span className="footer-status">{paragraphs.length} 段落 · {names[language]}{flagPositions.length > 0 && <button className="footer-flags" title="次のフラグへ移動" disabled={!!busy} onClick={() => { focusDocument(); void goToFlag(); }}><Flag size={10} />フラグ残り {flagPositions.length} 文</button>}</span>{!web && <button disabled={!paragraphs.length || !!busy} onClick={() => void perform('TeX をビルド', () => api!.build(language), r => { setProject(r.project); setAssetVersion(value => value + 1); setLog(r.output); setMode('pdf'); setNotice('PDF を更新しました'); })}><RefreshCw size={12} />ビルド</button>}</footer>
        </section>

        <aside className="review-panel" data-sheet={phone ? sheet : undefined} onFocus={event => {
          if (!(event.target as Element).matches('textarea')) return;
          if (phone) setSheet('compose');
          if (tablet && !reviewOpen) { reviewTemporary.current = true; setReviewOpen(true); }
        }}>
          {phone && <div className="sheet-top">
            <button className="sheet-handle" aria-label={sheet === 'peek' ? '対訳とコメントを広げる' : '小さくする'} aria-expanded={sheet !== 'peek'} onClick={() => { if (sheet !== 'peek') (document.activeElement as HTMLElement | null)?.blur(); setSheet(sheet === 'peek' ? 'full' : 'peek'); }}><span /></button>
            {actionBar}
            {!selection && <p className="sheet-hint">文をタップして選びます。</p>}
          </div>}
          <div className="review-tabs"><button className={sideTab === 'review' ? 'active' : ''} onClick={() => setSideTab('review')}><Languages size={15} />対訳と添削</button><button className={sideTab === 'comments' ? 'active' : ''} onClick={() => setSideTab('comments')}><MessageSquare size={14} />コメント<span>{project.comments.length}</span></button></div>
          {sideTab === 'review' ? selection ? <div className="review-content"><div className="review-context"><div className="review-heading"><span>選択した文章</span><button className="icon-button" title="選択を閉じる" onClick={() => setSelection(null)}><X size={14} /></button></div><div className="source-quote"><span className="language-badge">{selection.source.language.toUpperCase()}</span><p className="manuscript-prose" lang={selection.source.language}>{selection.quote}</p></div><div className="source-location" title={selection.source.file}>{selection.source.file.split('/').at(-1)}:{selection.source.line}<button title="原稿の段落を表示" onClick={() => focusParagraph(selection.source)}><ArrowUpRight size={12} /></button></div>
              <div className="translation-heading"><span><Languages size={14} />{names[other]}の対応する文</span><span className={`match-badge ${selection.match}`}>{selection.match === 'confirmed' ? '確認済み' : selection.match === 'marker' ? '対応 ID' : selection.match === 'estimated' ? '推定対応' : '未対応'}</span></div>
              {selection.target ? <div className="translation-card manuscript-prose" lang={selection.target.language}><TexContent omitGraphics language={other} raw={selection.sentences.length ? selection.sentences.map(match => match.targetRaw).join(' ') : selection.target.raw} />{selection.sentences.some(match => match.estimated) && <small className="sentence-estimate">文の順序・長さからの推定対応</small>}</div> : <p className="muted empty-translation">対応する段落が見つかりません。</p>}
              {selectedComments.length > 0 && <div className="selection-comments" aria-label="選択した文のコメント"><div className="selection-comments-heading"><MessageSquare size={13} />この文のコメント<span>{selectedComments.length}</span></div>
                {selectedComments.map(c => <CommentCard key={c.id} comment={c} busy={!!busy} showQuote={selectedComments.length > 1} onUpdate={updateComment} onRemove={removeComment} />)}</div>}
              </div>{commentHost ? <div className="comment-detached"><button className="quiet" onClick={focusComment}><ArrowUpRight size={14} />別ウィンドウのコメント欄へ</button></div> : composer}
            </div> : <div className="review-empty"><div className="empty-symbol"><Languages size={30} /><span>↔</span></div><h3>選んで、コメントする。</h3><p>{touch ? <>文をタップして選び、<br />下のボタンで反転・既読・フラグ・<br />コメントができます。</> : <>ドラッグで文章を選択して、<br />「コメント」で添削できます。<br />本文の反転は不要です。</>}</p><div className="shortcut-example"><span>JA</span><span>日本語を選ぶ</span><ChevronRight size={13} /><span>EN</span></div><div className="shortcut-example"><span>EN</span><span>英語を選ぶ</span><ChevronRight size={13} /><span>JA</span></div><small>{touch ? 'タップで選択、下のボタンで対訳。' : '左クリックで選択、右クリックで対訳。'}</small></div> : <div className="comments-content"><div className="comment-filters">{(['all', 'ja', 'en'] as const).map(l => <button key={l} className={commentFilter === l ? 'active' : ''} onClick={() => setCommentFilter(l)}>{l === 'all' ? 'すべて' : names[l]}</button>)}</div>{!comments.length && <div className="no-comments"><MessageSquare size={26} /><p>まだコメントはありません。</p></div>}{comments.map(c => <CommentCard key={c.id} comment={c} busy={!!busy} current={selectedCommentIds.has(c.id)} onJump={jumpToComment} onUpdate={updateComment} onRemove={removeComment} />)}</div>}
          <div className="review-panel-footer"><span className="path-dot" />ローカルの原稿を編集中</div>
        </aside>
      </main>
    </>}

    {commentHost && createPortal(<FloatingComment quote={selection?.quote} error={error} status={busy === 'コメントを保存' ? '保存中…' : notice.endsWith('TeX にコメントを保存しました') ? notice : undefined}
      focusKey={modal || showUpdates ? undefined : interaction.focus} onReturn={focusDocument}
      onDock={() => { void api!.closeCommentWindow().catch(err => setError(err.message)); }} onPin={pinned => api!.pinCommentWindow(pinned)}>{composer}</FloatingComment>, commentHost)}
    {readingMenu && sectionMenuCount && !modal && !showUpdates && <div role="menu" aria-label="章・節の読了操作" className="reading-context-menu" style={{ left: readingMenu.x, top: readingMenu.y }} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setReadingMenu(null);
    }} onKeyDown={event => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        readingMenu.trigger.focus({ preventScroll: true });
        setReadingMenu(null);
      }
    }}><button autoFocus role="menuitem" aria-disabled={!sectionMenuCount.read || !!busy} onClick={() => {
      if (!sectionMenuCount.read || busy) return;
      reading.resetSection(readingMenu.headingId).forEach(cancelParagraphPulse);
      readingMenu.trigger.focus({ preventScroll: true });
      setReadingMenu(null);
    }}>この章・節を未読に戻す</button></div>}
    {showUpdates && <UpdateSettings state={updateState} close={() => setShowUpdates(false)} prepare={rememberView} busy={!!busy} focusCommentOnSelect={focusCommentOnSelect} onFocusCommentChange={setFocusCommentOnSelect} interaction={interaction} onInteractionChange={setInteraction} fonts={fonts} onFontChange={setFonts} quickComments={quickComments} onQuickCommentsChange={setQuickComments} gitSync={gitSync} onGitSyncChange={setGitSync} syncRebase={syncRebase} onSyncRebaseChange={setSyncRebase} longPressFlip={touch ? longPressFlip : undefined} onLongPressFlipChange={setLongPressFlip} pushAfterCommit={pushAfterCommit} onPushAfterCommitChange={setPushAfterCommit} readingMode={readingMode} onReadingModeChange={enabled => { setReadingMode(enabled); if (enabled) setMode('reader'); }} />}
    {modal && <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget && !busy) setModal(null); }}><section className={`modal ${modal === 'git' ? 'git-modal' : ''}`} role="dialog" aria-modal="true" aria-label={modal === 'clone' ? (web ? 'GitHub から開く' : 'GitHub からクローン') : modal === 'git' ? 'Commit & Push' : '実行ログ'}><div className="modal-heading"><h2>{modal === 'clone' ? <><Github size={20} />{web ? 'GitHub から開く' : 'GitHub からクローン'}</> : modal === 'git' ? <><GitCommitHorizontal size={21} />Commit & Push</> : '実行ログ'}</h2><button className="icon-button" aria-label="閉じる" disabled={!!busy} onClick={() => setModal(null)}><X size={18} /></button></div>
      {modal === 'clone' && api ? <CloneForm api={api} busy={!!busy} url={cloneURL} onURLChange={setCloneURL} onClone={request => {
        void perform(web ? 'ダウンロード中' : 'クローン中', () => api.clone(request), p => { if (p) { rememberView(); displayProject(p); } });
      }} /> : modal === 'log' ? <pre className="log-output">{log || 'まだ実行ログはありません。'}</pre> : project && <><div className="git-summary"><GitBranch size={14} />{project.git.branch}<span>↑{project.git.ahead} 未 Push · ↓{project.git.behind}</span></div><p className="small muted">コミットするファイルを選択してください。添削のある原稿と、保存した対応情報が初期選択されます。</p><div className="file-list">{project.git.files.length ? project.git.files.map(f => <label key={f.path}><input type="checkbox" checked={pickedFiles.includes(f.path)} onChange={e => { setPickedFiles(current => e.target.checked ? [...current, f.path] : current.filter(p => p !== f.path)); setDiff(''); }} /><code>{f.status}</code><span>{f.path}</span></label>) : <div className="clean-tree"><Check size={16} />変更はすべてコミット済みです。</div>}</div><button className="quiet" disabled={!pickedFiles.length || !!busy} onClick={() => void perform('差分を取得', () => api!.diff(pickedFiles), setDiff)}><Code2 size={14} />選択ファイルの差分を見る</button>{diff && <pre className="diff-output">{diff}</pre>}<label>コミットメッセージ<input value={message} onChange={e => setMessage(e.target.value)} /></label><div className="git-buttons"><label className="git-push-option"><input type="checkbox" checked={pushAfterCommit} disabled={!!busy} onChange={event => setPushAfterCommit(event.target.checked)} />コミット後に続けて Push する</label><button className={pushAfterCommit && project.git.remote ? 'button-dark' : 'button-outline'} disabled={!pickedFiles.length || !message.trim() || !!busy} onClick={() => void commitPicked()}><GitCommitHorizontal size={15} />{pushAfterCommit && project.git.remote ? 'Commit & Push' : 'Commit'}</button><button className={pushAfterCommit && project.git.remote ? 'button-outline' : 'button-dark'} disabled={!project.git.remote || !!busy} onClick={() => void pullThenPush(project, 'Push が完了しました')}><ArrowUp size={15} />Push{project.git.ahead > 0 && ` (${project.git.ahead})`}</button></div><div className="remote-label">{project.git.remote || 'リモートが未設定です。Git で origin を設定してください。'}</div></>}
    </section></div>}
    {commentAction && <button className="selection-comment-action" style={{ left: commentAction.x, top: commentAction.y }} onMouseDown={event => event.preventDefault()} onClick={() => void beginComment(commentAction.request)}><MessageSquare size={14} />コメント</button>}
    <ReferencePopover resetKey={`${project?.root ?? ''}:${language}:${mode}`} />
    <button className="log-button" title="実行ログ" aria-label="実行ログ" onClick={() => setModal('log')}><Code2 size={13} /></button>
  </div></PreviewProvider>;
}
