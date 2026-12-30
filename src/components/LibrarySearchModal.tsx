import React, { useEffect, useMemo, useRef, useState } from "react";
import { FileText, Loader2, Search, X } from "lucide-react";
import type { StoredPdfMeta } from "../types";
import { listStoredSearchIndexes } from "../lib/pdfStorage";
import type {
  LibraryBookSearchResult,
  LibrarySearchFilter,
  PersistedSearchIndex,
} from "../lib/searchIndexCache";
import { searchLibraryInWorker } from "../lib/textIndexClient";
import { t, tn, useLang } from "../lib/i18n";

export interface LibrarySearchModalProps {
  open: boolean;
  savedPdfs: StoredPdfMeta[];
  onClose: () => void;
  onSelectHit: (pdfId: string, page: number, query: string) => void;
}

const FILTER_OPTIONS: Array<{ id: LibrarySearchFilter; labelKey: string }> = [
  { id: "all", labelKey: "All" },
  { id: "tables", labelKey: "Tables" },
  { id: "equations", labelKey: "Equations" },
];

export const LibrarySearchModal: React.FC<LibrarySearchModalProps> = ({
  open,
  savedPdfs,
  onClose,
  onSelectHit,
}) => {
  useLang();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<LibrarySearchFilter>("all");
  const [loading, setLoading] = useState(false);
  const [searching, setSearching] = useState(false);
  const [indexes, setIndexes] = useState<PersistedSearchIndex[]>([]);
  const [results, setResults] = useState<LibraryBookSearchResult[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchSeqRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    listStoredSearchIndexes()
      .then((list) => {
        if (!cancelled) setIndexes(list);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    const timer = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open]);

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

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (!trimmed) {
      searchSeqRef.current++;
      setResults([]);
      setSearching(false);
      return;
    }
    const seq = ++searchSeqRef.current;
    // Show spinner only if worker takes >80ms so fast searches stay visually still
    const spinTimer = window.setTimeout(() => {
      if (searchSeqRef.current === seq) setSearching(true);
    }, 80);
    void searchLibraryInWorker(indexes, trimmed, {
      filter,
      maxBooks: 15,
      maxHitsPerBook: 4,
    })
      .then((found) => {
        if (searchSeqRef.current === seq) setResults(found);
      })
      .catch(() => {
        if (searchSeqRef.current === seq) setResults([]);
      })
      .finally(() => {
        window.clearTimeout(spinTimer);
        if (searchSeqRef.current === seq) setSearching(false);
      });
    return () => {
      window.clearTimeout(spinTimer);
    };
  }, [open, indexes, query, filter]);

  const indexedIds = useMemo(() => new Set(indexes.map((i) => i.id)), [indexes]);
  const unindexedCount = useMemo(
    () => savedPdfs.filter((p) => !indexedIds.has(p.id)).length,
    [savedPdfs, indexedIds]
  );

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/35 p-4 pt-16 sm:pt-24 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label={t("Search all saved PDFs")}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl overflow-hidden rounded-xl border border-[#e4e4e7] bg-[#ffffff] shadow-[0_16px_48px_-12px_rgba(15,23,42,0.18)] dark:border-[#27272a] dark:bg-[#16181d] dark:shadow-[0_18px_48px_-12px_rgba(0,0,0,0.65)]">
        <div className="flex items-center gap-2 border-b border-[#e4e4e7] px-4 py-3 dark:border-[#24262d]">
          <Search className="h-4 w-4 shrink-0 text-[#71717a]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("Search across all saved PDFs…")}
            enterKeyHint="search"
            className="min-w-0 flex-1 bg-transparent text-sm text-[#18181b] placeholder:text-[#a1a1aa] focus:outline-none dark:text-[#f4f4f5] dark:placeholder:text-[#71717a]"
          />
          {(loading || searching) && <Loader2 className="h-4 w-4 animate-spin text-[#71717a]" />}
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label={t("Clear search")}
              className="rounded-md p-1 text-[#71717a] hover:bg-[#f4f4f5] hover:text-[#18181b] dark:hover:bg-[#22242b] dark:hover:text-[#f4f4f5]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close")}
            className="rounded-md p-1 text-[#71717a] hover:bg-[#f4f4f5] hover:text-[#18181b] dark:hover:bg-[#22242b] dark:hover:text-[#f4f4f5]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Quiet unboxed hairline filter bar */}
        <div
          className="flex items-center gap-4 border-b border-[#e4e4e7] px-4 text-xs dark:border-[#24262d]"
          role="tablist"
          aria-label={t("Filter results")}
        >
          {FILTER_OPTIONS.map((opt) => {
            const active = filter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(opt.id)}
                className={`border-b-2 py-2 font-medium transition-colors ${
                  active
                    ? "border-[#18181b] text-[#18181b] dark:border-[#f4f4f5] dark:text-[#f4f4f5]"
                    : "border-transparent text-[#71717a] hover:text-[#18181b] dark:text-[#8a909e] dark:hover:text-[#e4e4e7]"
                }`}
              >
                {t(opt.labelKey)}
              </button>
            );
          })}
        </div>

        <div className="max-h-[60vh] overflow-y-auto px-4 py-3">
          {!query.trim() ? (
            <div className="py-8 text-center text-sm text-[#71717a] dark:text-[#a1a1aa]">
              {savedPdfs.length === 0
                ? t("Save a PDF first to search across your library.")
                : tn(
                    indexes.length,
                    "{n} PDF ready for instant search.",
                    "{n} PDFs ready for instant search."
                  )}
              {unindexedCount > 0 && (
                <p className="mt-2 text-xs text-[#a1a1aa] dark:text-[#71717a]">
                  {tn(
                    unindexedCount,
                    "{n} older PDF will become searchable next time you open it.",
                    "{n} older PDFs will become searchable next time you open them."
                  )}
                </p>
              )}
            </div>
          ) : results.length === 0 ? (
            <div className="py-8 text-center text-sm text-[#71717a] dark:text-[#a1a1aa]">
              {t("No matching passages across your saved PDFs.")}
            </div>
          ) : (
            <div className="divide-y divide-[#e4e4e7] dark:divide-[#24262d]">
              {results.map((book) => (
                <section key={book.id} className="py-3 first:pt-1 last:pb-1">
                  <div className="mb-1.5 flex items-baseline justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <FileText className="h-3.5 w-3.5 shrink-0 text-[#71717a]" />
                      <h3 className="truncate text-[13px] font-medium text-[#18181b] dark:text-[#e4e4e7]">
                        {book.fileName}
                      </h3>
                    </div>
                    <span className="shrink-0 font-code text-[11px] text-[#71717a]">
                      {tn(book.totalHits, "{n} page", "{n} pages")}
                    </span>
                  </div>
                  <div className="space-y-0.5">
                    {book.hits.map((hit) => (
                      <button
                        key={`${book.id}:${hit.page}`}
                        type="button"
                        onClick={() => {
                          onSelectHit(book.id, hit.page, query.trim());
                          onClose();
                        }}
                        className="block w-full rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-[#f4f4f5] dark:hover:bg-[#1f2128]"
                      >
                        <div className="flex items-baseline gap-2">
                          <span className="shrink-0 font-code text-[11px] font-medium text-[#2563eb] dark:text-[#60a5fa]">
                            {t("p. {n}", { n: hit.page })}
                          </span>
                          {hit.snippet && (
                            <p className="line-clamp-1 min-w-0 flex-1 text-xs text-[#52525b] dark:text-[#a1a1aa]">
                              {hit.snippet}
                            </p>
                          )}
                          {(hit.phraseMatch || hit.hasTable || hit.hasEquation) && (
                            <span className="flex shrink-0 items-center gap-1.5 font-code text-[10px] text-[#a1a1aa] dark:text-[#71717a]">
                              {hit.phraseMatch && <span>{t("Phrase")}</span>}
                              {hit.hasTable && <span>{t("Table")}</span>}
                              {hit.hasEquation && <span>{t("Eq.")}</span>}
                            </span>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
