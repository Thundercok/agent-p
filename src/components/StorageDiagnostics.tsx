import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw, X } from "lucide-react";
import {
  DEFAULT_VECTOR_CACHE_LIMITS,
  clearSearchIndexCache,
  clearVectorCache,
  getSearchIndexCacheStats,
  getVectorCacheStats,
  type SearchIndexCacheStats,
  type VectorCacheStats,
} from "../lib/pdfStorage";
import { t, tn, useLang } from "../lib/i18n";

export interface StorageDiagnosticsProps {
  open: boolean;
  onClose: () => void;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function ratioPercent(used: number, max: number): number {
  if (max <= 0 || used <= 0) return 0;
  return Math.min(100, Math.max(2, Math.round((used / max) * 100)));
}

export const StorageDiagnostics: React.FC<StorageDiagnosticsProps> = ({ open, onClose }) => {
  useLang();
  const [loading, setLoading] = useState(false);
  const [searchStats, setSearchStats] = useState<SearchIndexCacheStats | null>(null);
  const [vectorStats, setVectorStats] = useState<VectorCacheStats | null>(null);
  const [browserEst, setBrowserEst] = useState<{ usage: number; quota: number } | null>(null);

  const loadStats = useCallback(async () => {
    setLoading(true);
    try {
      const [s, v, est] = await Promise.all([
        getSearchIndexCacheStats(),
        getVectorCacheStats(),
        typeof navigator !== "undefined" && navigator.storage?.estimate
          ? navigator.storage.estimate().catch(() => null)
          : Promise.resolve(null),
      ]);
      setSearchStats(s);
      setVectorStats(v);
      if (est && typeof est.usage === "number" && typeof est.quota === "number") {
        setBrowserEst({ usage: est.usage, quota: est.quota });
      } else {
        setBrowserEst(null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) void loadStats();
  }, [open, loadStats]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const vectorCap = DEFAULT_VECTOR_CACHE_LIMITS.maxBytes;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label={t("Storage diagnostics")}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-xl border border-[#e4e4e7] bg-[#ffffff] p-5 shadow-[0_16px_48px_-12px_rgba(15,23,42,0.18)] dark:border-[#27272a] dark:bg-[#16181d] dark:shadow-[0_18px_48px_-12px_rgba(0,0,0,0.65)]">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#e4e4e7] dark:border-[#24262d]">
          <h2 className="text-sm font-semibold text-[#18181b] dark:text-[#f4f4f5]">
            {t("Storage diagnostics")}
          </h2>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => void loadStats()}
              disabled={loading}
              aria-label={t("Refresh storage stats")}
              className="rounded-md p-1.5 text-[#71717a] hover:bg-[#f4f4f5] hover:text-[#18181b] disabled:opacity-40 dark:hover:bg-[#22242b] dark:hover:text-[#f4f4f5]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={t("Close")}
              className="rounded-md p-1.5 text-[#71717a] hover:bg-[#f4f4f5] hover:text-[#18181b] dark:hover:bg-[#22242b] dark:hover:text-[#f4f4f5]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <p className="mt-3 text-xs leading-relaxed text-[#71717a] dark:text-[#a1a1aa]">
          {t("Local IndexedDB caches rebuild automatically when cleared. Saved PDFs and notes are never deleted here.")}
        </p>

        <div className="mt-3 divide-y divide-[#e4e4e7] dark:divide-[#24262d]">
          {/* Search Index Cache */}
          <div className="py-3.5">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-[13px] font-medium text-[#18181b] dark:text-[#e4e4e7]">
                {t("Search index cache")}
              </span>
              <button
                type="button"
                disabled={!searchStats || searchStats.docCount === 0}
                onClick={() => {
                  void clearSearchIndexCache().then(() => loadStats());
                }}
                className="text-xs text-[#71717a] transition-colors hover:text-[#b91c1c] hover:underline disabled:opacity-35 disabled:no-underline dark:hover:text-[#fca5a5]"
              >
                {t("Clear")}
              </button>
            </div>
            <p className="font-code mt-0.5 text-[11px] text-[#71717a] dark:text-[#a1a1aa]">
              {searchStats
                ? `${tn(searchStats.docCount, "{n} book", "{n} books")} · ${formatSize(searchStats.totalBytes)} / ${formatSize(searchStats.maxBytes)}`
                : "—"}
            </p>
            <div className="mt-2 h-[2px] w-full overflow-hidden bg-[#ececef] dark:bg-[#252831]">
              <div
                className="h-full bg-[#18181b] transition-all dark:bg-[#e4e4e7]"
                style={{ width: `${searchStats ? ratioPercent(searchStats.totalBytes, searchStats.maxBytes) : 0}%` }}
              />
            </div>
          </div>

          {/* Page Vectors Cache */}
          <div className="py-3.5">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-[13px] font-medium text-[#18181b] dark:text-[#e4e4e7]">
                {t("Page vector cache")}
              </span>
              <button
                type="button"
                disabled={!vectorStats || vectorStats.docCount === 0}
                onClick={() => {
                  void clearVectorCache().then(() => loadStats());
                }}
                className="text-xs text-[#71717a] transition-colors hover:text-[#b91c1c] hover:underline disabled:opacity-35 disabled:no-underline dark:hover:text-[#fca5a5]"
              >
                {t("Clear")}
              </button>
            </div>
            <p className="font-code mt-0.5 text-[11px] text-[#71717a] dark:text-[#a1a1aa]">
              {vectorStats
                ? `${tn(vectorStats.docCount, "{n} book", "{n} books")} · ${formatSize(vectorStats.totalBytes)} / ${formatSize(vectorCap)}`
                : "—"}
            </p>
            <div className="mt-2 h-[2px] w-full overflow-hidden bg-[#ececef] dark:bg-[#252831]">
              <div
                className="h-full bg-[#2563eb] transition-all dark:bg-[#60a5fa]"
                style={{ width: `${vectorStats ? ratioPercent(vectorStats.totalBytes, vectorCap) : 0}%` }}
              />
            </div>
          </div>

          {browserEst && (
            <div className="pt-3.5">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-[13px] font-medium text-[#18181b] dark:text-[#e4e4e7]">
                  {t("Total browser storage")}
                </span>
                <span className="font-code text-[11px] text-[#71717a] dark:text-[#a1a1aa]">
                  {formatSize(browserEst.usage)} / {formatSize(browserEst.quota)}
                </span>
              </div>
              <div className="mt-2 h-[2px] w-full overflow-hidden bg-[#ececef] dark:bg-[#252831]">
                <div
                  className="h-full bg-[#71717a] transition-all dark:bg-[#a1a1aa]"
                  style={{ width: `${ratioPercent(browserEst.usage, browserEst.quota)}%` }}
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
