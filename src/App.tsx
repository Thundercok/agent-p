import React, { useCallback, useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  FileText,
  Link2,
  Loader2,
  Minus,
  Moon,
  PanelLeft,
  Plus,
  Search,
  Sun,
  Upload,
  X,
} from "lucide-react";
import type { IndexedPage, OutlineItem, PageMatch, StoredPdfMeta } from "./types";
import {
  extractPdfOutline,
  formatBytes,
  indexPdfProgressively,
  openPdfDocument,
} from "./lib/pdfEngine";
import { locatePagesLocally } from "./lib/localPageLocator";
import {
  deleteStoredPdf,
  listStoredPdfs,
  loadStoredPdf,
  saveStoredPageIndex,
  saveStoredPdf,
  updateStoredMeta,
} from "./lib/pdfStorage";
import {
  ContinuousPdfViewer,
  type ContinuousPdfViewerHandle,
} from "./components/ContinuousPdfViewer";
import { ContentsSidebar } from "./components/ContentsSidebar";

const THEME_KEY = "pdf_reader_theme_v1";
const LAST_OPEN_KEY = "pdf_reader_last_doc_v1";
const SAMPLE_REAL_PDF_URL = "https://arxiv.org/pdf/1706.03762.pdf";

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem(THEME_KEY) === "dark";
    } catch {
      return false;
    }
  });

  // Document state
  const [recentFiles, setRecentFiles] = useState<StoredPdfMeta[]>([]);
  const [activeMeta, setActiveMeta] = useState<StoredPdfMeta | null>(null);
  const [pdfProxy, setPdfProxy] = useState<PDFDocumentProxy | null>(null);
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  // Reading state
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [zoom, setZoom] = useState(1.1);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  // URL loader state on empty screen
  const [urlInput, setUrlInput] = useState("");
  const [showUrlForm, setShowUrlForm] = useState(false);

  // Background progressive page & layout indexing for massive PDFs (e.g. 900 pages)
  const indexedPagesRef = useRef<IndexedPage[]>([]);
  const [indexedProgress, setIndexedProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: 0,
  });

  // Zero-LLM Describe-to-Flip search state
  const [query, setQuery] = useState("");
  const [lastSearchedQuery, setLastSearchedQuery] = useState("");
  const [searchError, setSearchError] = useState<string | null>(null);
  const [matches, setMatches] = useState<PageMatch[]>([]);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  const viewerRef = useRef<ContinuousPdfViewerHandle | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const proxyRef = useRef<PDFDocumentProxy | null>(null);
  const indexAbortRef = useRef<AbortController | null>(null);
  const metaSaveTimerRef = useRef<number | null>(null);
  const activeMetaRef = useRef<StoredPdfMeta | null>(null);

  activeMetaRef.current = activeMeta;

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add("dark");
    else root.classList.remove("dark");
    try {
      localStorage.setItem(THEME_KEY, darkMode ? "dark" : "light");
    } catch {
      // ignore
    }
  }, [darkMode]);

  const refreshRecentList = useCallback(async () => {
    const list = await listStoredPdfs();
    setRecentFiles(list);
    return list;
  }, []);

  const mountPdf = useCallback(
    async (
      meta: StoredPdfMeta,
      bytes: Uint8Array,
      cachedPages?: IndexedPage[],
      persistNew = false
    ) => {
      indexAbortRef.current?.abort();
      setLoadingPdf(true);
      setPdfError(null);
      setMatches([]);
      setSearchError(null);
      setQuery("");
      setLastSearchedQuery("");

      try {
        const proxy = await openPdfDocument(bytes);
        if (proxyRef.current) {
          proxyRef.current.destroy().catch(() => undefined);
        }
        proxyRef.current = proxy;

        const normalizedMeta: StoredPdfMeta = {
          ...meta,
          pageCount: proxy.numPages,
          lastPage: Math.max(1, Math.min(proxy.numPages, meta.lastPage || 1)),
          openedAt: Date.now(),
        };

        if (persistNew) {
          await saveStoredPdf(normalizedMeta, bytes);
        } else {
          await updateStoredMeta(normalizedMeta);
        }

        try {
          localStorage.setItem(LAST_OPEN_KEY, normalizedMeta.id);
        } catch {
          // ignore
        }

        setActiveMeta(normalizedMeta);
        setPdfProxy(proxy);
        setCurrentPage(normalizedMeta.lastPage);
        setPageInput(String(normalizedMeta.lastPage));
        setZoom(normalizedMeta.zoom || 1.1);
        setLoadingPdf(false);

        refreshRecentList();

        // Extract real PDF Table of Contents in parallel (non-blocking)
        extractPdfOutline(proxy).then((toc) => {
          if (proxyRef.current === proxy) {
            setOutline(toc);
          }
        });

        // Progressive background indexing (instant if already cached in IndexedDB)
        const controller = new AbortController();
        indexAbortRef.current = controller;
        indexedPagesRef.current = cachedPages ? [...cachedPages] : [];
        setIndexedProgress({
          done: cachedPages?.length === proxy.numPages ? proxy.numPages : 0,
          total: proxy.numPages,
        });

        indexPdfProgressively(
          proxy,
          cachedPages,
          (done, total, pages) => {
            if (controller.signal.aborted) return;
            indexedPagesRef.current = pages;
            setIndexedProgress({ done, total });
          },
          controller.signal
        ).then((finalPages) => {
          if (!controller.signal.aborted && finalPages.length === proxy.numPages) {
            indexedPagesRef.current = finalPages;
            saveStoredPageIndex(normalizedMeta.id, finalPages);
          }
        });
      } catch (err) {
        setPdfError(
          err instanceof Error
            ? err.message
            : "Could not read this file. Make sure it is a valid, unencrypted PDF."
        );
        setLoadingPdf(false);
      }
    },
    [refreshRecentList]
  );

  // Auto-reopen the last PDF right at the exact page the user left off
  useEffect(() => {
    let active = true;
    async function boot() {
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
      const stored = await loadStoredPdf(chosenId);
      if (active && stored) {
        await mountPdf(stored.meta, stored.bytes, stored.indexedPages, false);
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

  // Global keyboard shortcuts: Cmd/Ctrl+K or / focuses Describe-to-Flip
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === "k" || e.key.toLowerCase() === "f")) {
        if (pdfProxy) {
          e.preventDefault();
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }
        return;
      }

      if (!inInput && e.key === "/" && pdfProxy) {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      if (e.key === "Escape") {
        if (matches.length > 0 || searchError) {
          setMatches([]);
          setSearchError(null);
          searchInputRef.current?.blur();
        }
        return;
      }

      if (inInput || !pdfProxy) return;

      if ((e.metaKey || e.ctrlKey) && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        setZoom((z) => Math.min(2.4, +(z + 0.15).toFixed(2)));
      } else if ((e.metaKey || e.ctrlKey) && e.key === "-") {
        e.preventDefault();
        setZoom((z) => Math.max(0.6, +(z - 0.15).toFixed(2)));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pdfProxy, matches.length, searchError]);

  const scheduleMetaSave = useCallback((patch: Partial<StoredPdfMeta>) => {
    const current = activeMetaRef.current;
    if (!current) return;
    const updated: StoredPdfMeta = { ...current, ...patch };
    activeMetaRef.current = updated;
    setActiveMeta(updated);

    if (metaSaveTimerRef.current) {
      window.clearTimeout(metaSaveTimerRef.current);
    }
    metaSaveTimerRef.current = window.setTimeout(() => {
      updateStoredMeta(updated);
      setRecentFiles((prev) =>
        prev.map((f) => (f.id === updated.id ? updated : f))
      );
    }, 350);
  }, []);

  const handleVisiblePageChange = useCallback(
    (page: number) => {
      setCurrentPage((prev) => {
        if (prev === page) return prev;
        setPageInput(String(page));
        scheduleMetaSave({ lastPage: page });
        return page;
      });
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

  const handleOpenLocalFile = useCallback(
    async (file: File) => {
      if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
        setPdfError("Please choose a valid .pdf file.");
        return;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      // Reuse existing record ID if same filename + exact size so reading memory is preserved
      const existing = recentFiles.find(
        (f) => f.fileName === file.name && f.fileSize === file.size
      );
      if (existing) {
        const stored = await loadStoredPdf(existing.id);
        await mountPdf(existing, bytes, stored?.indexedPages, false);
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
      await mountPdf(meta, bytes, undefined, true);
    },
    [recentFiles, mountPdf]
  );

  const handleOpenRemoteUrl = async (rawUrl: string) => {
    const trimmed = rawUrl.trim();
    if (!trimmed) return;
    setLoadingPdf(true);
    setPdfError(null);

    try {
      const res = await fetch(`/api/fetch-pdf?url=${encodeURIComponent(trimmed)}`);
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `Failed to fetch PDF (${res.status})`);
      }
      const buf = await res.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const urlObj = new URL(trimmed);
      const baseName = urlObj.pathname.split("/").pop() || "document.pdf";
      const fileName = baseName.toLowerCase().endsWith(".pdf")
        ? baseName
        : `${baseName}.pdf`;

      const meta: StoredPdfMeta = {
        id: `url-${Date.now()}`,
        fileName,
        fileSize: bytes.byteLength,
        pageCount: 1,
        lastPage: 1,
        zoom: 1.1,
        pinnedPages: [],
        openedAt: Date.now(),
      };
      setShowUrlForm(false);
      setUrlInput("");
      await mountPdf(meta, bytes, undefined, true);
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : "Could not load remote PDF.");
      setLoadingPdf(false);
    }
  };

  const handleOpenRecent = async (id: string) => {
    const stored = await loadStoredPdf(id);
    if (!stored) return;
    await mountPdf(stored.meta, stored.bytes, stored.indexedPages, false);
  };

  const handleDeleteRecent = async (id: string) => {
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
        setMatches([]);
      }
    }
  };

  const togglePinPage = (page: number) => {
    if (!activeMeta) return;
    const exists = activeMeta.pinnedPages.includes(page);
    const next = exists
      ? activeMeta.pinnedPages.filter((p) => p !== page)
      : [...activeMeta.pinnedPages, page].sort((a, b) => a - b);
    scheduleMetaSave({ pinnedPages: next });
  };

  const selectMatchIndex = useCallback(
    (idx: number) => {
      if (matches.length === 0) return;
      const wrapped = (idx + matches.length) % matches.length;
      setActiveMatchIdx(wrapped);
      jumpToPage(matches[wrapped].page);
    },
    [matches, jumpToPage]
  );

  const waitingForIndexRef = useRef<string | null>(null);

  // Instant Zero-LLM Describe-to-Flip search (100% local, zero API keys)
  const runLocalLocate = useCallback(
    (cleanQuery: string) => {
      if (!pdfProxy) return;
      const found = locatePagesLocally(
        cleanQuery,
        indexedPagesRef.current,
        outline,
        pdfProxy.numPages
      );
      setLastSearchedQuery(cleanQuery);

      if (found.length === 0) {
        setMatches([]);
        if (indexedProgress.total > 0 && indexedProgress.done < indexedProgress.total) {
          waitingForIndexRef.current = cleanQuery;
          setSearchError(
            `No match in pages 1–${indexedProgress.done} yet — still indexing (${indexedProgress.done}/${indexedProgress.total})…`
          );
        } else {
          waitingForIndexRef.current = null;
          setSearchError("No page matched that description.");
        }
        return;
      }

      waitingForIndexRef.current = null;
      setSearchError(null);
      setMatches(found);
      setActiveMatchIdx(0);
      jumpToPage(found[0].page);
    },
    [pdfProxy, outline, indexedProgress.done, indexedProgress.total, jumpToPage]
  );

  // If the user searched while a huge PDF was still indexing and nothing matched yet, auto-retry once indexing finishes
  useEffect(() => {
    if (
      pdfProxy &&
      waitingForIndexRef.current &&
      indexedProgress.total > 0 &&
      indexedProgress.done === indexedProgress.total
    ) {
      const pending = waitingForIndexRef.current;
      waitingForIndexRef.current = null;
      runLocalLocate(pending);
    }
  }, [pdfProxy, indexedProgress.done, indexedProgress.total, runLocalLocate]);

  const handleLocatePage = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pdfProxy || !activeMeta) return;
    const cleanQuery = query.trim();
    if (!cleanQuery) {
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

    runLocalLocate(cleanQuery);
  };

  const activeMatch = matches[activeMatchIdx] || null;
  const isPinned = Boolean(activeMeta?.pinnedPages.includes(currentPage));
  const isIndexing =
    indexedProgress.total > 0 && indexedProgress.done < indexedProgress.total;

  return (
    <div
      className="relative flex h-screen flex-col overflow-hidden bg-[#f4f4f4] text-[#171717] dark:bg-[#111111] dark:text-[#ededed]"
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragOver) setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const file = e.dataTransfer.files?.[0];
        if (file) handleOpenLocalFile(file);
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleOpenLocalFile(f);
          e.target.value = "";
        }}
      />

      {/* Seamless Single-Row Reader Toolbar */}
      <header className="z-20 flex h-12 shrink-0 items-center justify-between gap-4 border-b border-[#e5e5e5] bg-[#ffffff] px-3 dark:border-[#262626] dark:bg-[#161616]">
        {/* Left: Contents toggle + File name */}
        <div className="flex items-center gap-2 min-w-0 max-w-[260px]">
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            title="Table of contents, pinned pages & recent files"
            aria-label="Toggle contents sidebar"
            className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md transition-colors ${
              sidebarOpen
                ? "bg-[#f0f0f0] text-[#171717] dark:bg-[#262626] dark:text-[#f5f5f5]"
                : "text-[#525252] hover:bg-[#f5f5f5] hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:bg-[#222222] dark:hover:text-[#f5f5f5]"
            }`}
          >
            <PanelLeft className="h-4 w-4" />
          </button>

          <span className="truncate text-xs font-medium text-[#171717] dark:text-[#ededed]">
            {activeMeta ? activeMeta.fileName : "PDF Reader"}
          </span>
        </div>

        {/* Center: Describe-to-Flip Search Bar */}
        {pdfProxy && activeMeta ? (
          <form
            onSubmit={handleLocatePage}
            className="relative flex flex-1 max-w-xl items-center"
          >
            <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[#737373] dark:text-[#a3a3a3]" />

            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Describe the page you're looking for… e.g. 'the page that it concludes' (⌘K)"
              aria-label="Describe the page to jump to"
              className="h-8 w-full rounded-lg border border-[#e5e5e5] bg-[#f8f8f8] pl-8 pr-20 text-xs text-[#171717] placeholder:text-[#737373] focus:border-[#2563eb] focus:bg-[#ffffff] focus:outline-none dark:border-[#2e2e2e] dark:bg-[#1f1f1f] dark:text-[#ededed] dark:placeholder:text-[#8a8a8a] dark:focus:border-[#60a5fa] dark:focus:bg-[#161616]"
            />

            <div className="absolute right-2 flex items-center gap-1.5">
              {isIndexing && (
                <span className="font-code text-[10px] text-[#737373] dark:text-[#a3a3a3]">
                  {indexedProgress.done}/{indexedProgress.total}
                </span>
              )}
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setLastSearchedQuery("");
                    setMatches([]);
                    setSearchError(null);
                  }}
                  aria-label="Clear search"
                  className="rounded p-0.5 text-[#737373] hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:text-[#ededed]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </form>
        ) : (
          <div className="flex-1" />
        )}

        {/* Right: Minimal Page, Zoom, Pin, Theme, Open */}
        <div className="flex items-center gap-1 shrink-0">
          {pdfProxy && activeMeta && (
            <>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const n = parseInt(pageInput, 10);
                  if (!Number.isNaN(n)) jumpToPage(n);
                  else setPageInput(String(currentPage));
                }}
                className="hidden sm:flex items-center gap-1 pr-1"
              >
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="Current page"
                  value={pageInput}
                  onChange={(e) => setPageInput(e.target.value)}
                  onBlur={() => {
                    const n = parseInt(pageInput, 10);
                    if (!Number.isNaN(n) && n !== currentPage) jumpToPage(n);
                    else setPageInput(String(currentPage));
                  }}
                  className="font-code h-7 w-10 rounded border border-transparent bg-[#f4f4f4] text-center text-xs text-[#171717] focus:border-[#2563eb] focus:bg-[#ffffff] focus:outline-none dark:bg-[#222222] dark:text-[#ededed] dark:focus:border-[#60a5fa]"
                />
                <span className="font-code text-xs text-[#737373] dark:text-[#a3a3a3]">
                  / {pdfProxy.numPages}
                </span>
              </form>

              <button
                type="button"
                onClick={() => {
                  const next = Math.max(0.6, +(zoom - 0.15).toFixed(2));
                  setZoom(next);
                  scheduleMetaSave({ zoom: next });
                }}
                aria-label="Zoom out"
                className="hidden md:inline-flex h-7 w-7 items-center justify-center rounded-md text-[#525252] hover:bg-[#f0f0f0] dark:text-[#a3a3a3] dark:hover:bg-[#262626]"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <span className="hidden md:inline font-code w-10 text-center text-[11px] text-[#525252] dark:text-[#a3a3a3]">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => {
                  const next = Math.min(2.4, +(zoom + 0.15).toFixed(2));
                  setZoom(next);
                  scheduleMetaSave({ zoom: next });
                }}
                aria-label="Zoom in"
                className="hidden md:inline-flex h-7 w-7 items-center justify-center rounded-md text-[#525252] hover:bg-[#f0f0f0] dark:text-[#a3a3a3] dark:hover:bg-[#262626]"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                onClick={() => togglePinPage(currentPage)}
                title={isPinned ? "Unpin page" : "Pin page for quick resume"}
                aria-label="Pin current page"
                className={`inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
                  isPinned
                    ? "text-[#2563eb] dark:text-[#60a5fa]"
                    : "text-[#525252] hover:bg-[#f0f0f0] dark:text-[#a3a3a3] dark:hover:bg-[#262626]"
                }`}
              >
                <Bookmark className={`h-3.5 w-3.5 ${isPinned ? "fill-current" : ""}`} />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            aria-label={darkMode ? "Switch to light mode" : "Switch to dark mode"}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#525252] hover:bg-[#f0f0f0] dark:text-[#a3a3a3] dark:hover:bg-[#262626]"
          >
            {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="ml-1 inline-flex h-8 items-center gap-1.5 rounded-md bg-[#171717] px-3 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#333333] dark:bg-[#ededed] dark:text-[#111111] dark:hover:bg-[#d4d4d4]"
          >
            <Upload className="h-3.5 w-3.5" />
            Open PDF
          </button>
        </div>
      </header>

      {/* Whisper-quiet Describe-to-Flip Match Strip (only appears when matches or error exist) */}
      {(activeMatch || searchError) && (
        <div className="z-10 flex items-center justify-between gap-4 border-b border-[#e5e5e5] bg-[#fafafa] px-4 py-1.5 text-xs dark:border-[#262626] dark:bg-[#1a1a1a]">
          {searchError ? (
            <span className="text-[#dc2626] dark:text-[#f87171]">{searchError}</span>
          ) : activeMatch ? (
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <div className="flex items-center gap-1 shrink-0">
                {matches.map((m, idx) => (
                  <button
                    key={`${m.page}-${idx}`}
                    type="button"
                    onClick={() => selectMatchIndex(idx)}
                    className={`font-code rounded px-1.5 py-0.5 text-[11px] transition-colors ${
                      idx === activeMatchIdx
                        ? "bg-[#2563eb] font-medium text-white dark:bg-[#60a5fa] dark:text-[#111111]"
                        : "text-[#525252] hover:bg-[#eaeaea] dark:text-[#a3a3a3] dark:hover:bg-[#2a2a2a]"
                    }`}
                  >
                    p.{m.page}
                  </button>
                ))}
              </div>

              <span className="truncate text-[#404040] dark:text-[#d4d4d4]">
                {activeMatch.reason}
              </span>
            </div>
          ) : null}

          <div className="flex items-center gap-1 shrink-0">
            {matches.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => selectMatchIndex(activeMatchIdx - 1)}
                  aria-label="Previous match"
                  className="inline-flex h-6 w-6 items-center justify-center rounded text-[#525252] hover:bg-[#eaeaea] dark:text-[#a3a3a3] dark:hover:bg-[#2a2a2a]"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => selectMatchIndex(activeMatchIdx + 1)}
                  aria-label="Next match"
                  className="inline-flex h-6 w-6 items-center justify-center rounded text-[#525252] hover:bg-[#eaeaea] dark:text-[#a3a3a3] dark:hover:bg-[#2a2a2a]"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                setMatches([]);
                setSearchError(null);
              }}
              aria-label="Dismiss match bar"
              className="inline-flex h-6 w-6 items-center justify-center rounded text-[#737373] hover:bg-[#eaeaea] dark:text-[#a3a3a3] dark:hover:bg-[#2a2a2a]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Workspace Body */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        <ContentsSidebar
          open={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          outline={outline}
          currentPage={currentPage}
          pinnedPages={activeMeta?.pinnedPages || []}
          recentFiles={recentFiles}
          activeFileId={activeMeta?.id || null}
          onJumpToPage={jumpToPage}
          onTogglePin={togglePinPage}
          onOpenRecent={handleOpenRecent}
          onDeleteRecent={handleDeleteRecent}
        />

        {loadingPdf ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3">
            <Loader2 className="h-5 w-5 animate-spin text-[#525252] dark:text-[#a3a3a3]" />
            <p className="text-xs text-[#737373] dark:text-[#a3a3a3]">Opening PDF…</p>
          </div>
        ) : pdfProxy && activeMeta ? (
          <ContinuousPdfViewer
            ref={viewerRef}
            pdfProxy={pdfProxy}
            zoom={zoom}
            initialPage={activeMeta.lastPage}
            highlightPage={activeMatch?.page ?? null}
            highlightPhrase={activeMatch?.highlight ?? ""}
            onVisiblePageChange={handleVisiblePageChange}
          />
        ) : (
          /* Minimal Empty / Drop Screen */
          <main className="flex flex-1 flex-col items-center justify-between px-6 py-12">
            <div />

            <div className="w-full max-w-md space-y-6 text-center">
              <div className="space-y-2">
                <h1 className="text-xl font-semibold tracking-tight text-[#171717] dark:text-[#ededed]">
                  Open a PDF
                </h1>
                <p className="text-sm leading-relaxed text-[#666666] dark:text-[#a3a3a3]">
                  Drop any PDF here—even a 900-page textbook. Describe what you remember
                  about a page and jump straight to it.
                </p>
              </div>

              {pdfError && (
                <p className="rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3.5 py-2.5 text-xs text-[#b91c1c] dark:border-[#7f1d1d] dark:bg-[#2a1212] dark:text-[#fca5a5]">
                  {pdfError}
                </p>
              )}

              <div className="flex flex-col items-center gap-3">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#171717] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#333333] dark:bg-[#ededed] dark:text-[#111111] dark:hover:bg-[#d4d4d4]"
                >
                  <Upload className="h-4 w-4" />
                  Choose PDF file
                </button>

                <div className="flex items-center gap-3 text-xs text-[#737373] dark:text-[#a3a3a3]">
                  <button
                    type="button"
                    onClick={() => setShowUrlForm((v) => !v)}
                    className="inline-flex items-center gap-1 hover:text-[#171717] dark:hover:text-[#ededed]"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    Open from URL
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => handleOpenRemoteUrl(SAMPLE_REAL_PDF_URL)}
                    className="hover:text-[#171717] dark:hover:text-[#ededed]"
                  >
                    Load sample arXiv paper (15p)
                  </button>
                </div>
              </div>

              {showUrlForm && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleOpenRemoteUrl(urlInput);
                  }}
                  className="flex items-center gap-2 pt-1"
                >
                  <input
                    type="url"
                    required
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="https://arxiv.org/pdf/1706.03762.pdf"
                    className="h-9 flex-1 rounded-lg border border-[#d4d4d4] bg-[#ffffff] px-3 text-xs text-[#171717] focus:border-[#2563eb] focus:outline-none dark:border-[#333333] dark:bg-[#1a1a1a] dark:text-[#ededed]"
                  />
                  <button
                    type="submit"
                    className="h-9 rounded-lg bg-[#2563eb] px-3.5 text-xs font-medium text-white hover:bg-[#1d4ed8]"
                  >
                    Load
                  </button>
                </form>
              )}

              {recentFiles.length > 0 && (
                <div className="border-t border-[#e5e5e5] pt-5 text-left dark:border-[#262626]">
                  <p className="mb-2 text-xs font-medium text-[#737373] dark:text-[#a3a3a3]">
                    Resume reading
                  </p>
                  <div className="space-y-1">
                    {recentFiles.slice(0, 4).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => handleOpenRecent(f.id)}
                        className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-xs transition-colors hover:bg-[#eaeaea] dark:hover:bg-[#1e1e1e]"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <FileText className="h-3.5 w-3.5 shrink-0 text-[#737373]" />
                          <span className="truncate font-medium text-[#171717] dark:text-[#ededed]">
                            {f.fileName}
                          </span>
                        </span>
                        <span className="font-code shrink-0 text-[11px] text-[#737373] dark:text-[#a3a3a3]">
                          p.{f.lastPage}/{f.pageCount} · {formatBytes(f.fileSize)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <footer className="text-xs text-[#8a8a8a] dark:text-[#666666]">
              Huynh Nhat Huy
            </footer>
          </main>
        )}
      </div>

      {/* Subtle Bottom Colophon when reading */}
      {pdfProxy && activeMeta && (
        <div className="pointer-events-none fixed bottom-2.5 right-4 z-10 text-[11px] text-[#8a8a8a]/80 dark:text-[#666666]">
          Huynh Nhat Huy
        </div>
      )}

      {/* Drag & Drop Overlay */}
      {dragOver && (
        <div className="pointer-events-none fixed inset-3 z-40 flex items-center justify-center rounded-xl border-2 border-dashed border-[#2563eb] bg-[#ffffff]/90 backdrop-blur-xs dark:border-[#60a5fa] dark:bg-[#161616]/90">
          <p className="text-sm font-medium text-[#171717] dark:text-[#ededed]">
            Drop PDF to open
          </p>
        </div>
      )}
    </div>
  );
}
