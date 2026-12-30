import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import {
  Database,
  FileText,
  Image as ImageIcon,
  Loader2,
  Moon,
  Search,
  Sun,
  Trash2,
  Upload,
} from "lucide-react";
import type { StoredPdfMeta } from "./types";
import type { AppInitialAction } from "./App";
import { deleteStoredPdf, listStoredPdfsChecked } from "./lib/pdfStorage";
import { UNIFIED_FILE_ACCEPT } from "./lib/unifiedFileFilter";
import { getLang, setLang, t, useLang } from "./lib/i18n";
import { ReaderShellFallback } from "./components/ReaderShellFallback";

// One import shared by lazy() and the sample button, so a sample's download and the reader's
// code load at the same time instead of one after the other.
const loadReaderApp = () => import("./App");
const ReaderApp = lazy(loadReaderApp);
const LibrarySearchModal = lazy(() =>
  import("./components/LibrarySearchModal").then((m) => ({ default: m.LibrarySearchModal }))
);
const StorageDiagnostics = lazy(() =>
  import("./components/StorageDiagnostics").then((m) => ({ default: m.StorageDiagnostics }))
);

const THEME_KEY = "pdf_reader_theme_v1";

interface ReadySamplePdf {
  id: string;
  fileName: string;
  title: string;
  detailKey: string;
  url: string;
}

const READY_SAMPLES: ReadySamplePdf[] = [
  {
    id: "gemini-1-5",
    fileName: "gemini-1-5-report.pdf",
    title: "Gemini 1.5 Technical Report",
    detailKey: "154 pp · multimodal, tables & math · 6.9 MB",
    url: `${import.meta.env.BASE_URL}samples/gemini-1-5-report.pdf`,
  },
  {
    id: "deepseek-v3",
    fileName: "deepseek-v3-technical-report.pdf",
    title: "DeepSeek-V3 Technical Report",
    detailKey: "53 pp · tables, MoE & formulas · 1.8 MB",
    url: `${import.meta.env.BASE_URL}samples/deepseek-v3-technical-report.pdf`,
  },
  {
    id: "attention",
    fileName: "attention-is-all-you-need.pdf",
    title: "Attention Is All You Need",
    detailKey: "15 pp · diagrams & math · 2.2 MB",
    url: `${import.meta.env.BASE_URL}samples/attention-is-all-you-need.pdf`,
  },
];

function formatShortSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function progressPercent(lastPage: number, pageCount: number): number {
  if (pageCount <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((lastPage / pageCount) * 100)));
}

function shouldBootDirectlyIntoReader(): boolean {
  if (typeof window === "undefined") return false;
  if (window.location.search.includes("pdf=") || window.location.search.includes("url=")) {
    return true;
  }
  return window.location.hash.length > 1;
}

/**
 * Lightweight cold-start shell matching Agent-P's quiet paper-editorial visual language.
 * Keeps initial JS tiny while giving instant access to saved books, library search,
 * storage cache controls, and real bundled benchmark PDFs.
 */
export default function StartShell() {
  const lang = useLang();
  const [readerActive, setReaderActive] = useState<boolean>(() => shouldBootDirectlyIntoReader());
  const [initialAction, setInitialAction] = useState<AppInitialAction | null>(null);
  const [recentFiles, setRecentFiles] = useState<StoredPdfMeta[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [librarySearchOpen, setLibrarySearchOpen] = useState(false);
  const [storageOpen, setStorageOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [loadingSampleId, setLoadingSampleId] = useState<string | null>(null);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === "dark") return true;
      if (saved === "light") return false;
      return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
    } catch {
      return false;
    }
  });

  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const textInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
    try {
      localStorage.setItem(THEME_KEY, darkMode ? "dark" : "light");
    } catch {
      // ignore storage errors
    }
  }, [darkMode]);

  const refreshLibrary = useCallback(() => {
    listStoredPdfsChecked()
      .then((res) => setRecentFiles(res.items))
      .catch(() => setRecentFiles([]));
  }, []);

  useEffect(() => {
    if (!readerActive) refreshLibrary();
  }, [readerActive, refreshLibrary]);

  const openFiles = useCallback((files: FileList | File[] | null | undefined) => {
    const arr = files ? Array.from(files) : [];
    if (arr.length === 0) return;
    setInitialAction({ kind: "files", files: arr });
    setReaderActive(true);
  }, []);

  const openRecent = useCallback((id: string, page?: number, query?: string) => {
    setInitialAction({ kind: "recent", id, page, query });
    setReaderActive(true);
  }, []);

  const openSample = useCallback(async (sample: ReadySamplePdf) => {
    setSampleError(null);
    setLoadingSampleId(sample.id);
    void loadReaderApp().catch(() => undefined);
    try {
      const res = await fetch(sample.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const file = new File([blob], sample.fileName, { type: "application/pdf" });
      setInitialAction({ kind: "files", files: [file] });
      setReaderActive(true);
    } catch {
      setSampleError(sample.id);
    } finally {
      setLoadingSampleId(null);
    }
  }, []);

  const handleDelete = useCallback(
    async (id: string) => {
      setConfirmDeleteId(null);
      await deleteStoredPdf(id);
      refreshLibrary();
    },
    [refreshLibrary]
  );

  if (readerActive) {
    const openingName =
      initialAction?.kind === "files"
        ? initialAction.files[0]?.name
        : initialAction?.kind === "recent"
        ? recentFiles.find((f) => f.id === initialAction.id)?.fileName
        : undefined;
    return (
      <Suspense fallback={<ReaderShellFallback fileName={openingName} />}>
        <ReaderApp initialAction={initialAction} />
      </Suspense>
    );
  }

  return (
    <div
      className="flex min-h-screen flex-col bg-[#f4f4f4] text-[#171717] transition-colors dark:bg-[#111111] dark:text-[#ededed]"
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
        openFiles(e.dataTransfer?.files);
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={UNIFIED_FILE_ACCEPT}
        className="hidden"
        onChange={(e) => {
          openFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={imageInputRef}
        type="file"
        multiple
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          openFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={textInputRef}
        type="file"
        accept=".txt,.md,.markdown,text/plain,text/markdown"
        className="hidden"
        onChange={(e) => {
          openFiles(e.target.files);
          e.target.value = "";
        }}
      />

      {/* Quiet Top Chrome */}
      <header className="flex h-12 shrink-0 items-center justify-between px-4 sm:px-6">
        <span className="text-[13px] font-semibold tracking-tight text-[#18181b] dark:text-[#f4f4f5]">
          {"Agent-P"}
        </span>
        <div className="flex items-center gap-0.5 text-[#52525b] dark:text-[#a1a1aa]">
          {recentFiles.length > 0 && (
            <button
              type="button"
              onClick={() => setLibrarySearchOpen(true)}
              aria-label={t("Search all saved PDFs")}
              title={t("Search all saved PDFs")}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[#e5e5e7] hover:text-[#18181b] dark:hover:bg-[#1f2128] dark:hover:text-[#f4f4f5]"
            >
              <Search className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setStorageOpen(true)}
            aria-label={t("Storage diagnostics")}
            title={t("Storage diagnostics")}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[#e5e5e7] hover:text-[#18181b] dark:hover:bg-[#1f2128] dark:hover:text-[#f4f4f5]"
          >
            <Database className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setLang(getLang() === "vi" ? "en" : "vi")}
            aria-label={lang === "vi" ? t("Switch to English") : t("Switch to Vietnamese")}
            className="inline-flex h-8 items-center rounded-lg px-2 text-xs font-medium transition-colors hover:bg-[#e5e5e7] hover:text-[#18181b] dark:hover:bg-[#1f2128] dark:hover:text-[#f4f4f5]"
          >
            {lang === "vi" ? "EN" : "VI"}
          </button>
          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            aria-label={darkMode ? t("Light mode") : t("Dark mode")}
            title={darkMode ? t("Light mode") : t("Dark mode")}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[#e5e5e7] hover:text-[#18181b] dark:hover:bg-[#1f2128] dark:hover:text-[#f4f4f5]"
          >
            {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </header>

      {/* Main Editorial Surface */}
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center px-5 pb-12 pt-4">
        <div className="space-y-8">
          {/* Primary Opening Area — typography-first, no dashed template card */}
          <section className="space-y-5">
            <div className="space-y-2">
              <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.025em] text-[#18181b] sm:text-[32px] dark:text-[#f4f4f5]">
                {t("Open a PDF")}
              </h1>
              <p className="max-w-md text-[14px] leading-relaxed text-[#52525b] dark:text-[#a1a1aa]">
                {t("Drop any PDF here, even a 900-page textbook. Describe what you remember about a page and jump straight to it.")}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#18181b] px-5 text-sm font-medium text-white transition-colors hover:bg-[#27272a] active:scale-[0.98] dark:bg-[#f4f4f5] dark:text-[#111216] dark:hover:bg-[#d4d4d8]"
              >
                <Upload className="h-4 w-4" />
                {t("Open PDF")}
              </button>

              <div className="flex flex-wrap items-center gap-2.5 text-xs text-[#71717a] dark:text-[#8a909e]">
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
              </div>
            </div>

            <p className="text-xs text-[#71717a] dark:text-[#71717a]">
              {t("Your PDFs stay in this browser. Nothing is uploaded.")}
            </p>
          </section>

          {/* Real Benchmark PDFs — quiet hairline list */}
          <section className="border-t border-[#e4e4e7] pt-5 dark:border-[#24262d]">
            <p className="mb-2.5 text-xs font-medium text-[#71717a] dark:text-[#8a909e]">
              {t("Test with real papers")}
            </p>
            <div className="divide-y divide-[#e4e4e7] dark:divide-[#22242b]">
              {READY_SAMPLES.map((sample) => {
                const busy = loadingSampleId === sample.id;
                const failed = sampleError === sample.id;
                return (
                  <button
                    key={sample.id}
                    type="button"
                    disabled={busy}
                    onClick={() => void openSample(sample)}
                    className="group flex w-full items-center justify-between gap-4 py-2.5 text-left transition-colors hover:text-[#2563eb] disabled:opacity-60 dark:hover:text-[#60a5fa]"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-medium text-[#18181b] group-hover:text-[#2563eb] dark:text-[#e4e4e7] dark:group-hover:text-[#60a5fa]">
                        {sample.title}
                      </p>
                      <p className="font-code mt-0.5 text-[11px] text-[#71717a] dark:text-[#8a909e]">
                        {failed ? t("Could not load file. Try again.") : t(sample.detailKey)}
                      </p>
                    </div>
                    <span className="shrink-0 text-xs text-[#71717a] transition-colors group-hover:text-[#2563eb] dark:text-[#8a909e] dark:group-hover:text-[#60a5fa]">
                      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : t("Open")}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Saved Library */}
          {recentFiles.length > 0 && (
            <section className="border-t border-[#e4e4e7] pt-5 dark:border-[#24262d]">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-[#71717a] dark:text-[#8a909e]">
                  {t("Resume reading")}
                </p>
                <button
                  type="button"
                  onClick={() => setLibrarySearchOpen(true)}
                  className="text-xs text-[#71717a] transition-colors hover:text-[#18181b] hover:underline dark:text-[#8a909e] dark:hover:text-[#f4f4f5]"
                >
                  {t("Search all saved PDFs")}
                </button>
              </div>
              <div className="max-h-64 divide-y divide-[#e4e4e7] overflow-y-auto dark:divide-[#22242b]">
                {recentFiles.map((file) => {
                  const pct = progressPercent(file.lastPage, file.pageCount);
                  const confirming = confirmDeleteId === file.id;
                  return (
                    <div key={file.id} className="flex items-center gap-2 py-2.5">
                      <button
                        type="button"
                        onClick={() => openRecent(file.id)}
                        className="min-w-0 flex-1 space-y-1.5 text-left"
                      >
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="truncate text-[13px] font-medium text-[#18181b] hover:underline dark:text-[#e4e4e7]">
                            {file.fileName}
                          </span>
                          <span className="font-code shrink-0 text-[11px] text-[#71717a] dark:text-[#8a909e]">
                            {t("p. {n}", { n: file.lastPage })}/{file.pageCount} · {pct}% · {formatShortSize(file.fileSize)}
                          </span>
                        </div>
                        <div className="h-[2px] w-full overflow-hidden bg-[#e4e4e7] dark:bg-[#24262d]">
                          <div
                            className="h-full bg-[#18181b]/70 dark:bg-[#e4e4e7]/70"
                            style={{ width: `${Math.max(2, pct)}%` }}
                          />
                        </div>
                      </button>
                      {confirming ? (
                        <button
                          type="button"
                          onClick={() => void handleDelete(file.id)}
                          className="shrink-0 rounded-md bg-[#dc2626] px-2 py-1 text-[11px] font-medium text-white hover:bg-[#b91c1c]"
                        >
                          {t("Remove?")}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(file.id)}
                          aria-label={t("Remove {name} from this browser", { name: file.fileName })}
                          className="shrink-0 rounded-md p-1.5 text-[#71717a] transition-colors hover:bg-[#e5e5e7] hover:text-[#b91c1c] dark:hover:bg-[#1f2128] dark:hover:text-[#fca5a5]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </main>

      <footer className="flex h-10 shrink-0 items-center justify-center px-4 text-[11px] text-[#8a8a8e] dark:text-[#666666]">
        <span>{"Huynh Nhat Huy"}</span>
      </footer>

      {dragOver && (
        <div className="pointer-events-none fixed inset-3 z-40 flex items-center justify-center rounded-xl border border-dashed border-[#2563eb] bg-[#f4f4f4]/92 backdrop-blur-xs dark:border-[#60a5fa] dark:bg-[#111111]/92">
          <p className="text-sm font-medium text-[#18181b] dark:text-[#f4f4f5]">
            {t("Drop PDF to open")}
          </p>
        </div>
      )}

      {librarySearchOpen && (
        <Suspense fallback={null}>
          <LibrarySearchModal
            open={librarySearchOpen}
            savedPdfs={recentFiles}
            onClose={() => setLibrarySearchOpen(false)}
            onSelectHit={(pdfId, page, q) => openRecent(pdfId, page, q)}
          />
        </Suspense>
      )}

      {storageOpen && (
        <Suspense fallback={null}>
          <StorageDiagnostics open={storageOpen} onClose={() => setStorageOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}
