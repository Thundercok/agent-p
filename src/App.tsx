import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookOpen,
  Clock,
  Compass,
  Download,
  FileText,
  Image as ImageIcon,
  Keyboard,
  Link2,
  Loader2,
  Minimize2,
  PanelLeft,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type {
  HighlightColor,
  IndexedPage,
  MicroBrief,
  OcrState,
  OutlineItem,
  PageMatch,
  PageNote,
  PageVectorEntry,
  SavedHighlight,
  SavedSnip,
  StoredPdfMeta,
  TinyLmState,
} from "./types";
import {
  extractIndexedPage,
  extractPdfOutline,
  extractPdfPageLabels,
  formatBytes,
  indexPdfProgressively,
  openPdfDocument,
  readPageForExport,
} from "./lib/pdfEngine";
import { isPageExtracted } from "./lib/pageIndexer";
import { definitionQuery, lensQuestion } from "./lib/searchQueries";
import { isPageJumpQuery } from "./lib/localPageLocator";
import {
  buildDocumentZoneGraph,
  classifyQueryZoneIntent,
  getPriorityZoneRanges,
  probeZoneWithBinarySearch,
  selectZonesToProbe,
} from "./lib/documentZones";
import {
  applyUiScaleToDocument,
  getUiScaleOption,
  loadStoredUiScale,
  nextUiScale,
  saveUiScale,
  type UiFontScale,
} from "./lib/uiScale";
import { stepZoom } from "./lib/zoom";
import { persistOpenedPdf, planLocalReopen } from "./lib/openFlow";
import { SinglePasswordPrompt } from "./lib/pdfPassword";
import { shouldRetryPendingSearch, type PendingSearchReason } from "./lib/searchRetry";
import { isFileDrag, leftDropArea } from "./lib/dragFiles";
import {
  isApplePlatform,
  isTypingTarget,
  keyActivatesControl,
  overlayOpen,
  shortcutLabel,
  shouldHandleReaderShortcut,
} from "./lib/readerKeys";
import { resolvePageInput } from "./lib/pageInput";
import { lmStateForNewDocument } from "./lib/lmState";
import { TinyLmClient } from "./lib/tinyLmClient";
import {
  EXPLAIN_MODEL_BYTES,
  LIGHTWEIGHT_MODULE_LIMIT_BYTES,
  OCR_ENGINE_BYTES,
  SEARCH_MODEL_BYTES,
  formatModelSize,
  getModelConsent,
  setModelConsent,
  type ModelConsent,
} from "./lib/modelConsent";
import {
  LocalOcrClient,
  isLikelyScannedPage,
  prioritizeScannedPages,
  type OcrLangCode,
} from "./lib/ocrEngine";
import {
  buildSemanticQueryClusters,
  synthesizeMultiIntentCitations,
} from "./lib/semanticClusters";
import { initialDarkMode, systemPrefersDark } from "./lib/theme";
import { documentLooksVietnamese, friendlyModelError, looksVietnamese, trimToSentence } from "./lib/aiText";
import {
  answerQuestionInstantly,
  collectClosestCandidatePages,
  explainSelectionInstantly,
  resolveDocumentReference,
  synthesizePageBrief,
} from "./lib/microBrain";
import {
  adoptRemoteMeta,
  buildBackup,
  mergeBackup,
  parseBackup,
  readRecentQueries,
  recentQueriesKey,
  requestPersistentStorage,
} from "./lib/backup";
import {
  deleteStoredPdf,
  estimateVectorsByteSize,
  listStoredPdfsChecked,
  loadStoredPdf,
  loadStoredPdfOrNull,
  loadStoredSearchIndex,
  pdfFitsInStorage,
  storageProblemMessage,
  storageProblemOf,
  loadStoredVectors,
  saveStoredPageIndex,
  saveStoredPdf,
  saveStoredSearchIndex,
  saveStoredVectors,
  updateStoredMeta,
} from "./lib/pdfStorage";
import {
  buildSearchIndexInWorker,
  locatePagesInWorker,
  syncBookToWorker,
} from "./lib/textIndexClient";
import { MemoryPressureMonitor } from "./lib/memoryMonitor";
import {
  MAX_LINK_PDF_BYTES,
  demoBookUrl,
  fetchRemotePdf,
  fileNameFromUrl,
  readPdfBody,
} from "./lib/remotePdf";
import type { ContinuousPdfViewerHandle } from "./components/ContinuousPdfViewer";
import type { HighlightNoteRequest, NoteDraftRequest } from "./components/ContentsSidebar";
import { HeaderMoreMenu } from "./components/HeaderMoreMenu";
const ContentsSidebar = lazy(() =>
  import("./components/ContentsSidebar").then((m) => ({ default: m.ContentsSidebar }))
);
const ReadingStudioMenu = lazy(() =>
  import("./components/ReadingStudioMenu").then((m) => ({ default: m.ReadingStudioMenu }))
);
import type { SplitPaneTab } from "./components/SplitReferencePane";
import { ModuleLoadStrip } from "./components/ModuleLoadStrip";
import { DEFAULT_SPLIT_RATIO, MAX_SNIPS_PER_DOC, defaultSnipLabel } from "./lib/snipTools";
import { PasswordPrompt } from "./components/PasswordPrompt";
import { friendlyOpenError, normalizeLinkInput, openingLabel } from "./lib/openText";
import { pushToast, removeToast, ToastTimers } from "./lib/toastQueue";
import { exactFind, exactFindLabel, quotedPhrase } from "./lib/exactFind";
import { initialAutoFit } from "./lib/viewerLayout";
import { ReadingScrubber } from "./components/ReadingScrubber";
import {
  UNIFIED_FILE_ACCEPT,
  UNIFIED_IMAGE_ACCEPT,
  UNIFIED_TEXT_ACCEPT,
  isMarkdownFile,
  partitionFiles,
} from "./lib/unifiedFileFilter";

const UnifiedImageViewer = lazy(() =>
  import("./components/UnifiedImageViewer").then((m) => ({ default: m.UnifiedImageViewer }))
);
const UnifiedTextViewer = lazy(() =>
  import("./components/UnifiedTextViewer").then((m) => ({ default: m.UnifiedTextViewer }))
);

type UnifiedSession =
  | { kind: "images"; files: File[]; seq: number }
  | { kind: "text"; fileName: string; text: string; isMarkdown: boolean; seq: number };
import { buildExtractiveAnswer } from "./lib/extractiveAnswer";

// The reader's own views load with the first PDF, not with the start screen.
const loadReaderViews = () =>
  Promise.all([
    import("./components/ContinuousPdfViewer"),
    import("./components/ReaderLens"),
    import("./components/SplitReferencePane"),
  ]);
const ContinuousPdfViewer = lazy(() =>
  import("./components/ContinuousPdfViewer").then((m) => ({ default: m.ContinuousPdfViewer }))
);
const ReaderLens = lazy(() => import("./components/ReaderLens").then((m) => ({ default: m.ReaderLens })));
const SplitReferencePane = lazy(() =>
  import("./components/SplitReferencePane").then((m) => ({ default: m.SplitReferencePane }))
);

const ExportModal = lazy(() =>
  import("./components/ExportModal").then((m) => ({ default: m.ExportModal }))
);
const ShortcutsModal = lazy(() =>
  import("./components/ShortcutsModal").then((m) => ({ default: m.ShortcutsModal }))
);
const LibrarySearchModal = lazy(() =>
  import("./components/LibrarySearchModal").then((m) => ({ default: m.LibrarySearchModal }))
);
const StorageDiagnostics = lazy(() =>
  import("./components/StorageDiagnostics").then((m) => ({ default: m.StorageDiagnostics }))
);
import {
  buildSmartSuggestions,
  extractDocumentMap,
  findRelatedPages,
} from "./lib/documentInsights";
import {
  buildLiveSearchPreview,
  estimateReadingMinutes,
  extractPastedPdfUrl,
  parseStoredHighlightColor,
  readingProgressPercent,
  shouldCommitIndexedSnapshot,
  stepDropdownIndex,
} from "./lib/seamlessUx";
import { getLang, later, t, tk, tn, uiText, useLang, setLang, type UiText } from "./lib/i18n";
import { SELECTION_MAX_CHARS } from "./lib/touchUi";

const THEME_KEY = "pdf_reader_theme_v1";
const NIGHT_PAPER_KEY = "pdf_reader_night_paper_v1";
const SPREAD_KEY = "pdf_reader_spread_v1";
const HIGHLIGHT_COLOR_KEY = "pdf_reader_hl_color_v1";
const LAST_OPEN_KEY = "pdf_reader_last_doc_v1";
const PERSIST_WARNED_KEY = "agentp.persistWarned";
const NIGHT_PAPER_TIP_KEY = "agentp.nightPaperTip";
const SELECTION_TIP_KEY = "agentp.selectionTip";
const DEMO_BOOK_BYTES = Number(import.meta.env.VITE_DEMO_PDF_BYTES || 0);
const PDF_PROXY_ON = import.meta.env.VITE_PDF_PROXY !== "off";
// Static builds (GitHub Pages) have no download proxy, so they ship their own copy of the demo book.
// When the mirror step failed, a static build hides the demo instead of offering a broken link.
const DEMO_BOOK_URL = demoBookUrl({
  demoPdf: import.meta.env.VITE_DEMO_PDF,
  base: import.meta.env.BASE_URL,
  pageHref: window.location.href,
  useProxy: import.meta.env.VITE_PDF_PROXY !== "off",
});
const DEMO_BOOK_NAME = "Mathematics for Computer Science (MIT, 1048p).pdf";

interface ToastState {
  id: number;
  message: string;
  undoLabel?: string;
  onUndo?: () => void;
}

export type AppInitialAction =
  | { kind: "files"; files: File[] }
  | { kind: "recent"; id: string; page?: number; query?: string }
  | { kind: "librarySearch" };

export interface AppProps {
  initialAction?: AppInitialAction | null;
}

export default function App({ initialAction = null }: AppProps = {}) {
  const lang = useLang();
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(THEME_KEY);
    } catch {
      // ignore
    }
    return initialDarkMode(stored, systemPrefersDark());
  });
  /** True once the reader picked light or dark themselves; until then the system decides. */
  const themeChosenRef = useRef<boolean>(
    (() => {
      try {
        const v = localStorage.getItem(THEME_KEY);
        return v === "dark" || v === "light";
      } catch {
        return false;
      }
    })()
  );
  const [nightPaper, setNightPaper] = useState<boolean>(() => {
    try {
      return localStorage.getItem(NIGHT_PAPER_KEY) !== "off";
    } catch {
      return true;
    }
  });
  const [twoPageSpread, setTwoPageSpread] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SPREAD_KEY) === "on";
    } catch {
      return false;
    }
  });

  // Document state
  const [recentFiles, setRecentFiles] = useState<StoredPdfMeta[]>([]);
  const recentFilesRef = useRef<StoredPdfMeta[]>([]);
  recentFilesRef.current = recentFiles;
  const [activeMeta, setActiveMeta] = useState<StoredPdfMeta | null>(null);
  const [pdfProxy, setPdfProxy] = useState<PDFDocumentProxy | null>(null);
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [pageLabels, setPageLabels] = useState<string[]>([]);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [openingInfo, setOpeningInfo] = useState<{ name: string; bytes: number | null } | null>(null);
  const openGenRef = useRef(0);
  const [downloadProgress, setDownloadProgress] = useState<{
    loaded: number;
    total: number;
    fileName: string;
  } | null>(null);
  const [pdfError, setPdfError] = useState<UiText | null>(null);
  const [unifiedSession, setUnifiedSession] = useState<UnifiedSession | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const textInputRef = useRef<HTMLInputElement | null>(null);

  // Reading state
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [zoom, setZoom] = useState(1.1);
  const [autoFit, setAutoFit] = useState(false);
  const [rotation, setRotation] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const passwordPromptRef = useRef(new SinglePasswordPrompt());
  const [passwordAsk, setPasswordAsk] = useState<{
    fileName: string;
    wrongBefore: boolean;
    answer: (password: string | null) => void;
  } | null>(null);
  const [noteDraftRequest, setNoteDraftRequest] = useState<NoteDraftRequest | null>(null);
  const [highlightNoteRequest, setHighlightNoteRequest] = useState<HighlightNoteRequest | null>(
    null
  );
  const [mapFocusRequest, setMapFocusRequest] = useState<{ seq: number } | null>(null);
  const [focusHighlight, setFocusHighlight] = useState<{
    page: number;
    phrase: string;
    highlightId?: string;
  } | null>(null);
  const [highlightSeq, setHighlightSeq] = useState(0);
  const [uiScale, setUiScale] = useState<UiFontScale>(() => loadStoredUiScale());
  const [searchFocused, setSearchFocused] = useState(false);
  const [activeDropdownIdx, setActiveDropdownIdx] = useState(-1);
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [recentQueries, setRecentQueries] = useState<string[]>([]);
  const [toasts, setToasts] = useState<ToastState[]>([]);
  const toastTimersRef = useRef(new ToastTimers());
  const [dragOver, setDragOver] = useState(false);
  const [zenMode, setZenMode] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitTab, setSplitTab] = useState<SplitPaneTab>("page");
  const [splitPage, setSplitPage] = useState(1);
  const [splitRatio, setSplitRatio] = useState(DEFAULT_SPLIT_RATIO);
  const [snipMode, setSnipMode] = useState(false);
  const [showLayoutBoxes, setShowLayoutBoxes] = useState(false);
  const [lensToggleSeq, setLensToggleSeq] = useState(0);
  const [librarySearchOpen, setLibrarySearchOpen] = useState(false);
  const [storageOpen, setStorageOpen] = useState(false);
  const initialActionHandledRef = useRef(false);
  const [confirmStartDeleteId, setConfirmStartDeleteId] = useState<string | null>(null);
  const [lastHighlightColor, setLastHighlightColor] = useState<HighlightColor>(() => {
    try {
      return parseStoredHighlightColor(localStorage.getItem(HIGHLIGHT_COLOR_KEY));
    } catch {
      return "yellow";
    }
  });

  // Multi-step Back / Forward reading history stack
  const [backStack, setBackStack] = useState<number[]>([]);
  const [forwardStack, setForwardStack] = useState<number[]>([]);

  // URL loader state on empty screen
  const [urlInput, setUrlInput] = useState("");
  const [showUrlForm, setShowUrlForm] = useState(false);

  // Background progressive page & neural LM indexing for massive PDFs (e.g. 1,048 pages)
  const indexedPagesRef = useRef<IndexedPage[]>([]);
  const [indexedPages, setIndexedPages] = useState<IndexedPage[]>([]);
  const vectorsRef = useRef<PageVectorEntry[]>([]);
  const vectorsEvictedRef = useRef(false);
  const [vectorReloadTick, setVectorReloadTick] = useState(0);
  const activeDocIdRef = useRef<string | null>(null);
  const lastFollowUpQuestionRef = useRef<string | undefined>(undefined);
  const followUpHistoryRef = useRef<string[]>([]);
  const memoryMonitorRef = useRef<MemoryPressureMonitor | null>(null);
  const outlineRef = useRef<OutlineItem[]>([]);
  const pageLabelsRef = useRef<string[]>([]);
  const [indexedProgress, setIndexedProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: 0,
  });
  const [lmState, setLmState] = useState<TinyLmState>({
    phase: "idle",
    downloadPct: 0,
    embeddedPages: 0,
    totalPages: 0,
  });
  const ocrClientRef = useRef<LocalOcrClient | null>(null);
  const ocrAbortRef = useRef<AbortController | null>(null);
  /** Scanned-page OCR waiting for the reader's yes to the engine download. */
  const pendingOcrRef = useRef<(() => void) | null>(null);
  const [ocrOfferPages, setOcrOfferPages] = useState(0);
  const [ocrState, setOcrState] = useState<OcrState>({
    phase: "idle",
    downloadPct: 0,
    donePages: 0,
    totalScannedPages: 0,
    currentOcrPage: null,
    engineReady: false,
  });
  const [generatorLoaded, setGeneratorLoaded] = useState(false);
  const [explainAsk, setExplainAsk] = useState(false);
  const [searchConsent, setSearchConsent] = useState<ModelConsent>(() => getModelConsent("search"));
  const [searchOfferVisible, setSearchOfferVisible] = useState(false);
  const [lensPageIsVietnamese, setLensPageIsVietnamese] = useState(false);
  /** Embedding job for the open PDF, waiting for the reader to accept the search model. */
  const pendingEmbedRef = useRef<(() => void) | null>(null);

  // Search (keyword + optional 2.2 MB static model) and on-demand SmolLM2-135M summaries
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [lastSearchedQuery, setLastSearchedQuery] = useState("");
  const [searchError, setSearchError] = useState<UiText | null>(null);
  const [matches, setMatches] = useState<PageMatch[]>([]);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [lensOpen, setLensOpen] = useState(false);
  const [lensMode, setLensMode] = useState<"flip" | "explain" | "definition">("flip");
  const [lensPromptLabel, setLensPromptLabel] = useState("");
  const definitionTermRef = useRef("");
  const [lensTargetPage, setLensTargetPage] = useState<number | null>(null);
  const [microBrief, setMicroBrief] = useState<MicroBrief | null>(null);
  const [streamText, setStreamText] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [genDownloadPct, setGenDownloadPct] = useState<number | null>(null);
  const [genError, setGenError] = useState<UiText | null>(null);
  const partialSearchRef = useRef<{ query: string; topPage: number; topScore: number } | null>(null);
  const [betterMatch, setBetterMatch] = useState<{
    page: number;
    label: string;
    reason: string;
    matches: PageMatch[];
  } | null>(null);

  const viewerRef = useRef<ContinuousPdfViewerHandle | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const pageInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const proxyRef = useRef<PDFDocumentProxy | null>(null);
  const indexAbortRef = useRef<AbortController | null>(null);
  const downloadAbortRef = useRef<AbortController | null>(null);
  /** Set once the reader opens something, so the start-up reopen doesn't replace it. */
  const userOpenedRef = useRef(false);
  const metaSaveTimerRef = useRef<number | null>(null);
  const pendingMetaRef = useRef<StoredPdfMeta | null>(null);
  const toastSeqRef = useRef(0);
  const activeMetaRef = useRef<StoredPdfMeta | null>(null);
  const tinyLmRef = useRef<TinyLmClient | null>(null);
  const searchSeqRef = useRef(0);
  const searchAbortRef = useRef<AbortController | null>(null);
  const genSeqRef = useRef(0);
  const noteDraftSeqRef = useRef(0);
  const highlightNoteSeqRef = useRef(0);
  const mapFocusSeqRef = useRef(0);
  const lastGenParamsRef = useRef<{
    promptText: string;
    pageNum: number;
    mode: "flip" | "explain" | "definition" | "followup";
    selectedText: string | null;
    anchorPhrase?: string;
  } | null>(null);

  activeMetaRef.current = activeMeta;
  outlineRef.current = outline;
  pageLabelsRef.current = pageLabels;

  // Initialize persistent Web Worker client for the in-browser tiny LM once
  useEffect(() => {
    const client = new TinyLmClient({
      onDownloadProgress: (model, pct) => {
        if (model === "generator") {
          setGenDownloadPct(pct);
        } else {
          setLmState((prev) =>
            prev.phase === "loading" ? { ...prev, downloadPct: pct } : prev
          );
        }
      },
      onGeneratorReady: () => {
        setGenDownloadPct(null);
        setGeneratorLoaded(true);
      },
      onGeneratorUnloaded: () => {
        setGeneratorLoaded(false);
      },
    });
    tinyLmRef.current = client;
    return () => {
      client.dispose();
      tinyLmRef.current = null;
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add("dark");
    else root.classList.remove("dark");
    // Phone browser bars follow the app's theme, not only the system's.
    for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
      meta.content = darkMode ? "#111111" : "#f4f4f4";
    }
    if (!themeChosenRef.current) return;
    try {
      localStorage.setItem(THEME_KEY, darkMode ? "dark" : "light");
    } catch {
      // ignore
    }
  }, [darkMode]);

  // Follow the system's light/dark setting until the reader picks one.
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => {
      if (!themeChosenRef.current) setDarkMode(e.matches);
    };
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(NIGHT_PAPER_KEY, nightPaper ? "on" : "off");
    } catch {
      // ignore
    }
  }, [nightPaper]);

  // Keep browser tab title synced to active document & current page for multi-tab reading
  useEffect(() => {
    if (activeMeta && pdfProxy) {
      const cleanName = activeMeta.fileName.replace(/\.pdf$/i, "");
      document.title = `${t("p. {n}", { n: currentPage })} · ${cleanName} — ${t("PDF Reader")}`;
    } else {
      document.title = t("PDF Reader — Describe to Flip");
    }
  }, [activeMeta, pdfProxy, currentPage, lang]);

  useEffect(() => {
    try {
      localStorage.setItem(SPREAD_KEY, twoPageSpread ? "on" : "off");
    } catch {
      // ignore
    }
  }, [twoPageSpread]);

  const showToast = useCallback(
    (message: string, opts?: { undoLabel?: string; onUndo?: () => void; durationMs?: number }) => {
      const id = ++toastSeqRef.current;
      setToasts((list) =>
        pushToast(list, {
          id,
          message,
          undoLabel: opts?.undoLabel,
          onUndo: opts?.onUndo,
        })
      );
      toastTimersRef.current.start(id, opts?.durationMs ?? (opts?.onUndo ? 6000 : 1900), () => {
        setToasts((list) => removeToast(list, id));
      });
    },
    []
  );
  const dismissToast = useCallback((id: number) => {
    toastTimersRef.current.stop(id);
    setToasts((list) => removeToast(list, id));
  }, []);

  // The error box lives on the empty "Open a PDF" screen. While a document is open, show
  // the same message as a toast so a failed open is not silent.
  useEffect(() => {
    if (!pdfError || !pdfProxy) return;
    showToast(uiText(pdfError), { durationMs: 7000 });
    setPdfError(null);
  }, [pdfError, pdfProxy, showToast]);

  // Tabs showing the same PDF tell each other about saved highlights, notes and pins.
  const metaChannelRef = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("agentp-meta");
    metaChannelRef.current = channel;
    channel.onmessage = (event: MessageEvent<{ meta?: StoredPdfMeta }>) => {
      const remote = event.data?.meta;
      if (!remote || typeof remote.id !== "string") return;
      const local = activeMetaRef.current;
      if (local && local.id === remote.id) {
        const merged = adoptRemoteMeta(local, remote);
        activeMetaRef.current = merged;
        if (pendingMetaRef.current?.id === merged.id) {
          pendingMetaRef.current = adoptRemoteMeta(pendingMetaRef.current, remote);
        }
        setActiveMeta(merged);
      }
      setRecentFiles((prev) => prev.map((f) => (f.id === remote.id ? adoptRemoteMeta(f, remote) : f)));
    };
    return () => {
      channel.close();
      metaChannelRef.current = null;
    };
  }, []);

  const metaSaveFailedRef = useRef(false);
  const postedSnipsRef = useRef(new Map<string, StoredPdfMeta["snips"]>());
  const persistMeta = useCallback(
    (meta: StoredPdfMeta): Promise<boolean> => {
      const saved = updateStoredMeta(meta).then((ok) => {
        // Say it once per run of failures, not on every highlight.
        if (!ok && !metaSaveFailedRef.current) {
          showToast(
            t("Couldn't save your highlights and notes in this browser: its storage is full or blocked. Free some space, or make a backup from the start screen."),
            { durationMs: 9000 }
          );
        }
        metaSaveFailedRef.current = !ok;
        return ok;
      });
      try {
        // Snip images are large: send them to other tabs only when they changed.
        const snipsChanged = postedSnipsRef.current.get(meta.id) !== meta.snips;
        postedSnipsRef.current.set(meta.id, meta.snips);
        const { snips: _snips, ...withoutSnips } = meta;
        metaChannelRef.current?.postMessage({ meta: snipsChanged ? meta : withoutSnips });
      } catch {
        // A closed channel only means other tabs won't hear about this save.
      }
      return saved;
    },
    [showToast]
  );

  const flushPendingMetaSave = useCallback(() => {
    if (metaSaveTimerRef.current) {
      window.clearTimeout(metaSaveTimerRef.current);
      metaSaveTimerRef.current = null;
    }
    const pending = pendingMetaRef.current;
    if (pending) {
      pendingMetaRef.current = null;
      persistMeta(pending);
      setRecentFiles((prev) => prev.map((f) => (f.id === pending.id ? pending : f)));
    }
  }, [persistMeta]);

  // Flush any pending debounced reading position before tab close or backgrounding,
  // release idle generator weights faster while hidden, and monitor RAM pressure so
  // idle Web Workers and in-memory page vectors auto-GC (reloading transparently from IndexedDB).
  useEffect(() => {
    const monitor = new MemoryPressureMonitor({
      getVectorCacheBytes: () =>
        estimateVectorsByteSize(vectorsRef.current) +
        (tinyLmRef.current?.getEstimatedCacheBytes() ?? 0),
      onPressure: (event) => {
        if (event.level === "elevated" || event.level === "critical") {
          tinyLmRef.current?.reclaimMemory(event.level);
        }
        if (event.level === "critical") {
          void ocrClientRef.current?.unloadWorker();
        }
        if (event.level === "critical" && vectorsRef.current.length > 0 && activeDocIdRef.current) {
          // Unload in-memory page vectors; they stay safely versioned in IndexedDB and reload on demand.
          vectorsRef.current = [];
          vectorsEvictedRef.current = true;
        }
      },
    });
    memoryMonitorRef.current = monitor;
    monitor.start();

    const ocrClient = new LocalOcrClient({
      onStateChange: (next) => setOcrState(next),
      allowDownload: () => getModelConsent("ocr") === "yes",
    });
    ocrClientRef.current = ocrClient;

    const onHide = () => {
      const hidden = document.visibilityState === "hidden";
      if (hidden) {
        flushPendingMetaSave();
        monitor.checkNow(true);
      }
      tinyLmRef.current?.handleVisibilityChange(hidden);
    };
    window.addEventListener("beforeunload", flushPendingMetaSave);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      monitor.dispose();
      memoryMonitorRef.current = null;
      ocrClient.dispose();
      ocrClientRef.current = null;
      window.removeEventListener("beforeunload", flushPendingMetaSave);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [flushPendingMetaSave]);

  const ensureVectorsLoaded = useCallback(async () => {
    if (!vectorsEvictedRef.current || vectorsRef.current.length > 0) return;
    const docId = activeDocIdRef.current;
    if (!docId) return;
    const expectedDim = tinyLmRef.current?.encoderDim() || undefined;
    const restored = await loadStoredVectors(docId, { expectedDim });
    if (activeDocIdRef.current !== docId) return;
    vectorsEvictedRef.current = false;
    if (restored && restored.length > 0) {
      vectorsRef.current = restored;
      setVectorReloadTick((n) => n + 1);
    }
  }, []);

  const storageProblemShownRef = useRef<string | null>(null);
  const refreshRecentList = useCallback(async () => {
    const { items, problem } = await listStoredPdfsChecked();
    if (problem) {
      // Storage could not be read: keep what Recent showed instead of emptying it, and say why once.
      if (storageProblemShownRef.current !== problem) {
        storageProblemShownRef.current = problem;
        showToast(storageProblemMessage(problem), { durationMs: 9000 });
      }
      return recentFilesRef.current;
    }
    storageProblemShownRef.current = null;
    recentFilesRef.current = items;
    setRecentFiles(items);
    return items;
  }, [showToast]);

  const backupInputRef = useRef<HTMLInputElement | null>(null);

  const handleBackupAnnotations = useCallback(async () => {
    flushPendingMetaSave();
    try {
      const { items: metas, problem } = await listStoredPdfsChecked({ withSnips: true });
      if (problem) {
        showToast(storageProblemMessage(problem), { durationMs: 9000 });
        return;
      }
      const backup = buildBackup(metas);
      const blob = new Blob([JSON.stringify(backup, null, 1)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `agent-p-backup-${backup.exportedAt.slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
      showToast(tn(metas.length, "Saved highlights and notes for {n} PDF (PDF files not included)", "Saved highlights and notes for {n} PDFs (PDF files not included)"));
    } catch {
      showToast(t("Couldn't make the backup file. Try again."));
    }
  }, [flushPendingMetaSave, showToast]);

  const handleImportBackup = useCallback(
    async (file: File) => {
      flushPendingMetaSave();
      try {
        const backup = parseBackup(await file.text());
        const listed = await listStoredPdfsChecked({ withSnips: true });
        if (listed.problem) {
          showToast(storageProblemMessage(listed.problem), { durationMs: 9000 });
          return;
        }
        const result = mergeBackup(listed.items, backup);
        const warnedBefore = metaSaveFailedRef.current;
        const saved = await Promise.all(result.updated.map((meta) => persistMeta(meta)));
        if (saved.includes(false)) {
          // persistMeta already said so unless an earlier failure had.
          if (warnedBefore) showToast(t("Couldn't save the imported highlights and notes: this browser's storage is full or blocked."), {
            durationMs: 9000,
          });
          return;
        }
        const active = activeMetaRef.current;
        const updatedActive = active && result.updated.find((m) => m.id === active.id);
        if (updatedActive) {
          activeMetaRef.current = { ...active, ...updatedActive, lastPage: active.lastPage, zoom: active.zoom };
          setActiveMeta(activeMetaRef.current);
        }
        await refreshRecentList();
        const { highlights, notes, pins } = result.added;
        const parts = [
          tn(highlights, "{n} highlight", "{n} highlights"),
          tn(notes, "{n} note", "{n} notes"),
          tn(pins, "{n} pinned page", "{n} pinned pages"),
        ];
        let message = highlights + notes + pins > 0 ? t("Added {list}.", { list: parts.join(", ") }) : t("Nothing new to add.");
        if (result.missing.length > 0) {
          const names = result.missing.slice(0, 3).join(", ");
          const more = result.missing.length > 3 ? t(" and {n} more", { n: result.missing.length - 3 }) : "";
          message += " " + t("Open these PDFs on this device once, then import again: {names}.", { names: names + more });
        }
        showToast(message, { durationMs: result.missing.length > 0 ? 10000 : 4000 });
      } catch (err) {
        showToast(err instanceof Error ? err.message : t("Couldn't read that backup file."), { durationMs: 6000 });
      }
    },
    [flushPendingMetaSave, persistMeta, refreshRecentList, showToast]
  );

  const mountPdf = useCallback(
    async (
      meta: StoredPdfMeta,
      bytes: Uint8Array,
      cachedPages?: IndexedPage[],
      cachedVectors?: PageVectorEntry[],
      persistNew = false
    ) => {
      flushPendingMetaSave();
      setLoadingPdf(true);
      setOpeningInfo((cur) => cur ?? { name: meta.fileName, bytes: meta.fileSize || bytes.byteLength });
      setPdfError(null);
      const openGen = ++openGenRef.current;
      // Fetch the reader's views while the PDF opens, so they're ready when it is.
      void loadReaderViews().catch(() => undefined);
      // A password question left from an earlier open is answered "cancel".
      passwordPromptRef.current.cancel();

      try {
        // Open first: a file that fails to open must leave the current document as it was
        // (its matches, history, rotation and background indexing).
        const proxy = await openPdfDocument(
          bytes,
          (wrongBefore) =>
            openGen !== openGenRef.current
              ? Promise.resolve(null)
              : passwordPromptRef.current.ask(
                  (answer) => setPasswordAsk({ fileName: meta.fileName, wrongBefore, answer }),
                  () => setPasswordAsk(null)
                )
        );
        if (openGen !== openGenRef.current) {
          // The user pressed Cancel while the file was opening.
          proxy.destroy().catch(() => undefined);
          return;
        }
        const normalizedMeta: StoredPdfMeta = {
          ...meta,
          pageCount: proxy.numPages,
          lastPage: Math.max(1, Math.min(proxy.numPages, meta.lastPage || 1)),
          openedAt: Date.now(),
        };

        // Show the document first; remembering it for next time runs behind the reader. Closing
        // the tab before it finishes loses only what closing during the old "Saving…" wait lost.
        const persisted = persistOpenedPdf(normalizedMeta, bytes, persistNew, {
          fitsInStorage: pdfFitsInStorage,
          savePdf: saveStoredPdf,
          updateMeta: updateStoredMeta,
        }).then((outcome) => {
          // Recent was listed while the write was still running; list it again with this PDF on top.
          if (outcome.kind === "saved" || outcome.kind === "updated") refreshRecentList();
          if (outcome.kind === "saved") {
            // Highlights or a page turn made while the file was being written found no stored
            // file to attach to; write the newest state now that it exists.
            const latest = activeMetaRef.current;
            if (latest && latest.id === normalizedMeta.id && latest !== normalizedMeta) void persistMeta(latest);
            // Ask once that the browser keep saved PDFs, highlights and notes when space runs low.
            void requestPersistentStorage(navigator.storage).then((answer) => {
              if (answer !== "denied") return;
              try {
                if (localStorage.getItem(PERSIST_WARNED_KEY)) return;
                localStorage.setItem(PERSIST_WARNED_KEY, "1");
              } catch {
                return;
              }
              showToast(
                t("This browser may clear saved PDFs when space runs low. You can back up highlights and notes from the start screen."),
                { durationMs: 8000 }
              );
            });
          } else if (outcome.kind === "saveFailed" && activeDocIdRef.current === normalizedMeta.id) {
            const problem = storageProblemOf(outcome.error);
            const freeBytes = outcome.freeBytes;
            const mb = (n: number) => `${Math.max(0.1, n / (1024 * 1024)).toFixed(n >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
            showToast(
              problem === "quota" && typeof freeBytes === "number"
                ? t("Opened, but this PDF ({size}) is bigger than the {free} of browser storage left, so it won't be in Recent next time.", {
                    size: mb(bytes.byteLength),
                    free: mb(freeBytes),
                  })
                : problem === "quota"
                ? t("Opened, but browser storage is full, so this PDF won't be in Recent next time.")
                : `${t("Opened, but it couldn't be saved for next time.")} ${storageProblemMessage(problem)}`,
              { durationMs: 8000 }
            );
          }
          return outcome;
        });
        // Index, search and vector caches attach to the stored file, so they wait for it.
        const afterStored = (write: () => unknown) => {
          void persisted.then(write);
        };

        // Nothing from the previous document may survive: pending search, summary, outline.
        waitingForIndexRef.current = null;
        genSeqRef.current++;
        setOutline([]);
        indexAbortRef.current?.abort();
        ocrAbortRef.current?.abort();
        ocrAbortRef.current = null;
        pendingOcrRef.current = null;
        setOcrOfferPages(0);
        searchAbortRef.current?.abort();
        searchAbortRef.current = null;
        tinyLmRef.current?.stopGeneration();
        tinyLmRef.current?.clearDocumentCaches();
        setOcrState({
          phase: "idle",
          downloadPct: ocrClientRef.current?.isReady() ? 100 : 0,
          donePages: 0,
          totalScannedPages: 0,
          currentOcrPage: null,
          engineReady: ocrClientRef.current?.isReady() ?? false,
        });
        setMatches([]);
        setSearchError(null);
        setBetterMatch(null);
        partialSearchRef.current = null;
        setQuery("");
        setLastSearchedQuery("");
        setLensOpen(false);
        setExportOpen(false);
        setFocusHighlight(null);
        setStreamText("");
        setIsStreaming(false);
        setGenError(null);
        setBackStack([]);
        setForwardStack([]);
        setRotation(0);
        setPageLabels([]);
        outlineRef.current = [];
        pageLabelsRef.current = [];
        if (proxyRef.current) {
          proxyRef.current.destroy().catch(() => undefined);
        }
        proxyRef.current = proxy;
        // The previous document's model progress must not read as this one's.
        setLmState(lmStateForNewDocument);

        try {
          localStorage.setItem(LAST_OPEN_KEY, normalizedMeta.id);
        } catch {
          // ignore
        }

        setActiveMeta(normalizedMeta);
        activeDocIdRef.current = normalizedMeta.id;
        vectorsEvictedRef.current = false;
        lastFollowUpQuestionRef.current = undefined;
        followUpHistoryRef.current = [];
        setPdfProxy(proxy);
        setCurrentPage(normalizedMeta.lastPage);
        setPageInput(String(normalizedMeta.lastPage));
        setZoom(normalizedMeta.zoom || 1.1);
        setAutoFit(initialAutoFit(normalizedMeta));
        setRotation([90, 180, 270].includes(normalizedMeta.rotation ?? 0) ? normalizedMeta.rotation! : 0);
        try {
          setRecentQueries(readRecentQueries(localStorage.getItem(recentQueriesKey(normalizedMeta.id))));
        } catch {
          setRecentQueries([]);
        }
        setLoadingPdf(false);
        setOpeningInfo(null);
        setDownloadProgress(null);
        try {
          if (!localStorage.getItem(SELECTION_TIP_KEY)) {
            localStorage.setItem(SELECTION_TIP_KEY, "1");
            showToast(t("Tip: select text to highlight it, add a note, or ask what it means."), { durationMs: 7000 });
          }
        } catch {
          // ignore
        }

        refreshRecentList();

        // Extract real PDF Table of Contents & printed book page labels in parallel.
        // Wait up to 220ms before kicking off progressive indexing so we immediately know
        // whether the book has a back-of-book Answers section (e.g. A75–A187) to prioritize.
        const outlinePromise = extractPdfOutline(proxy).then((toc) => {
          if (proxyRef.current === proxy) {
            outlineRef.current = toc;
            setOutline(toc);
          }
          return toc;
        });

        const pageLabelsPromise = extractPdfPageLabels(proxy).then((labels) => {
          if (proxyRef.current === proxy) {
            pageLabelsRef.current = labels;
            setPageLabels(labels);
          }
          return labels;
        });

        await Promise.race([
          Promise.all([outlinePromise, pageLabelsPromise]),
          new Promise<void>((r) => window.setTimeout(r, 220)),
        ]);
        if (openGen !== openGenRef.current || proxyRef.current !== proxy) return;

        const initialZoneGraph = buildDocumentZoneGraph(
          outlineRef.current,
          pageLabelsRef.current,
          proxy.numPages
        );
        const priorityZoneRanges = getPriorityZoneRanges(initialZoneGraph);

        // Progressive background indexing radiating outward from current page, then high-value
        // structural zones (answers, appendices, glossaries), with throttled React state commits.
        const controller = new AbortController();
        indexAbortRef.current = controller;
        const initialPages = cachedPages ? [...cachedPages] : [];
        indexedPagesRef.current = initialPages;
        setIndexedPages(initialPages);
        vectorsRef.current = cachedVectors ? [...cachedVectors] : [];
        const cachedExtractedCount = cachedPages
          ? cachedPages.filter((p) => isPageExtracted(p)).length
          : 0;
        let lastCommittedDone = cachedExtractedCount;
        setIndexedProgress({
          done: cachedExtractedCount,
          total: proxy.numPages,
        });

        indexPdfProgressively(
          proxy,
          cachedPages,
          (done, total, pages) => {
            if (controller.signal.aborted) return;
            indexedPagesRef.current = pages;
            setIndexedProgress({ done, total });
            if (shouldCommitIndexedSnapshot(done, total, lastCommittedDone)) {
              lastCommittedDone = done;
              setIndexedPages([...pages]);
            }
          },
          controller.signal,
          (partialPages) => {
            if (!controller.signal.aborted) {
              afterStored(() => saveStoredPageIndex(normalizedMeta.id, partialPages));
            }
          },
          normalizedMeta.lastPage,
          priorityZoneRanges
        ).then(async (finalPages) => {
          if (controller.signal.aborted || finalPages.length !== proxy.numPages) return;
          indexedPagesRef.current = finalPages;
          setIndexedPages([...finalPages]);
          afterStored(() => saveStoredPageIndex(normalizedMeta.id, finalPages));
          void buildSearchIndexInWorker(
            normalizedMeta.id,
            normalizedMeta.fileName,
            finalPages
          )
            .then(async (idx) => {
              await persisted;
              return saveStoredSearchIndex(idx);
            })
            .catch(() => false);
          void outlinePromise.then((toc) => {
            if (!controller.signal.aborted) {
              void syncBookToWorker(
                normalizedMeta.id,
                finalPages,
                toc,
                proxy.numPages,
                pageLabelsRef.current,
                true
              );
            }
          });

          // Page vectors for search by meaning: only with the reader's yes to the 2.2 MB model.
          const lm = tinyLmRef.current;
          if (!lm) return;
          const toc = await outlinePromise;
          if (controller.signal.aborted) return;

          const runEmbedding = async () => {
          pendingEmbedRef.current = null;
          if (controller.signal.aborted) return;

          const cachedPageCount = cachedVectors
            ? new Set(cachedVectors.map((v) => v.page)).size
            : 0;
          setLmState((prev) => ({
            ...prev,
            phase: lm.isEncoderReady()
              ? cachedPageCount >= proxy.numPages
                ? "ready"
                : "embedding"
              : "loading",
            downloadPct: lm.isEncoderReady() ? 100 : prev.downloadPct,
            embeddedPages: cachedPageCount,
            totalPages: proxy.numPages,
            error: undefined,
          }));

          try {
            const finalVectors = await lm.embedDocument(
              finalPages,
              toc,
              cachedVectors,
              (embeddedPages, totalPages, vecs) => {
                if (controller.signal.aborted) return;
                vectorsRef.current = vecs;
                setLmState((prev) => ({
                  ...prev,
                  phase: embeddedPages >= totalPages ? "ready" : "embedding",
                  downloadPct: 100,
                  embeddedPages,
                  totalPages,
                }));
              },
              controller.signal,
              {
                priorityPage: normalizedMeta.lastPage,
                onCheckpoint: (vecs) => {
                  afterStored(() => saveStoredVectors(normalizedMeta.id, vecs));
                },
              }
            );
            if (!controller.signal.aborted && finalVectors.length > 0) {
              vectorsRef.current = finalVectors;
              afterStored(() => saveStoredVectors(normalizedMeta.id, finalVectors));
              setLmState((prev) => ({
                ...prev,
                phase: "ready",
                downloadPct: 100,
                embeddedPages: proxy.numPages,
                totalPages: proxy.numPages,
              }));
            }
          } catch {
            // Silent degradation: if offline or the static search model fails to load on GitHub Pages,
            // keep lexical + deterministic intelligence working seamlessly without scary error states.
            if (!controller.signal.aborted) {
              setLmState((prev) => ({
                ...prev,
                phase: "off",
                error: undefined,
              }));
            }
          }
          };

          // Auto-preload lightweight modules (< 30 MB) quietly while the reader reads,
          // with live visible progress in ModuleLoadStrip.
          // Vietnamese docs skip the English-only 2.2 MB semantic model.
          const hasText = finalPages.some((p) => p.text.trim().length >= 24);
          const isViDoc = documentLooksVietnamese(finalPages);
          if (hasText && !isViDoc) {
            pendingEmbedRef.current = () => void runEmbedding();
            if (
              SEARCH_MODEL_BYTES < LIGHTWEIGHT_MODULE_LIMIT_BYTES &&
              getModelConsent("search") !== "no"
            ) {
              const idleTimer = window.setTimeout(() => {
                if (!controller.signal.aborted) pendingEmbedRef.current?.();
              }, 450);
              controller.signal.addEventListener("abort", () => window.clearTimeout(idleTimer), {
                once: true,
              });
            }
          } else {
            pendingEmbedRef.current = null;
          }
          setLmState((prev) => ({
            ...prev,
            phase: "off",
            embeddedPages: 0,
            totalPages: proxy.numPages,
            error: undefined,
          }));

          // Auto-detect scanned/image-only pages and run lightweight local OCR (< 30 MB)
          // starting from the user's current page so scanned books become searchable live.
          const scannedQueue = prioritizeScannedPages(finalPages, normalizedMeta.lastPage, 36);
          if (
            scannedQueue.length > 0 &&
            OCR_ENGINE_BYTES < LIGHTWEIGHT_MODULE_LIMIT_BYTES &&
            ocrClientRef.current &&
            !controller.signal.aborted
          ) {
            const ocrClient = ocrClientRef.current;
            const startOcr = () => {
              if (controller.signal.aborted || activeDocIdRef.current !== normalizedMeta.id) return;
              const ocrCtrl = new AbortController();
              ocrAbortRef.current = ocrCtrl;
              controller.signal.addEventListener("abort", () => ocrCtrl.abort(), { once: true });
              const ocrLang: OcrLangCode = isViDoc || getLang() === "vi" ? "eng+vie" : "eng";

              void ocrClient
                .scanPagesProgressively(proxy, scannedQueue, {
                  lang: ocrLang,
                  signal: ocrCtrl.signal,
                  onPageOcrd: (ocrPage) => {
                    if (ocrCtrl.signal.aborted || activeDocIdRef.current !== normalizedMeta.id) return;
                    const nextPages = [...indexedPagesRef.current];
                    nextPages[ocrPage.page - 1] = ocrPage;
                    indexedPagesRef.current = nextPages;
                    setIndexedPages(nextPages);
                    afterStored(() => saveStoredPageIndex(normalizedMeta.id, nextPages));
                  },
                })
                .then((recoveredCount) => {
                  if (
                    recoveredCount > 0 &&
                    !ocrCtrl.signal.aborted &&
                    !controller.signal.aborted &&
                    !hasText &&
                    !documentLooksVietnamese(indexedPagesRef.current) &&
                    getModelConsent("search") !== "no"
                  ) {
                    // Scanned PDF now has recovered text — upgrade it with 2.2 MB smart search too!
                    pendingEmbedRef.current = () => void runEmbedding();
                    pendingEmbedRef.current();
                  }
                })
                .catch(() => undefined);
            };
            // The OCR engine and its language data come from outside servers: ask first.
            const ocrConsent = getModelConsent("ocr");
            if (ocrConsent === "yes") startOcr();
            else if (ocrConsent === "unset") {
              pendingOcrRef.current = startOcr;
              setOcrOfferPages(scannedQueue.length);
            }
          }
        });
      } catch (err) {
        if (openGen !== openGenRef.current) return;
        setPdfError(later(() => friendlyOpenError(err)));
        setLoadingPdf(false);
        setOpeningInfo(null);
        setDownloadProgress(null);
      }
    },
    [persistMeta, refreshRecentList, showToast]
  );

  // Auto-reopen the last PDF right at the exact page the user left off
  useEffect(() => {
    let active = true;
    async function boot() {
      const genAtStart = openGenRef.current;
      const list = await refreshRecentList();
      if (!active || list.length === 0) return;
      let targetId: string | null = null;
      try {
        targetId = localStorage.getItem(LAST_OPEN_KEY);
      } catch {
        // ignore
      }
      const chosenId =
        targetId && list.some((f) => f.id === targetId) ? targetId : list[0].id;
      const stored = await loadStoredPdfOrNull(chosenId);
      // The reader may have picked a file while this was loading: theirs wins.
      if (active && stored && !userOpenedRef.current && openGenRef.current === genAtStart) {
        await mountPdf(stored.meta, stored.bytes, stored.indexedPages, stored.vectors, false);
      }
    }
    boot();

    return () => {
      active = false;
      indexAbortRef.current?.abort();
      if (proxyRef.current) {
        proxyRef.current.destroy().catch(() => undefined);
      }
    };
  }, [mountPdf, refreshRecentList]);

  // Keyboard shortcuts are registered below action callbacks so they always reference fresh handlers.

  const scheduleMetaSave = useCallback(
    (patch: Partial<StoredPdfMeta>, immediate = false) => {
      const current = activeMetaRef.current;
      if (!current) return;
      const updated: StoredPdfMeta = { ...current, ...patch };
      activeMetaRef.current = updated;
      setActiveMeta(updated);

      if (metaSaveTimerRef.current) {
        window.clearTimeout(metaSaveTimerRef.current);
        metaSaveTimerRef.current = null;
      }

      if (immediate) {
        pendingMetaRef.current = null;
        persistMeta(updated);
        setRecentFiles((prev) =>
          prev.map((f) => (f.id === updated.id ? updated : f))
        );
        return;
      }

      pendingMetaRef.current = updated;
      metaSaveTimerRef.current = window.setTimeout(() => {
        metaSaveTimerRef.current = null;
        pendingMetaRef.current = null;
        persistMeta(updated);
        setRecentFiles((prev) =>
          prev.map((f) => (f.id === updated.id ? updated : f))
        );
      }, 350);
    },
    [persistMeta]
  );

  const handleVisiblePageChange = useCallback(
    (page: number) => {
      setCurrentPage((prev) => {
        if (prev === page) return prev;
        setPageInput(String(page));
        scheduleMetaSave({ lastPage: page });
        return page;
      });
      // Automatically clear one-off landmark/highlight focus ring once the reader scrolls away
      setFocusHighlight((cur) => (cur && Math.abs(page - cur.page) > 2 ? null : cur));
    },
    [scheduleMetaSave]
  );

  const jumpToPage = useCallback(
    (page: number) => {
      if (!pdfProxy) return;
      const clamped = Math.max(1, Math.min(pdfProxy.numPages, page));
      setCurrentPage(clamped);
      setPageInput(String(clamped));
      scheduleMetaSave({ lastPage: clamped });
      viewerRef.current?.scrollToPage(clamped, true);
    },
    [pdfProxy, scheduleMetaSave]
  );

  // Jump while recording origin in Back/Forward reading history stack
  const navigateWithHistory = useCallback(
    (targetPage: number, originOverride?: number) => {
      const from = originOverride ?? currentPage;
      if (Math.abs(targetPage - from) >= 1) {
        setBackStack((prev) => {
          const last = prev[prev.length - 1];
          if (last === from) return prev;
          return [...prev.slice(-24), from];
        });
        setForwardStack([]);
      }
      jumpToPage(targetPage);
    },
    [currentPage, jumpToPage]
  );

  const handleGoBack = useCallback(() => {
    setBackStack((prev) => {
      if (prev.length === 0) return prev;
      const target = prev[prev.length - 1];
      setForwardStack((fwd) => [...fwd.slice(-24), currentPage]);
      jumpToPage(target);
      return prev.slice(0, -1);
    });
  }, [currentPage, jumpToPage]);

  const handleGoForward = useCallback(() => {
    setForwardStack((prev) => {
      if (prev.length === 0) return prev;
      const target = prev[prev.length - 1];
      setBackStack((b) => [...b.slice(-24), currentPage]);
      jumpToPage(target);
      return prev.slice(0, -1);
    });
  }, [currentPage, jumpToPage]);

  // Parse either physical PDF page number ("42") or printed book label ("iv")
  const resolvePageInputToPdfPage = useCallback(
    (raw: string): number | null => {
      if (!pdfProxy) return null;
      return resolvePageInput(raw, pdfProxy.numPages, pageLabelsRef.current);
    },
    [pdfProxy]
  );

  const handleFitWidth = useCallback(() => {
    const fitted = viewerRef.current?.getFitWidthZoom();
    if (!fitted) return;
    setZoom(fitted);
    setAutoFit(true);
    scheduleMetaSave({ zoom: fitted, zoomChosen: false });
  }, [scheduleMetaSave]);

  const handleFitPage = useCallback(() => {
    const fitted = viewerRef.current?.getFitPageZoom();
    if (!fitted) return;
    setZoom(fitted);
    setAutoFit(false);
    scheduleMetaSave({ zoom: fitted, zoomChosen: true });
    showToast(t("Fit whole page"));
  }, [scheduleMetaSave, showToast]);

  const handleToggleSpread = useCallback(() => {
    setTwoPageSpread((prev) => {
      const next = !prev;
      const fitZoom = viewerRef.current?.getFitWidthZoom(next);
      if (next && fitZoom && fitZoom < zoom) {
        setZoom(fitZoom);
        scheduleMetaSave({ zoom: fitZoom });
      }
      showToast(next ? t("Two-page book spread") : t("Single-page view"));
      return next;
    });
  }, [zoom, scheduleMetaSave, showToast]);

  const handleAutoFitZoom = useCallback((fitted: number) => {
    setZoom(fitted);
  }, []);

  const handleWheelZoom = useCallback(
    (delta: number) => {
      setAutoFit(false);
      setZoom((prev) => {
        const next = stepZoom(prev, delta);
        scheduleMetaSave({ zoom: next, zoomChosen: true });
        return next;
      });
    },
    [scheduleMetaSave]
  );

  /** A local or Recent open replaces a link that is still downloading. */
  const stopRunningDownload = useCallback(() => {
    const running = downloadAbortRef.current;
    if (!running) return;
    downloadAbortRef.current = null;
    running.abort();
    setDownloadProgress(null);
  }, []);

  const handleOpenLocalFile = useCallback(
    async (file: File) => {
      if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
        setPdfError(later(() => t("Please choose a valid .pdf, image, .txt, or .md file.")));
        return;
      }
      setUnifiedSession(null);
      userOpenedRef.current = true;
      stopRunningDownload();
      setOpeningInfo({ name: file.name, bytes: file.size });
      setLoadingPdf(true);
      setPdfError(null);
      const startGen = openGenRef.current;
      let bytes: Uint8Array;
      try {
        bytes = new Uint8Array(await file.arrayBuffer());
      } catch (err) {
        // The file was moved or deleted after it was picked, or is too big for this browser.
        if (startGen !== openGenRef.current) return;
        setPdfError(later(() => friendlyOpenError(err)));
        setLoadingPdf(false);
        setOpeningInfo(null);
        return;
      }
      if (startGen !== openGenRef.current) return;
      // Reuse existing record ID if same filename + exact size so reading memory is preserved
      const existing = recentFiles.find(
        (f) => f.fileName === file.name && f.fileSize === file.size
      );
      if (existing) {
        const plan = planLocalReopen(existing, await loadStoredPdfOrNull(existing.id));
        await mountPdf(plan.meta, bytes, plan.indexedPages, plan.vectors, plan.persist);
        return;
      }

      const meta: StoredPdfMeta = {
        id: `pdf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        fileName: file.name,
        fileSize: file.size,
        pageCount: 1,
        lastPage: 1,
        zoom: 1.1,
        pinnedPages: [],
        openedAt: Date.now(),
      };
      await mountPdf(meta, bytes, undefined, undefined, true);
    },
    [recentFiles, mountPdf, stopRunningDownload]
  );

  const handleOpenUnifiedFiles = useCallback(
    async (files: FileList | File[]) => {
      const { pdfs, images, texts } = partitionFiles(files);
      if (pdfs.length > 0) {
        setUnifiedSession(null);
        await handleOpenLocalFile(pdfs[0]);
        return;
      }
      if (images.length > 0) {
        setPdfError(null);
        setUnifiedSession({ kind: "images", files: images, seq: Date.now() });
        return;
      }
      if (texts.length > 0) {
        const file = texts[0];
        try {
          const text = await file.text();
          setPdfError(null);
          setUnifiedSession({
            kind: "text",
            fileName: file.name,
            text,
            isMarkdown: isMarkdownFile(file),
            seq: Date.now(),
          });
        } catch (err) {
          setPdfError(later(() => friendlyOpenError(err)));
        }
        return;
      }
      setPdfError(later(() => t("Please choose a valid .pdf, image, .txt, or .md file.")));
    },
    [handleOpenLocalFile]
  );

  const handleOpenRecent = useCallback(
    async (id: string) => {
      setUnifiedSession(null);
      userOpenedRef.current = true;
      stopRunningDownload();
      const listed = recentFiles.find((f) => f.id === id);
      if (listed) setOpeningInfo({ name: listed.fileName, bytes: listed.fileSize });
      let stored: Awaited<ReturnType<typeof loadStoredPdf>>;
      try {
        stored = await loadStoredPdf(id);
      } catch (err) {
        // The PDF may still be saved: storage just could not be read right now.
        showToast(storageProblemMessage(storageProblemOf(err)), { durationMs: 9000 });
        setOpeningInfo(null);
        return;
      }
      if (!stored) {
        showToast(t("That PDF is no longer saved in this browser. Open the file again to read it."), {
          durationMs: 6000,
        });
        setOpeningInfo(null);
        refreshRecentList();
        return;
      }
      await mountPdf(stored.meta, stored.bytes, stored.indexedPages, stored.vectors, false);
      // Warm or lazily upgrade persisted search index (v1 -> v2) for instant reopen & phrase/table search
      void loadStoredSearchIndex(stored.meta.id).then((existing) => {
        if ((!existing || existing.schemaVersion < 2) && stored.indexedPages && stored.indexedPages.length > 0) {
          void buildSearchIndexInWorker(
            stored.meta.id,
            stored.meta.fileName,
            stored.indexedPages
          )
            .then((idx) => saveStoredSearchIndex(idx))
            .catch(() => false);
        }
      });
    },
    [mountPdf, showToast, refreshRecentList, recentFiles, stopRunningDownload]
  );

  useEffect(() => {
    if (!initialAction || initialActionHandledRef.current) return;
    initialActionHandledRef.current = true;
    if (initialAction.kind === "files") {
      void handleOpenUnifiedFiles(initialAction.files);
    } else if (initialAction.kind === "librarySearch") {
      setLibrarySearchOpen(true);
    } else if (initialAction.kind === "recent") {
      void handleOpenRecent(initialAction.id).then(() => {
        if (initialAction.page && initialAction.page > 0) {
          setCurrentPage(initialAction.page);
        }
        if (initialAction.query) {
          setQuery(initialAction.query);
        }
      });
    }
  }, [initialAction, handleOpenRecent, handleOpenUnifiedFiles]);

  const handleOpenRemoteUrl = async (rawUrl: string, customFileName?: string) => {
    const trimmed = normalizeLinkInput(rawUrl);
    if (!trimmed) return;
    userOpenedRef.current = true;

    // Deduplicate remote URLs so reopening the same book keeps reading position & cached vectors
    const existingByUrl = recentFiles.find((f) => f.sourceUrl === trimmed);
    if (existingByUrl) {
      setShowUrlForm(false);
      setUrlInput("");
      await handleOpenRecent(existingByUrl.id);
      return;
    }

    downloadAbortRef.current?.abort();
    const abortCtrl = new AbortController();
    downloadAbortRef.current = abortCtrl;

    const displayFileName = customFileName || fileNameFromUrl(trimmed);

    setLoadingPdf(true);
    setDownloadProgress({ loaded: 0, total: 0, fileName: displayFileName });
    setPdfError(null);

    try {
      const res = await fetchRemotePdf(trimmed, {
        base: import.meta.env.BASE_URL,
        useProxy: import.meta.env.VITE_PDF_PROXY !== "off",
        signal: abortCtrl.signal,
      });

      let lastUiTick = 0;
      const bytes = await readPdfBody(res, {
        maxBytes: MAX_LINK_PDF_BYTES,
        onProgress: (loaded, total) => {
          const now = performance.now();
          if (now - lastUiTick > 80) {
            lastUiTick = now;
            setDownloadProgress({ loaded, total, fileName: displayFileName });
          }
        },
      });
      // Another PDF was opened while this one downloaded: don't replace it.
      if (downloadAbortRef.current !== abortCtrl) return;
      downloadAbortRef.current = null;
      // Downloaded: from here the "Opening…" screen, whose Cancel works, takes over.
      setDownloadProgress(null);
      setOpeningInfo({ name: displayFileName, bytes: bytes.byteLength });

      const existingByFile = recentFiles.find(
        (f) => f.fileName === displayFileName && f.fileSize === bytes.byteLength
      );
      if (existingByFile) {
        const stored = await loadStoredPdfOrNull(existingByFile.id);
        setShowUrlForm(false);
        setUrlInput("");
        await mountPdf(
          // The Recent list carries no snips: take the saved record's meta when there is one.
          { ...(stored?.meta ?? existingByFile), sourceUrl: trimmed },
          bytes,
          stored?.indexedPages,
          stored?.vectors,
          false
        );
        return;
      }

      const meta: StoredPdfMeta = {
        id: `url-${Date.now()}`,
        fileName: displayFileName,
        fileSize: bytes.byteLength,
        pageCount: 1,
        lastPage: 1,
        zoom: 1.1,
        pinnedPages: [],
        openedAt: Date.now(),
        sourceUrl: trimmed,
      };
      setShowUrlForm(false);
      setUrlInput("");
      await mountPdf(meta, bytes, undefined, undefined, true);
    } catch (err) {
      if ((err as Error)?.name === "AbortError") {
        // Only a Cancel of this download resets the screen; a newer open owns it otherwise.
        if (downloadAbortRef.current === abortCtrl) {
          downloadAbortRef.current = null;
          setLoadingPdf(false);
          setOpeningInfo(null);
          setDownloadProgress(null);
        }
        return;
      }
      setPdfError(err instanceof Error ? err.message : t("Could not load remote PDF."));
      setLoadingPdf(false);
      setOpeningInfo(null);
      setDownloadProgress(null);
    }
  };

  const handleDeleteRecent = async (id: string) => {
    if (activeMetaRef.current?.id === id) {
      // Stop indexing/embedding the deleted PDF so nothing keeps working on, or saving for, it.
      indexAbortRef.current?.abort();
      if (metaSaveTimerRef.current) {
        window.clearTimeout(metaSaveTimerRef.current);
        metaSaveTimerRef.current = null;
      }
      pendingMetaRef.current = null;
    } else {
      flushPendingMetaSave();
    }
    await deleteStoredPdf(id);
    const remaining = await refreshRecentList();
    if (activeMeta?.id === id) {
      if (remaining.length > 0) {
        handleOpenRecent(remaining[0].id);
      } else {
        proxyRef.current?.destroy().catch(() => undefined);
        proxyRef.current = null;
        setPdfProxy(null);
        setActiveMeta(null);
        setOutline([]);
        setIndexedPages([]);
        setMatches([]);
      }
    }
  };

  const togglePinPage = useCallback(
    (page: number) => {
      const current = activeMetaRef.current;
      if (!current) return;
      const exists = current.pinnedPages.includes(page);
      const next = exists
        ? current.pinnedPages.filter((p) => p !== page)
        : [...current.pinnedPages, page].sort((a, b) => a - b);
      scheduleMetaSave({ pinnedPages: next }, true);
      showToast(exists ? t("Unpinned p. {n}", { n: page }) : t("Pinned p. {n}", { n: page }));
    },
    [scheduleMetaSave, showToast]
  );

  const rememberHighlightColor = useCallback((color: HighlightColor) => {
    setLastHighlightColor(color);
    try {
      localStorage.setItem(HIGHLIGHT_COLOR_KEY, color);
    } catch {
      // ignore
    }
  }, []);

  // Persistent 4-color highlights & study notes CRUD (saved immediately to IndexedDB with Undo)
  const handleAddHighlight = useCallback(
    (page: number, rawText: string, color: HighlightColor, endPage?: number) => {
      const current = activeMetaRef.current;
      // Same cap as the selection bar: a selection it accepts must be saved whole, not cut at 600.
      const clean = rawText.replace(/\s+/g, " ").trim().slice(0, SELECTION_MAX_CHARS);
      if (!current || clean.length < 2) return;
      rememberHighlightColor(color);
      const prev = current.highlights || [];
      const existingIdx = prev.findIndex(
        (h) => h.page === page && h.text.toLowerCase() === clean.toLowerCase()
      );
      let next: SavedHighlight[];
      if (existingIdx !== -1) {
        next = prev.map((h, idx) =>
          idx === existingIdx ? { ...h, color, createdAt: Date.now() } : h
        );
      } else {
        const entry: SavedHighlight = {
          id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          page,
          // A selection that runs onto the next page keeps its last page, so a page-range export finds it.
          ...(endPage && endPage > page ? { endPage } : {}),
          text: clean,
          color,
          createdAt: Date.now(),
        };
        next = [entry, ...prev];
      }
      scheduleMetaSave({ highlights: next }, true);
      showToast(t("Highlighted on p. {n}", { n: page }));
    },
    [rememberHighlightColor, scheduleMetaSave, showToast]
  );

  // Reset split pane & snip mode cleanly whenever the user switches or closes documents
  const activeDocId = activeMeta?.id ?? null;
  useEffect(() => {
    setSnipMode(false);
    setSplitOpen(false);
    setSplitTab("page");
    if (activeMetaRef.current) {
      setSplitPage(activeMetaRef.current.lastPage || 1);
    }
  }, [activeDocId]);

  const handleToggleSplitView = useCallback(() => {
    if (!pdfProxy) return;
    setSplitOpen((wasOpen) => {
      if (!wasOpen) {
        setSplitPage(currentPage);
        setSplitTab("page");
        return true;
      }
      return false;
    });
  }, [pdfProxy, currentPage]);

  const handleOpenSplitPage = useCallback(
    (page: number) => {
      if (!pdfProxy) return;
      const clamped = Math.max(1, Math.min(pdfProxy.numPages, page));
      setSplitPage(clamped);
      setSplitTab("page");
      setSplitOpen(true);
    },
    [pdfProxy]
  );

  const handleToggleSnipMode = useCallback(() => {
    if (!pdfProxy) return;
    setSnipMode((v) => !v);
  }, [pdfProxy]);

  const handleCaptureSnip = useCallback(
    (page: number, dataUrl: string, width: number, height: number) => {
      const current = activeMetaRef.current;
      if (!current) return;
      const prev = current.snips || [];
      if (prev.length >= MAX_SNIPS_PER_DOC) {
        setSnipMode(false);
        showToast(t("Maximum {n} snips saved for this PDF. Delete an old snip first.", { n: MAX_SNIPS_PER_DOC }));
        return;
      }
      const countOnPage = prev.filter((s) => s.page === page).length + 1;
      const entry: SavedSnip = {
        id: `snip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        page,
        label: defaultSnipLabel(page, countOnPage, pageLabels[page - 1]),
        dataUrl,
        width,
        height,
        pinned: prev.filter((s) => s.pinned).length === 0,
        createdAt: Date.now(),
      };
      const next = [entry, ...prev];
      scheduleMetaSave({ snips: next }, true);
      setSnipMode(false);
      setSplitOpen(true);
      setSplitTab("snips");
      showToast(t("Saved snip from p. {n}", { n: page }));
    },
    [pageLabels, scheduleMetaSave, showToast]
  );

  const handleRenameSnip = useCallback(
    (id: string, label: string) => {
      const current = activeMetaRef.current;
      if (!current) return;
      const trimmed = label.trim().slice(0, 140);
      if (!trimmed) return;
      const next = (current.snips || []).map((s) => (s.id === id ? { ...s, label: trimmed } : s));
      scheduleMetaSave({ snips: next }, true);
    },
    [scheduleMetaSave]
  );

  const handleTogglePinSnip = useCallback(
    (id: string) => {
      const current = activeMetaRef.current;
      if (!current) return;
      const next = (current.snips || []).map((s) =>
        s.id === id ? { ...s, pinned: !s.pinned } : s
      );
      scheduleMetaSave({ snips: next }, true);
    },
    [scheduleMetaSave]
  );

  const handleSaveSnipLatex = useCallback(
    (id: string, latex: string) => {
      const current = activeMetaRef.current;
      if (!current) return;
      const next = (current.snips || []).map((s) => (s.id === id ? { ...s, latex } : s));
      scheduleMetaSave({ snips: next }, true);
    },
    [scheduleMetaSave]
  );

  const handleDeleteSnip = useCallback(
    (id: string) => {
      const current = activeMetaRef.current;
      if (!current) return;
      const next = (current.snips || []).filter((s) => s.id !== id);
      scheduleMetaSave({ snips: next }, true);
      showToast(t("Deleted snip"));
    },
    [scheduleMetaSave, showToast]
  );

  const handleRecolorHighlight = useCallback(
    (id: string, color: HighlightColor) => {
      const current = activeMetaRef.current;
      if (!current) return;
      rememberHighlightColor(color);
      const next = (current.highlights || []).map((h) =>
        h.id === id ? { ...h, color } : h
      );
      scheduleMetaSave({ highlights: next }, true);
    },
    [rememberHighlightColor, scheduleMetaSave]
  );

  const handleUpdateHighlightNote = useCallback(
    (id: string, note: string) => {
      const current = activeMetaRef.current;
      if (!current) return;
      const trimmed = note.trim();
      const next = (current.highlights || []).map((h) =>
        h.id === id ? { ...h, note: trimmed || undefined } : h
      );
      scheduleMetaSave({ highlights: next }, true);
    },
    [scheduleMetaSave]
  );

  const handleDeleteHighlight = useCallback(
    (id: string) => {
      const current = activeMetaRef.current;
      if (!current) return;
      const removed = (current.highlights || []).find((h) => h.id === id);
      if (!removed) return;
      const next = (current.highlights || []).filter((h) => h.id !== id);
      scheduleMetaSave({ highlights: next }, true);
      showToast(t("Highlight removed"), {
        undoLabel: t("Undo"),
        onUndo: () => {
          const latest = activeMetaRef.current;
          if (!latest || latest.id !== current.id) return;
          if ((latest.highlights || []).some((h) => h.id === removed.id)) return;
          scheduleMetaSave({ highlights: [removed, ...(latest.highlights || [])] }, true);
        },
      });
    },
    [scheduleMetaSave, showToast]
  );

  const handleAddNote = useCallback(
    (page: number, content: string, source: "user" | "lm" = "user") => {
      const current = activeMetaRef.current;
      const clean = content.trim();
      if (!current || !clean) return;
      const now = Date.now();
      const entry: PageNote = {
        id: `note-${now}-${Math.random().toString(36).slice(2, 6)}`,
        page,
        content: clean,
        source,
        createdAt: now,
        updatedAt: now,
      };
      scheduleMetaSave({ notes: [entry, ...(current.notes || [])] }, true);
      showToast(t("Saved note on p. {n}", { n: page }));
    },
    [scheduleMetaSave, showToast]
  );

  const handleUpdateNote = useCallback(
    (id: string, content: string) => {
      const current = activeMetaRef.current;
      const clean = content.trim();
      if (!current || !clean) return;
      const next = (current.notes || []).map((n) =>
        n.id === id ? { ...n, content: clean, updatedAt: Date.now() } : n
      );
      scheduleMetaSave({ notes: next }, true);
    },
    [scheduleMetaSave]
  );

  const handleDeleteNote = useCallback(
    (id: string) => {
      const current = activeMetaRef.current;
      if (!current) return;
      const removed = (current.notes || []).find((n) => n.id === id);
      if (!removed) return;
      const next = (current.notes || []).filter((n) => n.id !== id);
      scheduleMetaSave({ notes: next }, true);
      showToast(t("Note deleted"), {
        undoLabel: t("Undo"),
        onUndo: () => {
          const latest = activeMetaRef.current;
          if (!latest || latest.id !== current.id) return;
          if ((latest.notes || []).some((n) => n.id === removed.id)) return;
          scheduleMetaSave({ notes: [removed, ...(latest.notes || [])] }, true);
        },
      });
    },
    [scheduleMetaSave, showToast]
  );

  const handleOpenNoteComposer = useCallback((page: number, prefill?: string) => {
    setSidebarOpen(true);
    setNoteDraftRequest({
      seq: ++noteDraftSeqRef.current,
      page,
      prefill,
    });
  }, []);

  const handleEditHighlightNote = useCallback((highlightId: string) => {
    setSidebarOpen(true);
    setHighlightNoteRequest({
      seq: ++highlightNoteSeqRef.current,
      highlightId,
    });
  }, []);

  const handleJumpToHighlight = useCallback(
    (page: number, text: string, highlightId?: string) => {
      setFocusHighlight({ page, phrase: text, highlightId });
      setHighlightSeq((s) => s + 1);
      if (Math.abs(page - currentPage) >= 2) {
        navigateWithHistory(page);
      } else {
        jumpToPage(page);
      }
    },
    [currentPage, navigateWithHistory, jumpToPage]
  );

  useEffect(() => {
    applyUiScaleToDocument(uiScale);
  }, [uiScale]);

  const handleChangeUiScale = useCallback((nextScale: UiFontScale) => {
    setUiScale(nextScale);
    saveUiScale(nextScale);
    applyUiScaleToDocument(nextScale);
  }, []);

  const getIndexedPageOrExtract = useCallback(
    async (pageNum: number): Promise<IndexedPage | null> => {
      const cached = indexedPagesRef.current[pageNum - 1];
      if (cached && cached.text.trim().length > 0) return cached;
      if (!pdfProxy) return null;
      try {
        const extracted = await extractIndexedPage(pdfProxy, pageNum);
        // Another PDF was opened meanwhile: this page belongs to the old one.
        if (proxyRef.current !== pdfProxy) return null;
        indexedPagesRef.current[pageNum - 1] = extracted;
        return extracted;
      } catch {
        return null;
      }
    },
    [pdfProxy]
  );

  const startStreamingBrief = useCallback(
    async (
      promptText: string,
      pageNum: number,
      mode: "flip" | "explain" | "definition" | "followup",
      selectedText: string | null = null,
      anchorPhrase?: string,
      forceAi = false
    ) => {
      const lm = tinyLmRef.current;
      if (!lm) return;
      lastGenParamsRef.current = { promptText, pageNum, mode, selectedText, anchorPhrase };
      const myGenSeq = ++genSeqRef.current;
      lm.stopGeneration();
      setStreamText("");
      setGenError(null);
      setExplainAsk(false);

      const pageObj = await getIndexedPageOrExtract(pageNum);
      if (myGenSeq !== genSeqRef.current) return;
      setLensPageIsVietnamese(Boolean(pageObj && looksVietnamese(pageObj.text)));
      if (!pageObj || !pageObj.text.trim()) {
        setMicroBrief(null);
        setIsStreaming(false);
        setGenDownloadPct(null);
        setGenError(later(() => t("This page has no selectable text (it may be a scanned image).")));
        return;
      }

      // Compute an instant (<6ms) zero-download Micro-Brain brief (TextRank takeaways, earlier-page
      // prerequisites, quiz flashcards, selection breakdown, or follow-up QA) so readers never wait.
      const scorer = lm.getSemanticScorer();
      let instant: MicroBrief | null = null;
      if (mode === "explain") {
        instant = selectedText
          ? explainSelectionInstantly(
              selectedText,
              pageObj,
              indexedPagesRef.current,
              outlineRef.current,
              scorer
            )
          : synthesizePageBrief(pageObj, indexedPagesRef.current, outlineRef.current, scorer);
      } else if (mode === "followup") {
        const semHints = lm.getTopSemanticPages(promptText, vectorsRef.current, 10);
        instant = answerQuestionInstantly(
          promptText,
          pageObj,
          indexedPagesRef.current,
          outlineRef.current,
          scorer,
          {
            previousQuestion: lastFollowUpQuestionRef.current,
            previousQuestions: followUpHistoryRef.current,
            semanticPageHints: semHints,
            allowBookFallback: true,
          }
        );
        lastFollowUpQuestionRef.current = promptText;
        followUpHistoryRef.current = [...followUpHistoryRef.current.slice(-2), promptText];
        if (!instant && !forceAi) {
          const closestPages = collectClosestCandidatePages(
            promptText,
            indexedPagesRef.current,
            outlineRef.current,
            semHints,
            pageLabelsRef.current,
            3
          );
          instant = {
            kind: "followup",
            headline: t(
              "This PDF does not appear to contain enough information to answer that question."
            ),
            bullets: [],
            prerequisites: [],
            quizCards: [],
            scope: "book",
            insufficientEvidence: true,
            ...(closestPages.length > 0 ? { closestPages } : {}),
          };
        }
      }
      setMicroBrief(instant);

      // Deterministic-first: when an instant zero-token Micro-Brain brief or extractive
      // definition already answered the user, skip the 147 MB generator unless they explicitly
      // tapped "Rewrite with AI" (forceAi).
      if (!forceAi && (instant || mode === "definition")) {
        setIsStreaming(false);
        setGenDownloadPct(null);
        return;
      }

      // Never block the reader with a 147 MB download prompt unless generative inference is needed.
      if (!lm.isGeneratorReady() && getModelConsent("explain") !== "yes") {
        setIsStreaming(false);
        setGenDownloadPct(null);
        if (forceAi || (!instant && mode !== "definition")) {
          setExplainAsk(true);
        }
        return;
      }

      setIsStreaming(true);
      if (!lm.isGeneratorReady()) {
        setGenDownloadPct((prev) => (prev === null ? 0 : prev));
      }

      try {
        const onToken = (full: string) => {
          if (myGenSeq !== genSeqRef.current) return;
          setGenDownloadPct(null);
          setStreamText(full);
        };
        let finalText: string;
        if (mode === "explain") {
          finalText = await lm.streamExplain(pageObj, selectedText, onToken, indexedPagesRef.current);
        } else if (mode === "followup") {
          finalText = await lm.streamFollowUp(
            promptText,
            pageObj,
            anchorPhrase,
            onToken,
            indexedPagesRef.current
          );
        } else {
          finalText = await lm.streamFlipBrief(
            promptText,
            pageObj,
            onToken,
            anchorPhrase,
            indexedPagesRef.current
          );
        }
        if (myGenSeq === genSeqRef.current && finalText) setStreamText(trimToSentence(finalText));
      } catch (err) {
        if (myGenSeq === genSeqRef.current) {
          setGenError(later(() => friendlyModelError(err)));
        }
      } finally {
        if (myGenSeq === genSeqRef.current) {
          setIsStreaming(false);
          setGenDownloadPct(null);
        }
      }
    },
    [getIndexedPageOrExtract]
  );

  const handleAcceptExplainModel = useCallback(() => {
    setModelConsent("explain", "yes");
    setExplainAsk(false);
    const last = lastGenParamsRef.current;
    if (last) {
      startStreamingBrief(
        last.promptText,
        last.pageNum,
        last.mode,
        last.selectedText,
        last.anchorPhrase,
        true
      );
    }
  }, [startStreamingBrief]);

  const handleDeclineExplainModel = useCallback(() => {
    setExplainAsk(false);
  }, []);

  const handleRequestAiRewrite = useCallback(() => {
    const last = lastGenParamsRef.current;
    if (last && last.pageNum === lensTargetPage && (lensMode === "explain" || last.mode === "followup")) {
      startStreamingBrief(
        last.promptText,
        last.pageNum,
        last.mode,
        last.selectedText,
        last.anchorPhrase,
        true
      );
      return;
    }
    if (!lensTargetPage) return;
    const activeAnchor = matches[activeMatchIdx]?.highlight;
    startStreamingBrief(
      lensPromptLabel || lastSearchedQuery,
      lensTargetPage,
      lensMode === "explain" ? "explain" : "flip",
      null,
      activeAnchor,
      true
    );
  }, [lensTargetPage, lensMode, lensPromptLabel, lastSearchedQuery, matches, activeMatchIdx, startStreamingBrief]);

  const maybeWarmupSearchModel = useCallback(() => {
    if (
      getModelConsent("search") === "yes" &&
      pendingEmbedRef.current &&
      !documentLooksVietnamese(indexedPagesRef.current)
    ) {
      pendingEmbedRef.current();
    }
  }, []);

  useEffect(() => {
    if (searchFocused || sidebarOpen || lensOpen) {
      maybeWarmupSearchModel();
    }
  }, [searchFocused, sidebarOpen, lensOpen, maybeWarmupSearchModel]);

  const handleAcceptSearchModel = useCallback(() => {
    setModelConsent("search", "yes");
    setSearchConsent("yes");
    setSearchOfferVisible(false);
    if (lastSearchedQuery && matches.length === 0 && lensOpen) {
      waitingForIndexRef.current = lastSearchedQuery;
      waitingReasonRef.current = "model";
      setSearchError(later(() =>
        t("Still preparing smart search for this PDF. Your results will appear automatically.")
      ));
    }
    pendingEmbedRef.current?.();
  }, [lastSearchedQuery, matches.length, lensOpen]);

  const handleDeclineSearchModel = useCallback(() => {
    setModelConsent("search", "no");
    setSearchConsent("no");
    setSearchOfferVisible(false);
  }, []);

  const handleRetryGen = useCallback(() => {
    const last = lastGenParamsRef.current;
    if (!last) return;
    startStreamingBrief(
      last.promptText,
      last.pageNum,
      last.mode,
      last.selectedText,
      last.anchorPhrase,
      true
    );
  }, [startStreamingBrief]);

  const selectMatchIndex = useCallback(
    (idx: number) => {
      if (matches.length === 0) return;
      const wrapped = (idx + matches.length) % matches.length;
      const chosen = matches[wrapped];
      setActiveMatchIdx(wrapped);
      setHighlightSeq((s) => s + 1);
      setLensTargetPage(chosen.page);
      jumpToPage(chosen.page);
      if (lensMode === "flip") {
        genSeqRef.current++;
        tinyLmRef.current?.stopGeneration();
        setMicroBrief(null);
        setStreamText("");
        setIsStreaming(false);
        return;
      }
      startStreamingBrief(
        lensMode === "definition" && definitionTermRef.current
          ? lensQuestion("definition", definitionTermRef.current)
          : lensPromptLabel || lastSearchedQuery,
        chosen.page,
        lensMode,
        null,
        chosen.highlight
      );
    },
    [matches, jumpToPage, startStreamingBrief, lensPromptLabel, lastSearchedQuery, lensMode]
  );

  const waitingForIndexRef = useRef<string | null>(null);
  /** Closing or clearing a search drops the search that waits for indexing and any answer still being written. */
  const cancelPendingSearch = () => {
    waitingForIndexRef.current = null;
    searchAbortRef.current?.abort();
    searchAbortRef.current = null;
    genSeqRef.current++;
    tinyLmRef.current?.stopGeneration();
  };
  const waitingReasonRef = useRef<PendingSearchReason>("indexing");

  const recordRecentQuery = useCallback((q: string) => {
    const clean = q.trim();
    if (clean.length < 2) return;
    setRecentQueries((prev) => {
      const next = [clean, ...prev.filter((item) => item.toLowerCase() !== clean.toLowerCase())].slice(
        0,
        6
      );
      const docId = activeMetaRef.current?.id;
      try {
        if (docId) localStorage.setItem(recentQueriesKey(docId), JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  // Describe-to-flip search: keywords, plus the static search model once the reader downloads it
  const runNeuralLocate = useCallback(
    async (cleanQuery: string) => {
      if (!pdfProxy) return;
      const lm = tinyLmRef.current;
      const seq = ++searchSeqRef.current;
      searchAbortRef.current?.abort();
      const searchController = new AbortController();
      searchAbortRef.current = searchController;
      const originPage = currentPage;
      setSearching(true);
      setSearchFocused(false);
      setFocusHighlight(null);
      setBetterMatch(null);
      partialSearchRef.current = null;
      setLastSearchedQuery(cleanQuery);
      recordRecentQuery(cleanQuery);
      // The meaning model reads English, so a Vietnamese document gains nothing from the download.
      if (searchConsent === "unset" && pendingEmbedRef.current && !documentLooksVietnamese(indexedPagesRef.current)) {
        setSearchOfferVisible(true);
      }

      try {
        // A query that is one quoted phrase is an exact find: every page with those exact words,
        // in reading order, starting from the page being read.
        const phrase = quotedPhrase(cleanQuery);
        if (phrase) {
          const exact = exactFind(indexedPagesRef.current, phrase, originPage);
          if (exact.matches.length > 0) {
            const startPage = exact.matches[exact.startIndex].page;
            const stillReading =
              indexedProgress.total > 0 && indexedProgress.done < indexedProgress.total
                ? " " + t("(pages 1–{n} read so far)", { n: indexedProgress.done })
                : "";
            waitingForIndexRef.current = null;
            setSearchError(null);
            setMatches(exact.matches);
            setActiveMatchIdx(exact.startIndex);
            setHighlightSeq((s) => s + 1);
            navigateWithHistory(startPage, originPage);
            genSeqRef.current++;
            lm?.stopGeneration();
            setStreamText("");
            setGenError(null);
            setExplainAsk(false);
            setIsStreaming(false);
            setLensMode("flip");
            setLensPromptLabel(exactFindLabel(exact) + stillReading);
            setLensTargetPage(startPage);
            setLensOpen(true);
            return;
          }
        }

        // Unified document-reference resolution: explicit ("Table 1", "Figure 2"),
        // relative ("the previous equation", "this table"), and ordinal ("the second experiment")
        // resolve directly from the main top search bar with structured tables and history jump-back.
        const activePageObj = indexedPagesRef.current[originPage - 1];
        if (!isPageJumpQuery(cleanQuery, pageLabelsRef.current) && indexedPagesRef.current.length > 0) {
          const refBrief = resolveDocumentReference(
            cleanQuery,
            activePageObj,
            indexedPagesRef.current,
            outlineRef.current,
            lm?.getSemanticScorer()
          );
          if (refBrief) {
            const targetP =
              refBrief.tables?.[0]?.page ?? refBrief.bullets[0]?.page ?? originPage;
            const refMatch: PageMatch = {
              page: targetP,
              score: 1,
              reason: refBrief.headline,
              highlight:
                refBrief.bullets[0]?.highlight || refBrief.tables?.[0]?.caption || "",
              role: refBrief.tables?.length
                ? "table"
                : refBrief.bullets[0]?.role,
              section: refBrief.bullets[0]?.section,
            };
            waitingForIndexRef.current = null;
            lastFollowUpQuestionRef.current = cleanQuery;
            followUpHistoryRef.current = [...followUpHistoryRef.current.slice(-2), cleanQuery];
            setSearchError(null);
            setMatches([refMatch]);
            setActiveMatchIdx(0);
            setHighlightSeq((s) => s + 1);
            navigateWithHistory(targetP, originPage);
            genSeqRef.current++;
            lm?.stopGeneration();
            setMicroBrief(refBrief);
            setStreamText("");
            setGenError(null);
            setExplainAsk(false);
            setIsStreaming(false);
            setLensMode("flip");
            setLensPromptLabel(cleanQuery);
            setLensTargetPage(targetP);
            setLensOpen(true);
            return;
          }
        }

        if (!isPageJumpQuery(cleanQuery, pageLabelsRef.current)) {
          maybeWarmupSearchModel();
          await ensureVectorsLoaded();

          // On-demand O(log N) monotonic binary-search zone probe:
          // When a query targets a section, appendix, glossary, or index entry inside an
          // unindexed structural zone of a large PDF, binary search converges in ~6-10 single-page
          // reads instead of linearly scanning 140+ pages.
          if (
            indexedPagesRef.current.length === pdfProxy.numPages &&
            indexedProgress.total > 0 &&
            indexedProgress.done < indexedProgress.total
          ) {
            const zoneIntent = classifyQueryZoneIntent(cleanQuery);
            if (zoneIntent.locators.length > 0) {
              const zoneGraph = buildDocumentZoneGraph(
                outlineRef.current,
                pageLabelsRef.current,
                pdfProxy.numPages,
                indexedPagesRef.current
              );
              const candidateZones = selectZonesToProbe(zoneGraph, zoneIntent);
              for (const { zone, locator } of candidateZones) {
                if (searchController.signal.aborted || proxyRef.current !== pdfProxy) break;
                let hasMissing = false;
                for (let p = zone.startPage; p <= zone.endPage; p++) {
                  if (!isPageExtracted(indexedPagesRef.current[p - 1])) {
                    hasMissing = true;
                    break;
                  }
                }
                if (!hasMissing) continue;
                const probeRes = await probeZoneWithBinarySearch({
                  zone,
                  locator,
                  signal: searchController.signal,
                  isPageReady: (p) => isPageExtracted(indexedPagesRef.current[p - 1]),
                  getPage: async (p) => {
                    const existing = indexedPagesRef.current[p - 1];
                    if (isPageExtracted(existing)) return existing;
                    try {
                      const extracted = await extractIndexedPage(pdfProxy, p);
                      if (proxyRef.current !== pdfProxy) return null;
                      const readyPage = { ...extracted, extracted: true };
                      if (indexedPagesRef.current[p - 1]) {
                        indexedPagesRef.current[p - 1] = readyPage;
                      }
                      return readyPage;
                    } catch {
                      return null;
                    }
                  },
                });
                if (probeRes.converged) break;
              }
            }
          }
        }

        const found = lm
          ? await lm.searchHybrid(
              cleanQuery,
              indexedPagesRef.current,
              outlineRef.current,
              pdfProxy.numPages,
              vectorsRef.current,
              { pageLabels: pageLabelsRef.current, signal: searchController.signal }
            )
          : [];

        if (seq !== searchSeqRef.current || searchController.signal.aborted) return;

        if (found.length === 0) {
          const sampleCount = Math.min(indexedPagesRef.current.length, 25);
          const totalSampleChars = indexedPagesRef.current
            .slice(0, sampleCount)
            .reduce((sum, p) => sum + (p?.text.trim().length || 0), 0);
          const looksScanned = sampleCount >= 3 && totalSampleChars < sampleCount * 6;
          const stillIndexing =
            indexedProgress.total > 0 && indexedProgress.done < indexedProgress.total;

          // Before giving up on a conversational or pronoun follow-up typed into the main bar,
          // let Micro-Brain check prior context + native tables across the whole document.
          if (
            !stillIndexing &&
            !looksScanned &&
            activePageObj &&
            indexedPagesRef.current.length > 0
          ) {
            const semHints = lm?.getTopSemanticPages(cleanQuery, vectorsRef.current, 10) ?? [];
            const instantFallback = answerQuestionInstantly(
              cleanQuery,
              activePageObj,
              indexedPagesRef.current,
              outlineRef.current,
              lm?.getSemanticScorer(),
              {
                previousQuestion: lastFollowUpQuestionRef.current,
                previousQuestions: followUpHistoryRef.current,
                semanticPageHints: semHints,
                allowBookFallback: true,
              }
            );
            if (instantFallback) {
              const targetP =
                instantFallback.directFact?.page ??
                instantFallback.reasoningChain?.hops[0]?.page ??
                instantFallback.tables?.[0]?.page ??
                instantFallback.bullets[0]?.page ??
                originPage;
              const fbMatch: PageMatch = {
                page: targetP,
                score: 1,
                reason: instantFallback.headline,
                highlight:
                  instantFallback.directFact?.highlight ||
                  instantFallback.bullets[0]?.highlight ||
                  instantFallback.tables?.[0]?.caption ||
                  "",
                role: instantFallback.tables?.length
                  ? "table"
                  : instantFallback.bullets[0]?.role,
                section:
                  instantFallback.directFact?.section || instantFallback.bullets[0]?.section,
              };
              waitingForIndexRef.current = null;
              lastFollowUpQuestionRef.current = cleanQuery;
              followUpHistoryRef.current = [...followUpHistoryRef.current.slice(-2), cleanQuery];
              setSearchError(null);
              setMatches([fbMatch]);
              setActiveMatchIdx(0);
              setHighlightSeq((s) => s + 1);
              navigateWithHistory(targetP, originPage);
              genSeqRef.current++;
              lm?.stopGeneration();
              setMicroBrief(instantFallback);
              setStreamText("");
              setGenError(null);
              setExplainAsk(false);
              setIsStreaming(false);
              setLensMode("flip");
              setLensPromptLabel(cleanQuery);
              setLensTargetPage(targetP);
              setLensOpen(true);
              return;
            }
          }

          setMatches([]);
          setMicroBrief(null);
          setLensOpen(true);
          setLensMode("flip");
          setLensPromptLabel(cleanQuery);
          setLensTargetPage(null);
          setStreamText("");

          if (stillIndexing) {
            waitingForIndexRef.current = cleanQuery;
            waitingReasonRef.current = "indexing";
            setSearchError(later(() =>
              t("Not found in pages 1–{done} yet. Still reading the PDF ({done}/{total}), and search will run again when it's done.", { done: indexedProgress.done, total: indexedProgress.total })
            ));
          } else if (looksScanned) {
            waitingForIndexRef.current = null;
            setSearchError(later(() =>
              t("This PDF looks like scanned pictures of pages, so it has no text to search. Search works on PDFs whose text you can select.")
            ));
          } else if (lmState.phase === "loading" || lmState.phase === "embedding") {
            waitingForIndexRef.current = cleanQuery;
            waitingReasonRef.current = "model";
            setSearchError(later(() =>
              t("Still preparing smart search for this PDF. Your results will appear automatically.")
            ));
          } else {
            waitingForIndexRef.current = null;
            setSearchError(later(() =>
              t("No page matched. Try fewer words, or a word that appears on the page, like a heading or a key term.")
            ));
          }
          return;
        }

        waitingForIndexRef.current = null;
        setSearchError(null);
        setMatches(found);
        setActiveMatchIdx(0);
        setHighlightSeq((s) => s + 1);
        const topPage = found[0].page;
        navigateWithHistory(topPage, originPage);

        // Pure numeric/label jumps ("page 42", "A75", "page iv") jump cleanly without an answer card
        const isPureNumberJump = isPageJumpQuery(cleanQuery, pageLabelsRef.current);
        if (isPureNumberJump) {
          setLensOpen(false);
          return;
        }

        if (indexedProgress.total > 0 && indexedProgress.done < indexedProgress.total) {
          partialSearchRef.current = {
            query: cleanQuery,
            topPage: found[0].page,
            topScore: found[0].score,
          };
        }

        // No AI summary per search: the instant cited answer shows, and Rewrite with AI is one tap away.
        genSeqRef.current++;
        lm?.stopGeneration();
        setMicroBrief(null);
        setStreamText("");
        setGenError(null);
        setExplainAsk(false);
        setIsStreaming(false);
        setLensMode("flip");
        setLensPromptLabel(cleanQuery);
        setLensTargetPage(topPage);
        setLensOpen(true);
      } finally {
        if (seq === searchSeqRef.current) {
          setSearching(false);
        }
      }
    },
    [
      pdfProxy,
      currentPage,
      indexedProgress.done,
      indexedProgress.total,
      lmState.phase,
      navigateWithHistory,
      recordRecentQuery,
      searchConsent,
      maybeWarmupSearchModel,
      ensureVectorsLoaded,
    ]
  );

  const handleExplainPageOrSelection = useCallback(
    (pageNum: number, selectedText: string | null = null) => {
      if (!pdfProxy) return;
      maybeWarmupSearchModel();
      setSearchError(null);
      setMatches([]);
      setLensMode("explain");
      setLensTargetPage(pageNum);
      setLensPromptLabel(
        selectedText
          ? selectedText.length > 52
            ? selectedText.slice(0, 49) + "…"
            : selectedText
          : t("Summarize page {n}", { n: pageNum })
      );
      setLensOpen(true);
      startStreamingBrief("", pageNum, "explain", selectedText);
    },
    [pdfProxy, startStreamingBrief, maybeWarmupSearchModel]
  );

  const handleFindDefinition = useCallback(
    async (originPage: number, selectedText: string) => {
      if (!pdfProxy || !tinyLmRef.current) return;
      maybeWarmupSearchModel();
      const seq = ++searchSeqRef.current;
      searchAbortRef.current?.abort();
      const searchController = new AbortController();
      searchAbortRef.current = searchController;
      setSearching(true);
      setSearchError(null);
      const conceptQuery = definitionQuery(selectedText);
      try {
        await ensureVectorsLoaded();
        const found = await tinyLmRef.current.searchHybrid(
          conceptQuery,
          indexedPagesRef.current,
          outlineRef.current,
          pdfProxy.numPages,
          vectorsRef.current,
          { preferEarlierPages: true, excludePage: originPage, signal: searchController.signal }
        );
        if (seq !== searchSeqRef.current || searchController.signal.aborted) return;
        if (found.length === 0) {
          handleExplainPageOrSelection(originPage, selectedText);
          return;
        }
        setMatches(found);
        setActiveMatchIdx(0);
        setLensMode("definition");
        definitionTermRef.current = selectedText;
        setLensPromptLabel(
          selectedText.length > 48 ? selectedText.slice(0, 45) + "…" : selectedText
        );
        setLensTargetPage(found[0].page);
        setLensOpen(true);
        navigateWithHistory(found[0].page, originPage);
        startStreamingBrief(
          lensQuestion("definition", selectedText),
          found[0].page,
          "definition",
          null,
          found[0].highlight
        );
      } finally {
        if (seq === searchSeqRef.current) setSearching(false);
      }
    },
    [pdfProxy, navigateWithHistory, startStreamingBrief, handleExplainPageOrSelection, maybeWarmupSearchModel]
  );

  const handleAskFollowUp = useCallback(
    (question: string) => {
      if (!pdfProxy) return;
      const target = lensTargetPage ?? currentPage;
      const activeAnchor = matches[activeMatchIdx]?.highlight;
      setLensPromptLabel(question);
      setLensTargetPage(target);
      setLensOpen(true);
      startStreamingBrief(question, target, "followup", null, activeAnchor);
    },
    [pdfProxy, lensTargetPage, currentPage, matches, activeMatchIdx, startStreamingBrief]
  );

  // Auto-reset 2-tap inline remove confirmation on the start screen
  useEffect(() => {
    if (!confirmStartDeleteId) return;
    const timer = window.setTimeout(() => setConfirmStartDeleteId(null), 3200);
    return () => window.clearTimeout(timer);
  }, [confirmStartDeleteId]);

  // Debounce live type-ahead preview in the search bar (150ms, zero scroll hijack)
  useEffect(() => {
    const trimmed = query.trim();
    setActiveDropdownIdx(-1);
    if (trimmed.length < 2) {
      setDebouncedQuery("");
      return;
    }
    const timer = window.setTimeout(() => setDebouncedQuery(trimmed), 150);
    return () => window.clearTimeout(timer);
  }, [query]);

  // Global Paste-to-Open: paste a PDF file or https:// PDF link anywhere outside text inputs
  const handleOpenRemoteUrlRef = useRef(handleOpenRemoteUrl);
  handleOpenRemoteUrlRef.current = handleOpenRemoteUrl;
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (isTypingTarget(target) || shortcutsOpen || exportOpen || passwordAsk) return;
      const items = e.clipboardData?.files;
      if (items && items.length > 0) {
        const { pdfs, images, texts } = partitionFiles(items);
        if (pdfs.length > 0) {
          e.preventDefault();
          void handleOpenLocalFile(pdfs[0]);
          return;
        }
        if (images.length > 0) {
          e.preventDefault();
          setUnifiedSession({ kind: "images", files: images, seq: Date.now() });
          return;
        }
        if (texts.length > 0) {
          e.preventDefault();
          void texts[0].text().then((content) => {
            setUnifiedSession({
              kind: "text",
              fileName: texts[0].name,
              text: content,
              isMarkdown: isMarkdownFile(texts[0]),
              seq: Date.now(),
            });
          });
          return;
        }
      }
      const text = e.clipboardData?.getData("text/plain") || "";
      const pdfUrl = extractPastedPdfUrl(text);
      if (pdfUrl) {
        e.preventDefault();
        showToast(t("Opening pasted link…"));
        void handleOpenRemoteUrlRef.current(pdfUrl);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [shortcutsOpen, exportOpen, passwordAsk, handleOpenLocalFile, showToast]);

  // Global keyboard shortcuts for fast reading & navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput = isTypingTarget(target);
      // Menus and popovers (display settings, More) count too: keys must not act behind them.
      const dialogOpen =
        shortcutsOpen || exportOpen || Boolean(passwordAsk) || overlayOpen(typeof document === "undefined" ? null : document);

      if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === "k" || e.key.toLowerCase() === "f")) {
        if (dialogOpen) return;
        // A second Ctrl+F while the search box already has focus opens the browser's own
        // find bar, which counts exact matches on the rendered pages.
        const searchHasFocus = target !== null && target === searchInputRef.current;
        if (pdfProxy && !(e.key.toLowerCase() === "f" && searchHasFocus)) {
          e.preventDefault();
          if (zenMode) setZenMode(false);
          window.setTimeout(() => {
            searchInputRef.current?.focus();
            searchInputRef.current?.select();
          }, 0);
        }
        return;
      }

      // F3 / Shift+F3 cycles matching pages smoothly from anywhere (even while search input is focused)
      if (e.key === "F3" && pdfProxy && !dialogOpen && matches.length > 1) {
        e.preventDefault();
        selectMatchIndex(activeMatchIdx + (e.shiftKey ? -1 : 1));
        return;
      }

      if (!inInput && !dialogOpen && e.key === "/" && pdfProxy) {
        e.preventDefault();
        if (zenMode) setZenMode(false);
        window.setTimeout(() => searchInputRef.current?.focus(), 0);
        return;
      }

      if (e.key === "Escape") {
        if (shortcutsOpen) {
          setShortcutsOpen(false);
          return;
        }
        if (exportOpen) {
          setExportOpen(false);
          return;
        }
        // The password prompt and open menus close themselves; nothing behind them changes.
        if (dialogOpen) return;
        if (snipMode) {
          setSnipMode(false);
          return;
        }
        if (zenMode) {
          setZenMode(false);
          return;
        }
        // On phones the sidebar covers the page: Escape closes it first.
        if (sidebarOpen && typeof window !== "undefined" && window.matchMedia?.("(max-width: 767px)").matches) {
          setSidebarOpen(false);
          return;
        }
        if (searchFocused) {
          setSearchFocused(false);
          setActiveDropdownIdx(-1);
          searchInputRef.current?.blur();
          return;
        }
        if (lensOpen || matches.length > 0 || searchError || focusHighlight || waitingForIndexRef.current) {
          cancelPendingSearch();
          setIsStreaming(false);
          setLensOpen(false);
          setMatches([]);
          setFocusHighlight(null);
          setSearchError(null);
          setGenError(null);
          searchInputRef.current?.blur();
        }
        return;
      }

      // "?" also closes the shortcuts dialog it opened.
      if (e.key === "?" && shortcutsOpen && !inInput) {
        e.preventDefault();
        setShortcutsOpen(false);
        return;
      }
      // Zoom keys zoom the PDF, also while typing in the search box (they type nothing there).
      if (pdfProxy && !dialogOpen && (e.metaKey || e.ctrlKey) && !e.altKey) {
        if (e.key === "=" || e.key === "+") {
          e.preventDefault();
          handleWheelZoom(0.15);
          return;
        }
        if (e.key === "-") {
          e.preventDefault();
          handleWheelZoom(-0.15);
          return;
        }
      }

      // Shift + arrows that just grew the text selection must not turn the page as well.
      const alreadyHandled = e.shiftKey && e.defaultPrevented;
      if (!shouldHandleReaderShortcut(target, { dialogOpen, alreadyHandled }) || !pdfProxy) return;

      // Alt+arrows stay inside the reader even with no history, so they never leave the app.
      if (e.altKey && e.key === "ArrowLeft") {
        e.preventDefault();
        if (backStack.length > 0) handleGoBack();
        else showToast(t("No earlier page in your reading history"));
        return;
      }
      if (e.altKey && e.key === "ArrowRight") {
        e.preventDefault();
        if (forwardStack.length > 0) handleGoForward();
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
      } else if (e.key === " ") {
        // A focused button, link or checkbox keeps its Space; elsewhere Space pages the PDF.
        if (keyActivatesControl(target)) return;
        e.preventDefault();
        const step = Math.round(window.innerHeight * 0.82);
        viewerRef.current?.scrollByViewport(e.shiftKey ? -step : step);
      } else if (e.key === "PageDown") {
        e.preventDefault();
        viewerRef.current?.scrollByViewport(Math.round(window.innerHeight * 0.88));
      } else if (e.key === "PageUp") {
        e.preventDefault();
        viewerRef.current?.scrollByViewport(-Math.round(window.innerHeight * 0.88));
      } else if (e.key.toLowerCase() === "j") {
        e.preventDefault();
        viewerRef.current?.scrollByViewport(180);
      } else if (e.key.toLowerCase() === "k") {
        e.preventDefault();
        viewerRef.current?.scrollByViewport(-180);
      } else if (e.key === "." && matches.length > 1) {
        e.preventDefault();
        selectMatchIndex(activeMatchIdx + 1);
      } else if (e.key === "," && matches.length > 1) {
        e.preventDefault();
        selectMatchIndex(activeMatchIdx - 1);
      } else if (e.key === "ArrowRight" || e.key === "]") {
        e.preventDefault();
        jumpToPage(currentPage + (twoPageSpread && currentPage > 1 ? 2 : 1));
      } else if (e.key === "ArrowLeft" || e.key === "[") {
        e.preventDefault();
        jumpToPage(currentPage - (twoPageSpread && currentPage > 2 ? 2 : 1));
      } else if (e.key === "Home") {
        e.preventDefault();
        jumpToPage(1);
      } else if (e.key === "End") {
        e.preventDefault();
        jumpToPage(pdfProxy.numPages);
      } else if (e.key === "0") {
        e.preventDefault();
        handleFitWidth();
      } else if (e.key === "1") {
        e.preventDefault();
        handleFitPage();
      } else if (e.key === "2") {
        e.preventDefault();
        handleToggleSpread();
      } else if (e.key.toLowerCase() === "f") {
        e.preventDefault();
        setZenMode((z) => {
          const next = !z;
          if (next) setSidebarOpen(false);
          return next;
        });
      } else if (e.key.toLowerCase() === "m" && lensOpen) {
        e.preventDefault();
        setLensToggleSeq((s) => s + 1);
      } else if (e.key.toLowerCase() === "g") {
        e.preventDefault();
        if (zenMode) setZenMode(false);
        window.setTimeout(() => {
          pageInputRef.current?.focus();
          pageInputRef.current?.select();
        }, 0);
      } else if (e.key.toLowerCase() === "h") {
        if (viewerRef.current?.highlightCurrentSelection(lastHighlightColor)) {
          e.preventDefault();
        }
      } else if (e.key.toLowerCase() === "b") {
        e.preventDefault();
        togglePinPage(currentPage);
      } else if (e.key.toLowerCase() === "n") {
        e.preventDefault();
        if (zenMode) setZenMode(false);
        handleOpenNoteComposer(currentPage);
      } else if (e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (zenMode) setZenMode(false);
        setSidebarOpen((v) => !v);
      } else if (e.key.toLowerCase() === "v") {
        e.preventDefault();
        handleToggleSplitView();
      } else if (e.key.toLowerCase() === "c") {
        e.preventDefault();
        handleToggleSnipMode();
      } else if (e.key.toLowerCase() === "e") {
        e.preventDefault();
        handleExplainPageOrSelection(currentPage, null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    pdfProxy,
    shortcutsOpen,
    exportOpen,
    passwordAsk,
    snipMode,
    zenMode,
    sidebarOpen,
    handleToggleSplitView,
    handleToggleSnipMode,
    searchFocused,
    lensOpen,
    matches.length,
    activeMatchIdx,
    selectMatchIndex,
    searchError,
    focusHighlight,
    currentPage,
    twoPageSpread,
    lastHighlightColor,
    backStack.length,
    forwardStack.length,
    handleGoBack,
    handleGoForward,
    jumpToPage,
    handleWheelZoom,
    handleFitWidth,
    handleFitPage,
    handleToggleSpread,
    togglePinPage,
    handleOpenNoteComposer,
    handleExplainPageOrSelection,
    showToast,
  ]);

  // If the user searched while indexing or tiny LM setup was still in flight, auto-retry once ready,
  // or silently surface a stronger match discovered once the rest of a large book finishes indexing.
  useEffect(() => {
    const indexDone =
      indexedProgress.total > 0 && indexedProgress.done === indexedProgress.total;
    if (
      pdfProxy &&
      waitingForIndexRef.current &&
      shouldRetryPendingSearch({
        reason: waitingReasonRef.current,
        indexDone,
        lmPhase: lmState.phase,
      })
    ) {
      const pending = waitingForIndexRef.current;
      waitingForIndexRef.current = null;
      runNeuralLocate(pending);
      return;
    }

    if (indexDone && pdfProxy && partialSearchRef.current && lensOpen) {
      const prev = partialSearchRef.current;
      partialSearchRef.current = null;
      const docId = activeMetaRef.current?.id || "active";
      const totalP = pdfProxy.numPages;
      void locatePagesInWorker(
        docId,
        prev.query,
        indexedPagesRef.current,
        outlineRef.current,
        totalP,
        pageLabelsRef.current
      ).then((rechecked) => {
        if (
          rechecked.length > 0 &&
          rechecked[0].page !== prev.topPage &&
          (rechecked[0].role === "answer" || rechecked[0].score > prev.topScore * 1.18)
        ) {
          const best = rechecked[0];
          const printed = pageLabelsRef.current[best.page - 1];
          const label =
            printed && printed !== String(best.page)
              ? `${printed} (${t("p. {n}", { n: best.page })})`
              : t("p. {n}", { n: best.page });
          setBetterMatch({
            page: best.page,
            label,
            reason: best.reason,
            matches: rechecked,
          });
        }
      });
    }
  }, [pdfProxy, indexedProgress.done, indexedProgress.total, lmState.phase, lensOpen, runNeuralLocate]);

  const handleLocatePage = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pdfProxy || !activeMeta) return;
    const cleanQuery = query.trim();
    if (!cleanQuery) {
      cancelPendingSearch();
      setLensOpen(false);
      setMatches([]);
      setSearchError(null);
      setLastSearchedQuery("");
      return;
    }

    // Pressing Enter again on the same query flips smoothly to the next matching page
    if (cleanQuery === lastSearchedQuery && matches.length > 1) {
      selectMatchIndex(activeMatchIdx + 1);
      return;
    }

    runNeuralLocate(cleanQuery);
  };

  const activeMatch = matches[activeMatchIdx] || null;
  const isPinned = Boolean(activeMeta?.pinnedPages.includes(currentPage));
  const savedHighlights = activeMeta?.highlights || [];
  const savedNotes = activeMeta?.notes || [];
  const savedSnips = activeMeta?.snips || [];
  const studyItemCount =
    (activeMeta?.pinnedPages.length || 0) + savedHighlights.length + savedNotes.length;
  const annotatedPages = useMemo(() => {
    const pages = new Set<number>();
    for (const h of activeMeta?.highlights || []) pages.add(h.page);
    for (const n of activeMeta?.notes || []) pages.add(n.page);
    return [...pages].sort((a, b) => a - b);
  }, [activeMeta?.highlights, activeMeta?.notes]);
  const viewerHighlightPage = focusHighlight?.page ?? activeMatch?.page ?? null;
  const viewerHighlightPhrase = focusHighlight?.phrase ?? activeMatch?.highlight ?? "";
  const viewerGroundedRegion = useMemo(() => {
    if (focusHighlight || !activeMatch?.bbox) return null;
    return {
      page: activeMatch.page,
      bbox: activeMatch.bbox,
      type: activeMatch.regionType,
      seq: highlightSeq,
    };
  }, [focusHighlight, activeMatch, highlightSeq]);
  const pageLayoutsMap = useMemo(() => {
    if (!showLayoutBoxes) return undefined;
    const map = new Map<number, NonNullable<IndexedPage["layout"]>>();
    for (const p of indexedPages) {
      if (p?.layout) map.set(p.page, p.layout);
    }
    return map;
  }, [showLayoutBoxes, indexedPages]);
  const viewerFocusedHighlightId =
    focusHighlight && focusHighlight.page === viewerHighlightPage
      ? focusHighlight.highlightId ?? null
      : null;
  const isIndexing =
    indexedProgress.total > 0 && indexedProgress.done < indexedProgress.total;
  const latestBackPage = backStack.length > 0 ? backStack[backStack.length - 1] : null;
  const currentPrintedLabel = pageLabels[currentPage - 1];
  const showPrintedLabel = Boolean(
    currentPrintedLabel && currentPrintedLabel !== String(currentPage)
  );

  // Document-level Concept & Landmark Map, Live Cross-Chapter Related Pages, Smart Suggestions & Instant Cited Answer
  const documentMap = useMemo(
    () =>
      sidebarOpen || searchFocused
        ? extractDocumentMap(indexedPages, outline)
        : { concepts: [], landmarks: [] },
    [sidebarOpen, searchFocused, indexedPages, outline]
  );

  const vectorsReady = lmState.phase === "ready";
  useEffect(() => {
    if (sidebarOpen && vectorsEvictedRef.current) {
      void ensureVectorsLoaded();
    }
  }, [sidebarOpen, ensureVectorsLoaded]);

  const relatedPages = useMemo(
    () =>
      sidebarOpen
        ? findRelatedPages(currentPage, indexedPages, outline, vectorsRef.current)
        : [],
    [sidebarOpen, currentPage, indexedPages, outline, vectorsReady, vectorReloadTick]
  );

  const smartSuggestions = useMemo(
    () => (searchFocused ? buildSmartSuggestions(indexedPages, documentMap, lang) : []),
    [searchFocused, indexedPages, documentMap, lang]
  );

  const livePreviewHits = useMemo(() => {
    if (!pdfProxy || !searchFocused || debouncedQuery.length < 2) return [];
    return buildLiveSearchPreview(
      debouncedQuery,
      indexedPagesRef.current,
      outlineRef.current,
      pdfProxy.numPages,
      pageLabelsRef.current,
      4
    );
  }, [pdfProxy, searchFocused, debouncedQuery, indexedPages]);

  const dropdownActions = useMemo(() => {
    if (query.trim().length >= 2) {
      return livePreviewHits.map((hit) => ({
        id: `preview-${hit.page}-${hit.kind}`,
        run: () => {
          setSearchFocused(false);
          setActiveDropdownIdx(-1);
          searchInputRef.current?.blur();
          handleJumpToHighlight(hit.page, hit.highlight);
        },
      }));
    }
    return [
      ...smartSuggestions.map((s) => ({
        id: `smart-${s.query}`,
        run: () => {
          setQuery(s.query);
          setSearchFocused(false);
          setActiveDropdownIdx(-1);
          runNeuralLocate(s.query);
        },
      })),
      ...recentQueries.map((rq) => ({
        id: `recent-${rq}`,
        run: () => {
          setQuery(rq);
          setSearchFocused(false);
          setActiveDropdownIdx(-1);
          runNeuralLocate(rq);
        },
      })),
    ];
  }, [query, livePreviewHits, smartSuggestions, recentQueries, handleJumpToHighlight, runNeuralLocate]);

  const handleAcceptOcr = useCallback(() => {
    setModelConsent("ocr", "yes");
    setOcrOfferPages(0);
    const start = pendingOcrRef.current;
    pendingOcrRef.current = null;
    start?.();
  }, []);

  const handleDeclineOcr = useCallback(() => {
    setModelConsent("ocr", "no");
    setOcrOfferPages(0);
    pendingOcrRef.current = null;
  }, []);

  const handleRunOcrCurrentPage = useCallback(async () => {
    const proxy = proxyRef.current;
    const client = ocrClientRef.current;
    const meta = activeMetaRef.current;
    if (!proxy || !client || !meta) return;
    // The button names the download size, so pressing it is the reader's yes.
    if (getModelConsent("ocr") !== "yes") setModelConsent("ocr", "yes");
    setOcrOfferPages(0);
    const pendingScan = pendingOcrRef.current;
    pendingOcrRef.current = null;
    pendingScan?.();
    const targetPg = lensOpen && lensTargetPage ? lensTargetPage : currentPage;
    const ocrLang: OcrLangCode =
      documentLooksVietnamese(indexedPagesRef.current) || lang === "vi" ? "eng+vie" : "eng";
    try {
      const ocrPage = await client.recognizePage(proxy, targetPg, ocrLang);
      if (activeDocIdRef.current !== meta.id) return;
      if (!ocrPage) {
        showToast(t("No readable text found on page {n}.", { n: targetPg }));
        return;
      }
      const nextPages = [...indexedPagesRef.current];
      nextPages[targetPg - 1] = ocrPage;
      indexedPagesRef.current = nextPages;
      setIndexedPages(nextPages);
      saveStoredPageIndex(meta.id, nextPages);
      showToast(t("OCR extracted text from page {n}", { n: targetPg }));
      if (lensOpen && lensMode === "explain" && lensTargetPage === targetPg) {
        const scorer = tinyLmRef.current?.getSemanticScorer();
        setMicroBrief(synthesizePageBrief(ocrPage, nextPages, outlineRef.current, scorer));
      }
    } catch {
      showToast(t("Local OCR could not run offline on this device."));
    }
  }, [currentPage, lang, lensMode, lensOpen, lensTargetPage, showToast]);

  const semanticClusters = useMemo(() => {
    if (!lensOpen || lensMode === "explain" || !pdfProxy) return [];
    const effectiveQuery =
      lensMode === "definition" && definitionTermRef.current
        ? definitionQuery(definitionTermRef.current)
        : lastSearchedQuery;
    if (!effectiveQuery || quotedPhrase(effectiveQuery)) return [];
    const scorer = tinyLmRef.current?.getSemanticScorer();
    return buildSemanticQueryClusters(
      effectiveQuery,
      indexedPages,
      outline,
      pdfProxy.numPages,
      matches,
      {
        pageLabels,
        semanticScorer: scorer,
      }
    );
  }, [lensOpen, lensMode, pdfProxy, lastSearchedQuery, indexedPages, outline, matches, pageLabels, lmState.phase]);

  const extractiveAnswer = useMemo(() => {
    if (!lensOpen || lensMode === "explain" || matches.length === 0) return null;
    const effectiveQuery =
      lensMode === "definition" && definitionTermRef.current
        ? definitionQuery(definitionTermRef.current)
        : lastSearchedQuery;
    if (!effectiveQuery || quotedPhrase(effectiveQuery)) return null;
    const scorer = tinyLmRef.current?.getSemanticScorer();
    const base = buildExtractiveAnswer(
      effectiveQuery,
      matches,
      indexedPages,
      outline,
      scorer ? (sent) => scorer(effectiveQuery, sent) : undefined
    );
    // Multi-intent cross-chapter upgrade: when the query clusters into 2+ conceptual categories,
    // balance citations across every sub-intent so no part of a multi-part prompt is dropped.
    if (semanticClusters.length >= 2 && !base?.comparison) {
      const multiCites = synthesizeMultiIntentCitations(semanticClusters);
      if (multiCites.length >= 2) {
        return {
          intent: base?.intent ?? "explore",
          citations: multiCites,
          ...(base?.tables ? { tables: base.tables } : {}),
        };
      }
    }
    return base;
  }, [lensOpen, lensMode, matches, lastSearchedQuery, indexedPages, outline, lmState.phase, semanticClusters]);

  const activeLensPageObj = indexedPages[(lensOpen && lensTargetPage ? lensTargetPage : currentPage) - 1];
  const isCurrentPageScanned = Boolean(
    pdfProxy &&
      indexedProgress.done > 0 &&
      activeLensPageObj &&
      isLikelyScannedPage(activeLensPageObj)
  );
  const isOcrBusy = ocrState.phase === "preloading" || ocrState.phase === "scanning";

  // Live current chapter/section breadcrumb + remaining pages in section for big textbooks
  const chapterContext = useMemo(() => {
    if (!pdfProxy) {
      return {
        title: "",
        pagesLeft: null as number | null,
        startPage: null as number | null,
        endPage: null as number | null,
      };
    }
    if (outline.length > 0) {
      let activeIdx = -1;
      for (let i = 0; i < outline.length; i++) {
        if (outline[i].page <= currentPage) activeIdx = i;
        else break;
      }
      if (activeIdx !== -1) {
        const cur = outline[activeIdx];
        let nextBoundary = pdfProxy.numPages + 1;
        for (let j = activeIdx + 1; j < outline.length; j++) {
          if (outline[j].level <= cur.level && outline[j].page > cur.page) {
            nextBoundary = outline[j].page;
            break;
          }
        }
        const sectionEnd = Math.max(currentPage, nextBoundary - 1);
        const pagesLeft = Math.max(0, sectionEnd - currentPage);
        return {
          title: cur.title,
          pagesLeft,
          startPage: cur.page,
          endPage: sectionEnd,
        };
      }
    }
    return {
      title: indexedPages[currentPage - 1]?.headings[0] || "",
      pagesLeft: null as number | null,
      startPage: null as number | null,
      endPage: null as number | null,
    };
  }, [pdfProxy, outline, indexedPages, currentPage]);

  // Phones keep the header to page number, search, More and Open: everything else is in More.
  const phoneHeader = () => typeof window !== "undefined" && !window.matchMedia?.("(min-width: 640px)").matches;

  const handleToggleTheme = () => {
    themeChosenRef.current = true;
    const next = !darkMode;
    setDarkMode(next);
    if (next && pdfProxy) {
      try {
        if (!localStorage.getItem(NIGHT_PAPER_TIP_KEY)) {
          localStorage.setItem(NIGHT_PAPER_TIP_KEY, "1");
          showToast(
            phoneHeader()
              ? nightPaper
                ? t("Dark mode darkens the PDF pages too. Night paper in the More menu shows the original pages.")
                : t("Night paper in the More menu darkens the PDF pages too.")
              : nightPaper
                ? t("Dark mode darkens the PDF pages too. The half-circle button next to the moon shows the original pages.")
                : t("The half-circle button next to the moon darkens the PDF pages too."),
            { durationMs: 7000 }
          );
        }
      } catch {
        // ignore
      }
    }
  };

  return (
    <div
      className="relative flex h-screen flex-col overflow-hidden bg-[#f5f5f7] text-[#18181b] dark:bg-[#0e0f12] dark:text-[#f4f4f5]"
      onDragOver={(e) => {
        if (!isFileDrag(e.dataTransfer.types)) return;
        e.preventDefault();
        if (!dragOver) setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (leftDropArea(e.currentTarget, e.relatedTarget)) setDragOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        if (e.dataTransfer.files?.length) void handleOpenUnifiedFiles(e.dataTransfer.files);
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={UNIFIED_FILE_ACCEPT}
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) void handleOpenUnifiedFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={imageInputRef}
        type="file"
        multiple
        accept={UNIFIED_IMAGE_ACCEPT}
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) void handleOpenUnifiedFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={textInputRef}
        type="file"
        accept={UNIFIED_TEXT_ACCEPT}
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) void handleOpenUnifiedFiles(e.target.files);
          e.target.value = "";
        }}
      />

      {/* Seamless Single-Row Reader Toolbar (tucks away in Zen / Focus mode) */}
      {!(zenMode && pdfProxy && activeMeta) && (
      <header className="z-20 flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[#e4e4e7] bg-[#ffffff]/92 px-3 backdrop-blur-md dark:border-[#27272a] dark:bg-[#16181d]/92">
        {/* Left: Contents toggle + File name + Live Chapter Breadcrumb */}
        <div className="flex items-center gap-2 min-w-0 max-w-[300px]">
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            title={t("Table of contents, pinned pages & recent files (S)")}
            aria-label={t("Toggle contents sidebar")}
            className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors ${
              sidebarOpen
                ? "bg-[#eff6ff] text-[#1d4ed8] dark:bg-[#172554]/60 dark:text-[#93c5fd]"
                : "text-[#52525b] hover:bg-[#f4f4f5] hover:text-[#18181b] dark:text-[#a1a1aa] dark:hover:bg-[#22252d] dark:hover:text-[#f4f4f5]"
            }`}
          >
            <PanelLeft className="h-4 w-4" />
          </button>

          <div className={`min-w-0 flex-1 ${pdfProxy ? "hidden sm:block" : ""}`}>
            <p className="truncate text-xs font-semibold leading-tight text-[#18181b] dark:text-[#f4f4f5]">
              {activeMeta ? activeMeta.fileName : t("PDF Reader")}
            </p>
            {chapterContext.title && (() => {
              const estMins = estimateReadingMinutes(chapterContext.pagesLeft);
              const sectionTip =
                chapterContext.pagesLeft !== null && chapterContext.pagesLeft > 0
                  ? `${t("Current section: {title}", { title: chapterContext.title })} · ${t("{n}p left", { n: chapterContext.pagesLeft })}${
                      estMins ? ` (${t("~{n} min left", { n: estMins })})` : ""
                    }`
                  : t("Current section: {title}", { title: chapterContext.title });
              return (
                <button
                  type="button"
                  onClick={() => setSidebarOpen(true)}
                  title={sectionTip}
                  className="flex max-w-full items-center gap-1.5 text-left text-[11px] leading-tight text-[#71717a] transition-colors hover:text-[#2563eb] dark:text-[#a1a1aa] dark:hover:text-[#60a5fa]"
                >
                  <span className="truncate">{chapterContext.title}</span>
                  {chapterContext.pagesLeft !== null && (
                    <span className="font-code shrink-0 text-[11px] opacity-75">
                      · {chapterContext.pagesLeft === 0 ? t("End of section") : t("{n}p left", { n: chapterContext.pagesLeft })}
                    </span>
                  )}
                </button>
              );
            })()}
          </div>
        </div>

        {/* Center: Describe-to-Flip & Local LM Command Bar */}
        {pdfProxy && activeMeta ? (
          <div className="flex min-w-0 flex-1 max-w-2xl items-center gap-2">
            <form
              onSubmit={(e) => {
                if (searchFocused && activeDropdownIdx >= 0 && dropdownActions[activeDropdownIdx]) {
                  e.preventDefault();
                  dropdownActions[activeDropdownIdx].run();
                  return;
                }
                handleLocatePage(e);
              }}
              className="relative flex min-w-0 flex-1 items-center"
            >
              {searching ? (
                <Loader2 className="pointer-events-none absolute left-3 h-3.5 w-3.5 animate-spin text-[#2563eb] dark:text-[#60a5fa]" />
              ) : (
                <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[#71717a] dark:text-[#a1a1aa]" />
              )}

              <input
                ref={searchInputRef}
                enterKeyHint="search"
                type="text"
                value={query}
                onFocus={() => setSearchFocused(true)}
                onBlur={() =>
                  window.setTimeout(() => {
                    setSearchFocused(false);
                    setActiveDropdownIdx(-1);
                  }, 140)
                }
                onKeyDown={(e) => {
                  if (!searchFocused || dropdownActions.length === 0) return;
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setActiveDropdownIdx((cur) => stepDropdownIndex(cur, 1, dropdownActions.length));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setActiveDropdownIdx((cur) => stepDropdownIndex(cur, -1, dropdownActions.length));
                  }
                }}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("Describe a page… ({keys})", { keys: shortcutLabel("Mod+K", isApplePlatform(typeof navigator === "undefined" ? undefined : navigator)) })}
                aria-label={t("Ask or describe the page to jump to")}
                aria-activedescendant={
                  activeDropdownIdx >= 0 && dropdownActions[activeDropdownIdx]
                    ? `search-opt-${activeDropdownIdx}`
                    : undefined
                }
                className={`h-8 w-full rounded-lg border border-[#e4e4e7] bg-[#f4f4f5]/85 pl-8 ${isIndexing || lmState.phase === "loading" || lmState.phase === "embedding" ? "pr-8 sm:pr-44" : "pr-8 sm:pr-24"} text-xs text-[#18181b] transition-all placeholder:text-[#71717a] focus:border-[#2563eb] focus:bg-[#ffffff] focus:ring-2 focus:ring-[#2563eb]/15 focus:outline-none dark:border-[#2c303a] dark:bg-[#1e2128] dark:text-[#f4f4f5] dark:placeholder:text-[#8a909e] dark:focus:border-[#60a5fa] dark:focus:bg-[#16181d] dark:focus:ring-[#60a5fa]/15`}
              />

              <div className="absolute right-2 flex items-center gap-1.5">
                {isIndexing ? (
                  <span
                    title={t("Reading the PDF's text so you can search it")}
                    className="hidden sm:inline font-code text-[11px] text-[#525252] dark:text-[#a3a3a3]"
                  >
                    {t("Reading {done}/{total}", { done: indexedProgress.done, total: indexedProgress.total })}
                  </span>
                ) : lmState.phase === "loading" ? (
                  <span className="hidden sm:inline font-code text-[11px] text-[#525252] dark:text-[#a3a3a3]">
                    {t("Preparing smart search ({pct}%)…", { pct: lmState.downloadPct })}
                  </span>
                ) : lmState.phase === "embedding" ? (
                  <span className="hidden sm:inline font-code text-[11px] text-[#525252] dark:text-[#a3a3a3]">
                    {t("Reading pages {done}/{total}", { done: lmState.embeddedPages, total: lmState.totalPages })}
                  </span>
                ) : !searching &&
                  matches.length > 0 &&
                  lastSearchedQuery &&
                  query.trim() === lastSearchedQuery ? (
                  matches.length > 1 ? (
                    <button
                      type="button"
                      onClick={() => selectMatchIndex(activeMatchIdx + 1)}
                      title={t("{current} of {total} matches — click for next", {
                        current: activeMatchIdx + 1,
                        total: matches.length,
                      })}
                      aria-label={t("{current} of {total} matches — click for next", {
                        current: activeMatchIdx + 1,
                        total: matches.length,
                      })}
                      className="font-code inline-flex h-5 shrink-0 items-center rounded bg-[#eff6ff] px-1.5 text-[10.5px] font-semibold tabular-nums text-[#1d4ed8] transition-colors hover:bg-[#dbeafe] dark:bg-[#172554]/70 dark:text-[#93c5fd] dark:hover:bg-[#1e3a8a]/80"
                    >
                      {activeMatchIdx + 1}/{matches.length}
                    </button>
                  ) : (
                    <span
                      role="status"
                      aria-label={t("{current} of {total} matches", {
                        current: 1,
                        total: matches.length,
                      })}
                      className="font-code inline-flex h-5 shrink-0 items-center rounded bg-[#eff6ff] px-1.5 text-[10.5px] font-semibold tabular-nums text-[#1d4ed8] dark:bg-[#172554]/70 dark:text-[#93c5fd]"
                    >
                      1/{matches.length}
                    </span>
                  )
                ) : null}
                {query && (
                  <button
                    type="button"
                    onClick={() => {
                      cancelPendingSearch();
                      setQuery("");
                      setDebouncedQuery("");
                      setLastSearchedQuery("");
                      setMatches([]);
                      setSearchError(null);
                      setLensOpen(false);
                    }}
                    aria-label={t("Clear search")}
                    className="rounded p-0.5 text-[#737373] hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:text-[#ededed]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {/* Instant Live Preview (while typing) OR Book-Aware Smart Suggestions + Recent Searches */}
              {searchFocused &&
                (query.trim().length >= 2
                  ? livePreviewHits.length > 0
                  : smartSuggestions.length > 0 || recentQueries.length > 0) && (
                  <div
                    role="listbox"
                    onMouseDown={(e) => e.preventDefault()}
                    className="absolute left-0 right-0 top-9 z-40 overflow-hidden rounded-xl border border-[#e4e4e7] bg-[#ffffff] py-1 shadow-[0_12px_32px_-8px_rgba(15,23,42,0.16)] dark:border-[#27272a] dark:bg-[#181a20] dark:shadow-[0_14px_36px_-8px_rgba(0,0,0,0.6)]"
                  >
                    {query.trim().length >= 2 ? (
                      <>
                        <div className="flex items-center justify-between px-3 py-1 text-[11px] text-[#71717a] dark:text-[#8a909e]">
                          <span>{t("Quick jump")}</span>
                          <span>{t("Enter for full answer")}</span>
                        </div>
                        {livePreviewHits.map((hit, idx) => {
                          const active = idx === activeDropdownIdx;
                          return (
                            <button
                              key={`preview-${hit.page}-${idx}`}
                              id={`search-opt-${idx}`}
                              role="option"
                              aria-selected={active}
                              type="button"
                              onMouseEnter={() => setActiveDropdownIdx(idx)}
                              onClick={() => dropdownActions[idx]?.run()}
                              className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs transition-colors ${
                                active
                                  ? "bg-[#eff6ff] text-[#1d4ed8] dark:bg-[#172554]/60 dark:text-[#93c5fd]"
                                  : "text-[#27272a] hover:bg-[#f4f4f5] dark:text-[#e4e4e7] dark:hover:bg-[#22252d]"
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-medium">{hit.title}</p>
                                {hit.snippet && hit.snippet !== hit.title && (
                                  <p className="truncate text-[11px] text-[#71717a] dark:text-[#a1a1aa]">
                                    {hit.snippet}
                                  </p>
                                )}
                              </div>
                              <span className="font-code shrink-0 text-[11px] font-semibold text-[#2563eb] dark:text-[#60a5fa]">
                                {hit.printedLabel
                                  ? `${hit.printedLabel} · ${t("p. {n}", { n: hit.page })}`
                                  : t("p. {n}", { n: hit.page })}
                              </span>
                            </button>
                          );
                        })}
                      </>
                    ) : (
                      <>
                        {smartSuggestions.length > 0 && (
                          <div className={recentQueries.length > 0 ? "border-b border-[#eeeeee] pb-1 mb-1 dark:border-[#262626]" : ""}>
                            <div className="px-3 py-1 text-[11px] text-[#6b6b6b]">
                              {t("Ask this PDF")}
                            </div>
                            {smartSuggestions.map((item, sIdx) => {
                              const active = sIdx === activeDropdownIdx;
                              return (
                                <button
                                  key={item.query}
                                  id={`search-opt-${sIdx}`}
                                  role="option"
                                  aria-selected={active}
                                  type="button"
                                  onMouseEnter={() => setActiveDropdownIdx(sIdx)}
                                  onClick={() => dropdownActions[sIdx]?.run()}
                                  className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors ${
                                    active
                                      ? "bg-[#eff6ff] text-[#1d4ed8] dark:bg-[#172554]/60 dark:text-[#93c5fd]"
                                      : "text-[#262626] hover:bg-[#f4f4f4] dark:text-[#e5e5e5] dark:hover:bg-[#242424]"
                                  }`}
                                >
                                  <Compass className="h-3 w-3 shrink-0 text-[#2563eb] dark:text-[#60a5fa]" />
                                  <span className="truncate">{item.query}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {recentQueries.length > 0 && (
                          <>
                            <div className="flex items-center justify-between px-3 py-1 text-[11px] text-[#6b6b6b]">
                              <span>{t("Recent searches")}</span>
                              <button
                                type="button"
                                onClick={() => {
                                  setRecentQueries([]);
                                  try {
                                    const docId = activeMetaRef.current?.id;
                                    if (docId) localStorage.removeItem(recentQueriesKey(docId));
                                  } catch {
                                    // ignore
                                  }
                                }}
                                className="hover:text-[#171717] dark:hover:text-[#ededed]"
                              >
                                {t("Clear")}
                              </button>
                            </div>
                            {recentQueries.map((rq, rIdx) => {
                              const optIdx = smartSuggestions.length + rIdx;
                              const active = optIdx === activeDropdownIdx;
                              return (
                                <button
                                  key={rq}
                                  id={`search-opt-${optIdx}`}
                                  role="option"
                                  aria-selected={active}
                                  type="button"
                                  onMouseEnter={() => setActiveDropdownIdx(optIdx)}
                                  onClick={() => dropdownActions[optIdx]?.run()}
                                  className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors ${
                                    active
                                      ? "bg-[#eff6ff] text-[#1d4ed8] dark:bg-[#172554]/60 dark:text-[#93c5fd]"
                                      : "text-[#404040] hover:bg-[#f4f4f4] dark:text-[#d4d4d4] dark:hover:bg-[#242424]"
                                  }`}
                                >
                                  <Clock className="h-3 w-3 shrink-0 text-[#6b6b6b]" />
                                  <span className="truncate">{rq}</span>
                                </button>
                              );
                            })}
                          </>
                        )}
                      </>
                    )}
                  </div>
                )}
            </form>

            <button
              type="button"
              onClick={() => handleExplainPageOrSelection(currentPage, null)}
              title={t("Summarize page {n} with the on-device AI", { n: currentPage })}
              className="hidden sm:inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#e5e5e5] bg-[#ffffff] px-2.5 text-xs font-medium text-[#404040] transition-colors hover:bg-[#f5f5f5] hover:text-[#171717] dark:border-[#2e2e2e] dark:bg-[#1c1c1c] dark:text-[#d4d4d4] dark:hover:bg-[#262626] dark:hover:text-[#ededed]"
            >
              <BookOpen className="h-3.5 w-3.5" />
              {t("Explain p. {n}", { n: currentPage })}
            </button>

            {(backStack.length > 0 || forwardStack.length > 0) && !lensOpen && (
              <div className="hidden lg:inline-flex shrink-0 items-center rounded-lg border border-[#e5e5e5] bg-[#f8f8f8] dark:border-[#2e2e2e] dark:bg-[#222222]">
                <button
                  type="button"
                  disabled={backStack.length === 0}
                  onClick={handleGoBack}
                  title={
                    latestBackPage
                      ? t("Back to p. {n} (Alt+←)", { n: latestBackPage })
                      : t("Back in reading history (Alt+←)")
                  }
                  className="inline-flex h-8 items-center gap-1 px-2 text-xs font-medium text-[#171717] transition-colors hover:bg-[#ececec] disabled:opacity-35 dark:text-[#ededed] dark:hover:bg-[#2c2c2c]"
                >
                  <ArrowLeft className="h-3 w-3" />
                  {latestBackPage ? t("p. {n}", { n: latestBackPage }) : ""}
                </button>
                {forwardStack.length > 0 && (
                  <button
                    type="button"
                    onClick={handleGoForward}
                    title={t("Forward to p. {n} (Alt+→)", { n: forwardStack[forwardStack.length - 1] })}
                    aria-label={t("Forward in reading history")}
                    className="inline-flex h-8 w-7 items-center justify-center border-l border-[#e5e5e5] text-[#171717] transition-colors hover:bg-[#ececec] dark:border-[#333333] dark:text-[#ededed] dark:hover:bg-[#2c2c2c]"
                  >
                    <ArrowRight className="h-3 w-3" />
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1" />
        )}

        {/* Right: Minimal Page, Zoom, Rotate, Pin, Theme, Open */}
        <div className="flex items-center gap-1 shrink-0">
          {pdfProxy && activeMeta && (
            <>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const resolved = resolvePageInputToPdfPage(pageInput);
                  if (resolved !== null) navigateWithHistory(resolved);
                  else setPageInput(String(currentPage));
                }}
                title={
                  showPrintedLabel
                    ? t("Printed book page \"{label}\" (PDF page {n} of {total})", { label: currentPrintedLabel, n: currentPage, total: pdfProxy.numPages })
                    : t("Page {n} of {total}", { n: currentPage, total: pdfProxy.numPages })
                }
                className="flex items-center gap-1 pr-1"
              >
                <input
                  ref={pageInputRef}
                  type="text"
                  aria-label={t("Current page")}
                  enterKeyHint="go"
                  autoComplete="off"
                  value={pageInput}
                  onChange={(e) => setPageInput(e.target.value)}
                  onBlur={() => {
                    const resolved = resolvePageInputToPdfPage(pageInput);
                    if (resolved !== null && resolved !== currentPage) {
                      navigateWithHistory(resolved);
                    } else {
                      setPageInput(String(currentPage));
                    }
                  }}
                  className="font-code h-7 w-9 sm:w-11 rounded border border-transparent bg-[#f4f4f4] text-center text-xs text-[#171717] focus:border-[#2563eb] focus:bg-[#ffffff] focus:outline-none dark:bg-[#222222] dark:text-[#ededed] dark:focus:border-[#60a5fa]"
                />
                <span className="hidden sm:inline font-code text-xs text-[#737373] dark:text-[#a3a3a3]">
                  / {pdfProxy.numPages}
                </span>
                {showPrintedLabel && (
                  <span className="hidden xl:inline font-code text-[11px] text-[#6b6b6b]">
                    ({currentPrintedLabel})
                  </span>
                )}
              </form>

              <button
                type="button"
                onClick={() => togglePinPage(currentPage)}
                title={isPinned ? t("Unpin page (b)") : t("Pin page for quick resume (b)")}
                aria-label={t("Pin current page")}
                className={`hidden sm:inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
                  isPinned
                    ? "text-[#2563eb] dark:text-[#60a5fa]"
                    : "text-[#525252] hover:bg-[#f0f0f0] dark:text-[#a3a3a3] dark:hover:bg-[#262626]"
                }`}
              >
                <Bookmark className={`h-3.5 w-3.5 ${isPinned ? "fill-current" : ""}`} />
              </button>

              <button
                type="button"
                onClick={() => setExportOpen(true)}
                title={
                  studyItemCount > 0
                    ? tn(studyItemCount, "Export study summary ({n} item) as Markdown or PDF", "Export study summary ({n} items) as Markdown or PDF")
                    : t("Export pinned pages, highlights & notes (.md / .pdf)")
                }
                aria-label={t("Export study summary")}
                className="relative hidden sm:inline-flex h-8 w-8 items-center justify-center rounded-md text-[#525252] transition-colors hover:bg-[#f0f0f0] hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:bg-[#262626] dark:hover:text-[#ededed]"
              >
                <Download className="h-3.5 w-3.5" />
                {studyItemCount > 0 && (
                  <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-[#2563eb] dark:bg-[#60a5fa]" />
                )}
              </button>
            </>
          )}

          {pdfProxy && activeMeta && (
            <HeaderMoreMenu
              className="lg:hidden"
              items={[
                { id: "explain", label: t("Summarize p. {n} with AI", { n: currentPage }), onSelect: () => handleExplainPageOrSelection(currentPage, null), hideClass: "sm:hidden" },
                { id: "zoom-in", label: t("Zoom in"), onSelect: () => handleWheelZoom(0.15), hideClass: "sm:hidden" },
                { id: "zoom-out", label: t("Zoom out"), onSelect: () => handleWheelZoom(-0.15), hideClass: "sm:hidden" },
                { id: "fit", label: t("Fit page to width"), onSelect: handleFitWidth, hideClass: "sm:hidden" },
                { id: "fit-page", label: t("Fit whole page"), onSelect: handleFitPage, hideClass: "sm:hidden" },
                { id: "back", label: latestBackPage ? t("Back to p. {n}", { n: latestBackPage }) : t("Back"), onSelect: handleGoBack, disabled: backStack.length === 0, hideClass: "lg:hidden" },
                { id: "forward", label: t("Forward"), onSelect: handleGoForward, disabled: forwardStack.length === 0, hideClass: "lg:hidden" },
                {
                  id: "rotate",
                  label: t("Rotate pages"),
                  onSelect: () => {
                    const next = (rotation + 90) % 360;
                    setRotation(next);
                    scheduleMetaSave({ rotation: next });
                  },
                  hideClass: "sm:hidden",
                },
                { id: "spread", label: twoPageSpread ? t("Single-page view") : t("Two-page spread"), onSelect: handleToggleSpread, hideClass: "sm:hidden" },
                {
                  id: "focus",
                  label: t("Focus reading mode"),
                  onSelect: () => {
                    setSidebarOpen(false);
                    setZenMode(true);
                  },
                  hideClass: "sm:hidden",
                },
                { id: "pin", label: isPinned ? t("Unpin this page") : t("Pin this page"), onSelect: () => togglePinPage(currentPage), hideClass: "sm:hidden" },
                // Split view and snips live in the display menu, which phones don't show.
                { id: "split", label: splitOpen ? t("Close split reference") : t("Split reference"), onSelect: handleToggleSplitView, hideClass: "sm:hidden" },
                {
                  id: "snip",
                  label: snipMode
                    ? t("Stop snipping")
                    : savedSnips.length > 0
                      ? t("Snip ({n})", { n: savedSnips.length })
                      : t("Snip region"),
                  onSelect: handleToggleSnipMode,
                  hideClass: "sm:hidden",
                },
                {
                  id: "layout-boxes",
                  label: showLayoutBoxes ? t("Hide layout regions") : t("Layout regions"),
                  onSelect: () => setShowLayoutBoxes((v) => !v),
                  hideClass: "sm:hidden",
                },
                { id: "export", label: t("Export study summary"), onSelect: () => setExportOpen(true), hideClass: "sm:hidden" },
                { id: "library-search", label: t("Search library"), onSelect: () => setLibrarySearchOpen(true), hideClass: "" },
                { id: "storage", label: t("Storage diagnostics"), onSelect: () => setStorageOpen(true), hideClass: "" },
                {
                  id: "ui-scale",
                  label: t("Text size ({size})", { size: t(getUiScaleOption(uiScale).labelKey) }),
                  onSelect: () => handleChangeUiScale(nextUiScale(uiScale)),
                  hideClass: "sm:hidden",
                },
                ...(darkMode
                  ? [{ id: "night", label: nightPaper ? t("Original white pages") : t("Night paper"), onSelect: () => setNightPaper((v) => !v), hideClass: "sm:hidden" }]
                  : []),
                { id: "theme", label: darkMode ? t("Light mode") : t("Dark mode"), onSelect: handleToggleTheme, hideClass: "sm:hidden" },
                { id: "lang", label: lang === "vi" ? "English" : "Tiếng Việt", onSelect: () => setLang(lang === "vi" ? "en" : "vi"), hideClass: "sm:hidden" },
              ]}
            />
          )}

          <Suspense fallback={null}>
            <ReadingStudioMenu
            hasDocument={Boolean(pdfProxy && activeMeta)}
            zoom={zoom}
            autoFit={autoFit}
            twoPageSpread={twoPageSpread}
            rotation={rotation}
            darkMode={darkMode}
            nightPaper={nightPaper}
            uiScale={uiScale}
            lang={lang}
            onStepZoom={(delta) => {
              const next = stepZoom(zoom, delta);
              setZoom(next);
              setAutoFit(false);
              scheduleMetaSave({ zoom: next, zoomChosen: true });
            }}
            onSetZoom={(next) => {
              setZoom(next);
              setAutoFit(false);
              scheduleMetaSave({ zoom: next, zoomChosen: true });
            }}
            onFitWidth={handleFitWidth}
            onFitPage={handleFitPage}
            onToggleSpread={handleToggleSpread}
            onRotate={() => {
              const next = (rotation + 90) % 360;
              setRotation(next);
              scheduleMetaSave({ rotation: next });
            }}
            onEnterFocusMode={() => {
              setSidebarOpen(false);
              setZenMode(true);
            }}
            splitOpen={splitOpen}
            snipMode={snipMode}
            snipCount={savedSnips.length}
            showLayoutBoxes={showLayoutBoxes}
            onToggleSplitView={handleToggleSplitView}
            onToggleSnipMode={handleToggleSnipMode}
            onToggleLayoutBoxes={() => setShowLayoutBoxes((v) => !v)}
            onSelectAppearance={(mode) => {
              themeChosenRef.current = true;
              if (mode === "light") {
                setDarkMode(false);
              } else if (mode === "dark") {
                setDarkMode(true);
                setNightPaper(false);
              } else {
                setDarkMode(true);
                setNightPaper(true);
              }
            }}
            onChangeUiScale={handleChangeUiScale}
            onChangeLang={(nextLang) => setLang(nextLang)}
            className={pdfProxy && activeMeta ? "hidden sm:inline-flex" : "inline-flex"}
          />
          </Suspense>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            aria-label={t("Open PDF")}
            className="ml-1 inline-flex h-8 items-center gap-1.5 rounded-md bg-[#171717] px-2.5 sm:px-3 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#333333] dark:bg-[#ededed] dark:text-[#111111] dark:hover:bg-[#d4d4d4]"
          >
            <Upload className="h-3.5 w-3.5" />
            <span className={pdfProxy ? "hidden sm:inline" : ""}>{t("Open PDF")}</span>
          </button>
        </div>
      </header>
      )}

      {/* Floating Quiet Controls in Zen / Focus Reading Mode */}
      {zenMode && pdfProxy && activeMeta && (
        <div className="fixed right-4 top-3 z-30 flex items-center gap-2 rounded-lg border border-[#e0e0e0] bg-[#ffffff]/90 px-2.5 py-1.5 text-xs shadow-md backdrop-blur-md transition-opacity opacity-70 hover:opacity-100 focus-within:opacity-100 dark:border-[#2e2e2e] dark:bg-[#181818]/90">
          <span className="font-code text-[11px] text-[#525252] dark:text-[#a3a3a3]">
            {t("p. {n}", { n: currentPage })} / {pdfProxy.numPages}
          </span>
          <span className="h-3 w-px bg-[#e5e5e5] dark:bg-[#333333]" aria-hidden="true" />
          <button
            type="button"
            onClick={() => setZenMode(false)}
            aria-label={t("Exit focus mode")}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#171717] hover:text-[#2563eb] dark:text-[#ededed] dark:hover:text-[#60a5fa]"
          >
            <Minimize2 className="h-3 w-3" />
            {t("Exit focus")}
          </button>
        </div>
      )}

      {/* Razor-thin Interactive Reading Progress, Highlight & Bookmark Scrubber */}
      {pdfProxy && activeMeta && !zenMode && (
        <ReadingScrubber
          totalPages={pdfProxy.numPages}
          currentPage={currentPage}
          pinnedPages={activeMeta.pinnedPages}
          annotatedPages={annotatedPages}
          matches={matches}
          outline={outline}
          indexedPages={indexedPages}
          onScrubToPage={(page, isIntermediateDrag) => {
            if (!isIntermediateDrag && Math.abs(page - currentPage) >= 2) {
              navigateWithHistory(page);
            } else {
              jumpToPage(page);
            }
          }}
        />
      )}

      {/* Live Lightweight Module Preload & Local OCR Progress Strip while reading */}
      {pdfProxy && activeMeta && !zenMode && (
        <ModuleLoadStrip
          visible={Boolean(pdfProxy && activeMeta)}
          isIndexing={isIndexing}
          indexedDone={indexedProgress.done}
          indexedTotal={indexedProgress.total}
          lmState={lmState}
          ocrState={ocrState}
          showOcrAction={isCurrentPageScanned}
          onTriggerOcrPage={() => void handleRunOcrCurrentPage()}
          ocrOfferPages={ocrOfferPages}
          onAcceptOcr={handleAcceptOcr}
          onDeclineOcr={handleDeclineOcr}
        />
      )}

      {/* Workspace Body */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {sidebarOpen && (
          <Suspense fallback={null}>
            <ContentsSidebar
          open={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          outline={outline}
          indexedPages={indexedPages}
          indexingDone={indexedProgress.total > 0 && indexedProgress.done === indexedProgress.total}
          pageLabels={pageLabels}
          currentPage={currentPage}
          pinnedPages={activeMeta?.pinnedPages || []}
          highlights={savedHighlights}
          notes={savedNotes}
          recentFiles={recentFiles}
          activeFileId={activeMeta?.id || null}
          noteDraftRequest={noteDraftRequest}
          highlightNoteRequest={highlightNoteRequest}
          documentMap={documentMap}
          relatedPages={relatedPages}
          mapFocusRequest={mapFocusRequest}
          onSearchConcept={(term) => {
            const q =
              lang === "vi"
                ? `định nghĩa ${term.toLowerCase()} là gì?`
                : `what is ${term.toLowerCase()}?`;
            setQuery(q);
            runNeuralLocate(q);
          }}
          onJumpToPage={(page) => {
            if (Math.abs(page - currentPage) >= 2) navigateWithHistory(page);
            else jumpToPage(page);
          }}
          onJumpToHighlight={handleJumpToHighlight}
          onTogglePin={togglePinPage}
          onAddNote={(page, content) => handleAddNote(page, content, "user")}
          onUpdateNote={handleUpdateNote}
          onDeleteNote={handleDeleteNote}
          onUpdateHighlightNote={handleUpdateHighlightNote}
          onDeleteHighlight={handleDeleteHighlight}
          onOpenExport={() => setExportOpen(true)}
          onOpenRecent={handleOpenRecent}
          onDeleteRecent={handleDeleteRecent}
          onOpenRemoteUrl={(url) => {
            setSidebarOpen(false);
            handleOpenRemoteUrl(url);
          }}
          onOpenDemoBook={
            DEMO_BOOK_URL
              ? () => {
                  setSidebarOpen(false);
                  handleOpenRemoteUrl(DEMO_BOOK_URL, DEMO_BOOK_NAME);
                }
              : undefined
          }
        />
          </Suspense>
        )}

        {loadingPdf ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6">
            <Loader2 className="h-5 w-5 animate-spin text-[#525252] dark:text-[#a3a3a3]" />
            {downloadProgress ? (
              <div className="w-full max-w-xs space-y-2 text-center">
                <p className="truncate text-xs font-medium text-[#171717] dark:text-[#ededed]">
                  {downloadProgress.fileName}
                </p>
                {downloadProgress.total > 0 ? (
                  <>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#e5e5e5] dark:bg-[#262626]">
                      <div
                        className="h-full bg-[#2563eb] transition-all duration-150 dark:bg-[#60a5fa]"
                        style={{
                          width: `${Math.min(
                            100,
                            Math.round((downloadProgress.loaded / downloadProgress.total) * 100)
                          )}%`,
                        }}
                      />
                    </div>
                    <p className="font-code text-[11px] text-[#737373] dark:text-[#a3a3a3]">
                      {formatBytes(downloadProgress.loaded)} /{" "}
                      {formatBytes(downloadProgress.total)} ·{" "}
                      {Math.min(
                        100,
                        Math.round((downloadProgress.loaded / downloadProgress.total) * 100)
                      )}
                      %
                    </p>
                  </>
                ) : (
                  <p className="font-code text-[11px] text-[#737373] dark:text-[#a3a3a3]">
                    {t("Downloading…")} {downloadProgress.loaded > 0 ? formatBytes(downloadProgress.loaded) : ""}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => downloadAbortRef.current?.abort()}
                  className="text-[11px] text-[#737373] underline hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:text-[#ededed]"
                >
                  {t("Cancel")}
                </button>
              </div>
            ) : (
              <div className="max-w-xs space-y-2 text-center">
                <p className="truncate text-xs text-[#525252] dark:text-[#a3a3a3]">
                  {openingInfo ? openingLabel(openingInfo.name, openingInfo.bytes) : t("Opening PDF…")}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    openGenRef.current += 1;
                    passwordPromptRef.current.cancel();
                    setLoadingPdf(false);
                    setOpeningInfo(null);
                  }}
                  className="text-xs text-[#525252] underline hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:text-[#ededed]"
                >
                  {t("Cancel")}
                </button>
              </div>
            )}
          </div>
        ) : unifiedSession ? (
          <Suspense fallback={<div className="flex-1" aria-busy="true" />}>
            {unifiedSession.kind === "images" ? (
              <UnifiedImageViewer
                key={unifiedSession.seq}
                initialFiles={unifiedSession.files}
                onClose={() => setUnifiedSession(null)}
                onToast={showToast}
              />
            ) : (
              <UnifiedTextViewer
                key={unifiedSession.seq}
                fileName={unifiedSession.fileName}
                initialText={unifiedSession.text}
                isMarkdown={unifiedSession.isMarkdown}
                onClose={() => setUnifiedSession(null)}
                onToast={showToast}
              />
            )}
          </Suspense>
        ) : pdfProxy && activeMeta ? (
          <Suspense fallback={<div className="flex-1" aria-busy="true" />}>
            <ContinuousPdfViewer
              ref={viewerRef}
              pdfProxy={pdfProxy}
              zoom={zoom}
              rotation={rotation}
              nightPaper={darkMode && nightPaper}
              twoPageSpread={twoPageSpread}
              initialPage={activeMeta.lastPage}
              highlightPage={viewerHighlightPage}
              highlightPhrase={viewerHighlightPhrase}
              highlightSeq={highlightSeq}
              focusedHighlightId={viewerFocusedHighlightId}
              searchMatches={lensOpen && matches.length > 0 ? matches : undefined}
              searchQuery={lensOpen && matches.length > 0 ? lastSearchedQuery : undefined}
              savedHighlights={savedHighlights}
              preferredHighlightColor={lastHighlightColor}
              onVisiblePageChange={handleVisiblePageChange}
              onInternalLinkJump={(targetPage) => navigateWithHistory(targetPage)}
              onWheelZoom={handleWheelZoom}
              onAddHighlight={handleAddHighlight}
              onRecolorHighlight={handleRecolorHighlight}
              onDeleteHighlight={handleDeleteHighlight}
              onEditHighlightNote={handleEditHighlightNote}
              onAddNoteFromSelection={(page, text) =>
                handleOpenNoteComposer(page, `"${text.slice(0, 260)}"\n`)
              }
              onCopiedText={() => showToast(t("Copied to clipboard"))}
              autoFitWidth={autoFit}
              onAutoFitZoom={handleAutoFitZoom}
              onExplainSelection={(page, text) => handleExplainPageOrSelection(page, text)}
              onFindDefinition={(page, text) => handleFindDefinition(page, text)}
              onSearchSelection={(text) => {
                setQuery(text);
                runNeuralLocate(text);
              }}
              groundedRegion={viewerGroundedRegion}
              showLayoutBoxes={showLayoutBoxes}
              pageLayouts={pageLayoutsMap}
              snipMode={snipMode}
              onCaptureSnip={handleCaptureSnip}
              onCancelSnipMode={() => setSnipMode(false)}
            />
            <SplitReferencePane
              open={splitOpen}
              tab={splitTab}
              pdfProxy={pdfProxy}
              referencePage={splitPage}
              mainPage={currentPage}
              pageLabels={pageLabels}
              rotation={rotation}
              nightPaper={darkMode && nightPaper}
              snips={savedSnips}
              snipMode={snipMode}
              splitRatio={splitRatio}
              onChangeTab={setSplitTab}
              onChangeReferencePage={(p) =>
                setSplitPage(Math.max(1, Math.min(pdfProxy.numPages, p)))
              }
              onSwapWithMain={() => {
                const prevSplit = splitPage;
                const prevMain = currentPage;
                setSplitPage(prevMain);
                if (prevSplit !== prevMain) navigateWithHistory(prevSplit);
              }}
              onJumpMainToPage={(p) => {
                if (p !== currentPage) navigateWithHistory(p);
              }}
              onSyncFromMain={() => setSplitPage(currentPage)}
              onToggleSnipMode={handleToggleSnipMode}
              onCaptureSnip={handleCaptureSnip}
              onRenameSnip={handleRenameSnip}
              onTogglePinSnip={handleTogglePinSnip}
              onDeleteSnip={handleDeleteSnip}
              onCopySnipFeedback={(copied) =>
                showToast(copied ? t("Copied snip image") : t("Couldn't copy image in this browser"))
              }
              onSaveSnipLatex={handleSaveSnipLatex}
              onCopyLatexFeedback={(copied) =>
                showToast(copied ? t("Copied LaTeX") : t("The LaTeX is ready. Press Copy LaTeX to copy it."))
              }
              onResizeRatio={setSplitRatio}
              onClose={() => {
                setSplitOpen(false);
                setSnipMode(false);
              }}
            />
          </Suspense>
        ) : (
          /* Clean Modern Empty / Drop Screen */
          <main className="flex flex-1 flex-col items-center justify-between overflow-y-auto px-5 py-10 sm:py-14">
            <div />

            <div className="w-full max-w-lg space-y-6">
              <div className="rounded-2xl border border-[#e4e4e7] bg-[#ffffff] p-6 text-center shadow-[0_8px_30px_-12px_rgba(15,23,42,0.08)] sm:p-8 dark:border-[#27272a] dark:bg-[#16181d] dark:shadow-[0_12px_36px_-12px_rgba(0,0,0,0.45)]">
                <div className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-xl border border-[#e4e4e7] bg-[#f4f4f5] text-[#18181b] dark:border-[#2c303a] dark:bg-[#1e2128] dark:text-[#f4f4f5]">
                  <BookOpen className="h-5 w-5" />
                </div>

                <div className="space-y-2">
                  <h1 className="text-xl font-semibold tracking-tight text-[#18181b] dark:text-[#f4f4f5]">
                    {t("Open a PDF")}
                  </h1>
                  <p className="mx-auto max-w-sm text-sm leading-relaxed text-[#52525b] dark:text-[#a1a1aa]">
                    {t("Drop any PDF here, even a 900-page textbook. Describe what you remember about a page and jump straight to it.")}
                  </p>
                  <p className="text-xs text-[#71717a] dark:text-[#8a909e]">
                    {t("Your PDFs stay in this browser. Nothing is uploaded.")}
                  </p>
                </div>

                {pdfError && (
                  <p className="mt-4 rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3.5 py-2.5 text-xs text-[#b91c1c] dark:border-[#7f1d1d] dark:bg-[#2a1212] dark:text-[#fca5a5]">
                    {uiText(pdfError)}
                  </p>
                )}

                <div className="mt-6 flex flex-col items-center gap-3">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#18181b] px-5 text-sm font-medium text-white shadow-xs transition-all hover:bg-[#27272a] active:scale-[0.98] dark:bg-[#f4f4f5] dark:text-[#111216] dark:hover:bg-[#d4d4d8]"
                  >
                    <Upload className="h-4 w-4" />
                    {t("Open PDF")}
                  </button>

                  <div className="flex flex-wrap items-center justify-center gap-3 text-xs text-[#71717a] dark:text-[#a1a1aa]">
                    <button
                      type="button"
                      onClick={() => setShowUrlForm((v) => !v)}
                      className="inline-flex items-center gap-1 transition-colors hover:text-[#18181b] dark:hover:text-[#f4f4f5]"
                    >
                      <Link2 className="h-3.5 w-3.5" />
                      {t("Open from URL")}
                    </button>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={() => imageInputRef.current?.click()}
                      className="inline-flex items-center gap-1 transition-colors hover:text-[#18181b] dark:hover:text-[#f4f4f5]"
                    >
                      <ImageIcon className="h-3.5 w-3.5" />
                      {t("Image to text")}
                    </button>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={() => textInputRef.current?.click()}
                      className="inline-flex items-center gap-1 transition-colors hover:text-[#18181b] dark:hover:text-[#f4f4f5]"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      {t("Open Markdown / Text")}
                    </button>
                    {DEMO_BOOK_URL && (
                      <>
                        <span aria-hidden="true">·</span>
                        <button
                          type="button"
                          onClick={() => handleOpenRemoteUrl(DEMO_BOOK_URL, DEMO_BOOK_NAME)}
                          className="font-medium text-[#2563eb] hover:underline dark:text-[#60a5fa]"
                        >
                          {DEMO_BOOK_BYTES > 0
                            ? t("Try a 1,048-page MIT textbook (demo, {size})", { size: formatBytes(DEMO_BOOK_BYTES) })
                            : t("Try a 1,048-page MIT textbook (demo)")}
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {showUrlForm && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleOpenRemoteUrl(urlInput);
                    }}
                    className="mt-4 flex items-center gap-2"
                  >
                    <input
                      type="text"
                      inputMode="url"
                      autoCapitalize="off"
                      autoCorrect="off"
                      spellCheck={false}
                      required
                      aria-label={t("PDF link")}
                      enterKeyHint="go"
                      value={urlInput}
                      onChange={(e) => setUrlInput(e.target.value)}
                      placeholder={t("Paste a PDF link, e.g. example.com/paper.pdf")}
                      className="h-9 flex-1 rounded-lg border border-[#d4d4d8] bg-[#ffffff] px-3 text-xs text-[#18181b] focus:border-[#2563eb] focus:ring-2 focus:ring-[#2563eb]/15 focus:outline-none dark:border-[#333640] dark:bg-[#1e2128] dark:text-[#f4f4f5]"
                    />
                    <button
                      type="submit"
                      className="h-9 rounded-lg bg-[#2563eb] px-3.5 text-xs font-medium text-white transition-colors hover:bg-[#1d4ed8]"
                    >
                      {t("Open")}
                    </button>
                  </form>
                )}

                {showUrlForm && !PDF_PROXY_ON && (
                  <p className="mt-2 text-left text-xs text-[#71717a] dark:text-[#a1a1aa]">
                    {t("Many sites don't let other websites download their PDFs. If a link fails, download the file and open it with Open PDF.")}
                  </p>
                )}

                <div className="mt-6 space-y-1.5 border-t border-[#f0f0f2] pt-5 text-left text-xs text-[#52525b] dark:border-[#23252c] dark:text-[#a1a1aa]">
                  <p className="font-medium text-[#18181b] dark:text-[#e4e4e7]">
                    {t("Once a PDF is open, try searching for:")}
                  </p>
                  <ul className="list-disc space-y-1 pl-5">
                    <li>{t("solutions for 4.3 (or jump straight to printed pages like A75)")}</li>
                    <li>{t("the table comparing the results")}</li>
                    <li>{t("where entropy is defined")}</li>
                    <li>{t("\"proof by induction\" in quotes, to find those exact words and count them")}</li>
                  </ul>
                  <p className="pt-0.5 text-[#71717a] dark:text-[#8a909e]">
                    {t("Select any text to highlight it, add a note, or ask what it means.")}
                  </p>
                </div>
              </div>

              {recentFiles.length > 0 && (
                <div className="rounded-2xl border border-[#e4e4e7] bg-[#ffffff] p-4 text-left shadow-[0_4px_18px_-10px_rgba(15,23,42,0.06)] dark:border-[#27272a] dark:bg-[#16181d]">
                  <p className="mb-2 px-1 text-xs font-medium text-[#71717a] dark:text-[#a1a1aa]">
                    {t("Resume reading")}
                  </p>
                  <div className="max-h-72 space-y-1 overflow-y-auto">
                    {recentFiles.map((f) => {
                      const pct = readingProgressPercent(f.lastPage, f.pageCount);
                      const savedCount =
                        f.pinnedPages.length +
                        (f.highlights?.length || 0) +
                        (f.notes?.length || 0);
                      const confirming = confirmStartDeleteId === f.id;
                      return (
                        <div key={f.id} className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleOpenRecent(f.id)}
                            className="flex min-w-0 flex-1 flex-col gap-1.5 rounded-xl px-3 py-2 text-left text-xs transition-colors hover:bg-[#f4f4f5] dark:hover:bg-[#1e2128]"
                          >
                            <div className="flex w-full items-center justify-between gap-3">
                              <span className="flex min-w-0 items-center gap-2">
                                <FileText className="h-3.5 w-3.5 shrink-0 text-[#71717a]" />
                                <span className="truncate font-medium text-[#18181b] dark:text-[#f4f4f5]">
                                  {f.fileName}
                                </span>
                              </span>
                              <span className="font-code shrink-0 text-[11px] text-[#71717a] dark:text-[#a1a1aa]">
                                {t("p. {n}", { n: f.lastPage })}/{f.pageCount} · {pct}% · {formatBytes(f.fileSize)}
                                {savedCount > 0 ? ` · ${t("{n} saved", { n: savedCount })}` : ""}
                              </span>
                            </div>
                            <div className="h-1 w-full overflow-hidden rounded-full bg-[#ececef] dark:bg-[#252831]">
                              <div
                                className="h-full rounded-full bg-[#2563eb]/80 dark:bg-[#60a5fa]/80"
                                style={{ width: `${Math.max(2, pct)}%` }}
                              />
                            </div>
                          </button>
                          {confirming ? (
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmStartDeleteId(null);
                                void handleDeleteRecent(f.id);
                              }}
                              className="shrink-0 rounded-lg bg-[#dc2626] px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-[#b91c1c]"
                            >
                              {t("Remove?")}
                            </button>
                          ) : (
                            <button
                              type="button"
                              aria-label={t("Remove {name} from this browser", { name: f.fileName })}
                              title={t("Remove from this browser")}
                              onClick={() => setConfirmStartDeleteId(f.id)}
                              className="shrink-0 rounded-lg p-2 text-[#71717a] transition-colors hover:bg-[#f4f4f5] hover:text-[#b91c1c] dark:hover:bg-[#1e2128] dark:hover:text-[#fca5a5]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-[#71717a] dark:text-[#a1a1aa]">
                {recentFiles.length > 0 && (
                  <button
                    type="button"
                    onClick={handleBackupAnnotations}
                    className="hover:text-[#18181b] hover:underline dark:hover:text-[#f4f4f5]"
                  >
                    {t("Back up highlights and notes")}
                  </button>
                )}
                {recentFiles.length > 0 && <span aria-hidden="true">·</span>}
                <button
                  type="button"
                  onClick={() => backupInputRef.current?.click()}
                  className="hover:text-[#18181b] hover:underline dark:hover:text-[#f4f4f5]"
                >
                  {t("Import a backup")}
                </button>
                <input
                  ref={backupInputRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) void handleImportBackup(file);
                  }}
                />
              </div>
            </div>

            <footer className="pt-6 text-xs text-[#71717a] dark:text-[#71717a]">
              Huynh Nhat Huy
            </footer>
          </main>
        )}
      </div>

      {/* Search result and on-demand page summary */}
      {pdfProxy && activeMeta && (
        <Suspense fallback={null}>
          <ReaderLens
            visible={lensOpen}
            mode={lensMode}
            promptLabel={lensPromptLabel}
            targetPage={lensTargetPage}
            jumpBackPage={latestBackPage}
            pageLabels={pageLabels}
            toggleMinimizeSeq={lensToggleSeq}
            matches={matches}
            activeMatchIdx={activeMatchIdx}
            extractiveAnswer={extractiveAnswer}
            microBrief={microBrief}
            streamText={streamText}
            isStreaming={isStreaming}
            genDownloadPct={genDownloadPct}
            genError={genError ? uiText(genError) : null}
            error={searchError ? uiText(searchError) : null}
            indexingNotice={
              isIndexing && lensMode === "flip"
                ? t("Still reading pages ({done}/{total}) — results update if a stronger match appears.", {
                    done: indexedProgress.done,
                    total: indexedProgress.total,
                  })
                : null
            }
            betterMatch={
              betterMatch
                ? { page: betterMatch.page, label: betterMatch.label, reason: betterMatch.reason }
                : null
            }
            onJumpBetterMatch={() => {
              if (!betterMatch) return;
              const nextMatches = betterMatch.matches;
              const targetP = betterMatch.page;
              setBetterMatch(null);
              setMatches(nextMatches);
              setActiveMatchIdx(0);
              setHighlightSeq((s) => s + 1);
              setLensTargetPage(targetP);
              navigateWithHistory(targetP);
            }}
            onSelectMatch={selectMatchIndex}
            onJumpToCitation={(page, hl) => handleJumpToHighlight(page, hl)}
            onJumpBack={handleGoBack}
            onStop={() => {
              tinyLmRef.current?.stopGeneration();
              setIsStreaming(false);
            }}
            onRetryGen={handleRetryGen}
            onAskFollowUp={handleAskFollowUp}
            onAskWholeBook={(q) => {
              setQuery(q);
              runNeuralLocate(q);
            }}
            onOpenRelatedPages={(page) => {
              if (page !== currentPage) navigateWithHistory(page);
              setSidebarOpen(true);
              setMapFocusRequest({ seq: ++mapFocusSeqRef.current });
            }}
            onSaveToNotes={(page, content) => handleAddNote(page, content, "lm")}
            onExplainPage={(p) => handleExplainPageOrSelection(p, null)}
            onOpenInSplitView={(p) => handleOpenSplitPage(p)}
            onRequestAiRewrite={handleRequestAiRewrite}
            modelAsk={explainAsk ? formatModelSize(EXPLAIN_MODEL_BYTES) : null}
            onAcceptModel={handleAcceptExplainModel}
            onDeclineModel={handleDeclineExplainModel}
            aiSizeHint={
              generatorLoaded || getModelConsent("explain") === "yes"
                ? null
                : formatModelSize(EXPLAIN_MODEL_BYTES)
            }
            pageIsVietnamese={lensPageIsVietnamese}
            searchOffer={searchOfferVisible ? formatModelSize(SEARCH_MODEL_BYTES) : null}
            onAcceptSearchModel={handleAcceptSearchModel}
            onDeclineSearchModel={handleDeclineSearchModel}
            semanticClusters={semanticClusters}
            isCurrentPageScanned={isCurrentPageScanned}
            isOcrBusy={isOcrBusy}
            onRunOcrCurrentPage={() => void handleRunOcrCurrentPage()}
            onClose={() => {
              cancelPendingSearch();
              partialSearchRef.current = null;
              setBetterMatch(null);
              setIsStreaming(false);
              setLensOpen(false);
              setMicroBrief(null);
              setMatches([]);
              setSearchError(null);
              setGenError(null);
            }}
          />
        </Suspense>
      )}

      {/* Markdown & PDF Study Summary Export Modal (lazy-loaded on open) */}
      {exportOpen && pdfProxy && activeMeta && (
        <Suspense fallback={null}>
          <ExportModal
            open={exportOpen}
            onClose={() => setExportOpen(false)}
            meta={activeMeta}
            outline={outline}
            indexedPages={indexedPages}
            pageLabels={pageLabels}
            readPage={(n) => readPageForExport(pdfProxy, n)}
            pdf={pdfProxy}
            activeChapterRange={
              chapterContext.startPage !== null && chapterContext.endPage !== null
                ? {
                    title: chapterContext.title,
                    startPage: chapterContext.startPage,
                    endPage: chapterContext.endPage,
                  }
                : null
            }
          />
        </Suspense>
      )}

      {/* Keyboard Shortcuts Reference Modal (?, lazy-loaded on open) */}
      {shortcutsOpen && (
        <Suspense fallback={null}>
          <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
        </Suspense>
      )}
      {passwordAsk && (
        <PasswordPrompt
          key={`${passwordAsk.fileName}-${passwordAsk.wrongBefore}`}
          fileName={passwordAsk.fileName}
          wrongBefore={passwordAsk.wrongBefore}
          onSubmit={(password) => passwordAsk.answer(password)}
          onCancel={() => passwordAsk.answer(null)}
        />
      )}

      {/* Screen readers hear search results and errors, not only toasts */}
      <p className="sr-only" aria-live="polite" role="status">
        {searching
          ? t("Searching")
          : searchError
            ? uiText(searchError)
            : lastSearchedQuery
              ? matches.length > 0
                ? tn(matches.length, "{n} matching page. Best match on page {page}.", "{n} matching pages. Best match on page {page}.", { page: matches[0].page })
                : t("No matching pages.")
              : ""}
      </p>

      {/* Quiet Auto-Dismissing Micro-Toast with Undo Support */}
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed bottom-4 left-4 right-4 z-40 flex flex-col items-start gap-2 sm:right-auto"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            onMouseEnter={() => toastTimersRef.current.pause(toast.id)}
            onMouseLeave={() => toastTimersRef.current.resume(toast.id)}
            onFocus={() => toastTimersRef.current.pause(toast.id)}
            onBlur={() => toastTimersRef.current.resume(toast.id)}
            className="pointer-events-auto flex max-w-full items-center gap-2.5 rounded-lg border border-[#262626] bg-[#171717] px-3 py-1.5 text-xs text-white shadow-lg dark:border-[#3a3a3a] dark:bg-[#242424]"
          >
            <span>{toast.message}</span>
            {toast.onUndo && (
              <button
                type="button"
                onClick={() => {
                  toast.onUndo?.();
                  dismissToast(toast.id);
                }}
                className="shrink-0 py-1 font-medium text-[#60a5fa] hover:underline"
              >
                {toast.undoLabel || t("Undo")}
              </button>
            )}
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label={t("Dismiss")}
              className="-mr-1 shrink-0 rounded px-1 py-1 text-[#a3a3a3] hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        ))}
      </div>

      {/* Subtle Bottom Colophon + Keyboard Shortcuts Button when reading */}
      {pdfProxy && activeMeta && !zenMode && (
        <div className="fixed bottom-2.5 right-4 z-10 hidden items-center gap-2.5 text-[11px] md:flex text-[#6b6b6b]/80 dark:text-[#666666]">
          <button
            type="button"
            onClick={() => setShortcutsOpen(true)}
            title={t("Keyboard shortcuts (?)")}
            aria-label={t("Show keyboard shortcuts")}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-[#e5e5e5]/70 hover:text-[#171717] dark:hover:bg-[#262626] dark:hover:text-[#ededed]"
          >
            <Keyboard className="h-3 w-3" />
            <span className="font-code text-[11px]">?</span>
          </button>
          <span className="pointer-events-none select-none">Huynh Nhat Huy</span>
        </div>
      )}

      {/* Drag & Drop Overlay */}
      {dragOver && (
        <div className="pointer-events-none fixed inset-3 z-40 flex items-center justify-center rounded-xl border-2 border-dashed border-[#2563eb] bg-[#ffffff]/90 backdrop-blur-xs dark:border-[#60a5fa] dark:bg-[#161616]/90">
          <p className="text-sm font-medium text-[#171717] dark:text-[#ededed]">
            {t("Drop PDF to open")}
          </p>
        </div>
      )}
      {/* Library-wide search across all saved PDFs */}
      {librarySearchOpen && (
        <Suspense fallback={null}>
          <LibrarySearchModal
            open={librarySearchOpen}
            savedPdfs={recentFiles}
            onClose={() => setLibrarySearchOpen(false)}
            onSelectHit={(pdfId, page, q) => {
              void handleOpenRecent(pdfId).then(() => {
                setCurrentPage(page);
                if (q) setQuery(q);
              });
            }}
          />
        </Suspense>
      )}

      {/* Storage diagnostics cache inspector */}
      {storageOpen && (
        <Suspense fallback={null}>
          <StorageDiagnostics open={storageOpen} onClose={() => setStorageOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}
