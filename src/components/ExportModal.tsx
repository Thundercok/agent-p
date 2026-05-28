import React, { useEffect, useMemo, useRef, useState } from "react";
import { useFocusTrap } from "../lib/useFocusTrap";
import { Check, Copy, Download, FileCode2, FileText, X } from "lucide-react";
import type { HighlightColor, IndexedPage, OutlineItem, StoredPdfMeta } from "../types";
import { exportRange } from "../lib/pageRangeInput";
import {
  buildStudyMarkdown,
  downloadStudyMarkdown,
  downloadStudyPdf,
  type ExportOptions,
} from "../lib/studyExporter";

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  meta: StoredPdfMeta;
  outline: OutlineItem[];
  indexedPages: IndexedPage[];
  pageLabels: string[];
  activeChapterRange?: { title: string; startPage: number; endPage: number } | null;
}

const COLOR_DOTS: { id: HighlightColor | "all"; label: string; dotClass?: string }[] = [
  { id: "all", label: "All colors" },
  { id: "yellow", label: "Yellow", dotClass: "bg-[#facc15]" },
  { id: "green", label: "Green", dotClass: "bg-[#4ade80]" },
  { id: "blue", label: "Blue", dotClass: "bg-[#60a5fa]" },
  { id: "rose", label: "Rose", dotClass: "bg-[#fb7185]" },
];

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  onClose,
  meta,
  outline,
  indexedPages,
  pageLabels,
  activeChapterRange,
}) => {
  const [scope, setScope] = useState<"all" | "chapter" | "range">("all");
  const [rangeFrom, setRangeFrom] = useState("1");
  const [rangeTo, setRangeTo] = useState(String(meta.pageCount));
  const [colorFilter, setColorFilter] = useState<HighlightColor | "all">("all");
  const [options, setOptions] = useState<ExportOptions>({
    includePinned: true,
    includeHighlights: true,
    includeNotes: true,
    includePageExcerpts: true,
  });
  const [copied, setCopied] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState("");

  // Sync default page range when switching documents
  useEffect(() => {
    setScope("all");
    setRangeFrom("1");
    setRangeTo(String(meta.pageCount));
    setColorFilter("all");
  }, [meta.id, meta.pageCount]);

  const effectiveOptions = useMemo<ExportOptions>(() => {
    let pageFrom = 1;
    let pageTo = meta.pageCount;
    if (scope === "chapter" && activeChapterRange) {
      pageFrom = activeChapterRange.startPage;
      pageTo = activeChapterRange.endPage;
    } else if (scope === "range") {
      const range = exportRange(rangeFrom, rangeTo, meta.pageCount);
      pageFrom = range.from;
      pageTo = range.to;
    }
    return {
      ...options,
      pageFrom,
      pageTo,
      colorFilter,
    };
  }, [options, scope, activeChapterRange, rangeFrom, rangeTo, meta.pageCount, colorFilter]);

  const { pinCount, hlCount, noteCount } = useMemo(() => {
    const minP = effectiveOptions.pageFrom ?? 1;
    const maxP = effectiveOptions.pageTo ?? meta.pageCount;
    const inRange = (p: number) => p >= minP && p <= maxP;
    return {
      pinCount: meta.pinnedPages.filter(inRange).length,
      hlCount: (meta.highlights || []).filter(
        (h) => inRange(h.page) && (colorFilter === "all" || h.color === colorFilter)
      ).length,
      noteCount: (meta.notes || []).filter((n) => inRange(n.page)).length,
    };
  }, [meta.pinnedPages, meta.highlights, meta.notes, meta.pageCount, effectiveOptions.pageFrom, effectiveOptions.pageTo, colorFilter]);

  const selectedItemCount =
    (options.includePinned ? pinCount : 0) +
    (options.includeHighlights ? hlCount : 0) +
    (options.includeNotes ? noteCount : 0);

  const previewMarkdown = useMemo(() => {
    if (!open) return "";
    return buildStudyMarkdown(meta, outline, indexedPages, pageLabels, effectiveOptions);
  }, [open, meta, outline, indexedPages, pageLabels, effectiveOptions]);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap(dialogRef, open);

  if (!open) return null;

  const handleCopyMarkdown = () => {
    navigator.clipboard
      ?.writeText(previewMarkdown)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      })
      .catch(() => undefined);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Export study summary"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
    >
      <div ref={dialogRef} tabIndex={-1} className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-[#e5e5e5] bg-[#ffffff] shadow-2xl dark:border-[#2e2e2e] dark:bg-[#161616]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#eeeeee] px-4 py-3 dark:border-[#262626]">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-[#171717] dark:text-[#ededed]">
              Export Study Summary
            </h2>
            <p className="truncate text-[11px] text-[#737373] dark:text-[#a3a3a3]">
              {meta.fileName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export modal"
            className="rounded-md p-1 text-[#737373] hover:bg-[#f0f0f0] hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:bg-[#262626] dark:hover:text-[#ededed]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scope & Filter Controls */}
        <div className="space-y-2.5 border-b border-[#eeeeee] px-4 py-3 text-xs dark:border-[#262626]">
          {/* Page Scope Row */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center rounded-md border border-[#e5e5e5] bg-[#f7f7f7] p-0.5 text-[11px] dark:border-[#2c2c2c] dark:bg-[#1d1d1d]">
              <button
                type="button"
                onClick={() => setScope("all")}
                className={`rounded px-2 py-1 transition-colors ${
                  scope === "all"
                    ? "bg-[#ffffff] font-medium text-[#171717] shadow-xs dark:bg-[#2a2a2a] dark:text-[#ededed]"
                    : "text-[#666666] hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:text-[#ededed]"
                }`}
              >
                All pages
              </button>
              {activeChapterRange && (
                <button
                  type="button"
                  onClick={() => setScope("chapter")}
                  title={`${activeChapterRange.title} (p.${activeChapterRange.startPage}–${activeChapterRange.endPage})`}
                  className={`max-w-[180px] truncate rounded px-2 py-1 transition-colors ${
                    scope === "chapter"
                      ? "bg-[#ffffff] font-medium text-[#171717] shadow-xs dark:bg-[#2a2a2a] dark:text-[#ededed]"
                      : "text-[#666666] hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:text-[#ededed]"
                  }`}
                >
                  This section (p.{activeChapterRange.startPage}–{activeChapterRange.endPage})
                </button>
              )}
              <button
                type="button"
                onClick={() => setScope("range")}
                className={`rounded px-2 py-1 transition-colors ${
                  scope === "range"
                    ? "bg-[#ffffff] font-medium text-[#171717] shadow-xs dark:bg-[#2a2a2a] dark:text-[#ededed]"
                    : "text-[#666666] hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:text-[#ededed]"
                }`}
              >
                Page range
              </button>
            </div>

            {scope === "range" && (
              <div className="flex items-center gap-1.5 text-[11px] text-[#525252] dark:text-[#a3a3a3]">
                <span>pp.</span>
                <input
                  type="number"
                  min={1}
                  max={meta.pageCount}
                  value={rangeFrom}
                  onChange={(e) => setRangeFrom(e.target.value)}
                  aria-label="Start page"
                  className="font-code h-6 w-14 rounded border border-[#d4d4d4] bg-[#ffffff] px-1.5 text-center text-[11px] text-[#171717] focus:border-[#2563eb] focus:outline-none dark:border-[#333333] dark:bg-[#1a1a1a] dark:text-[#ededed]"
                />
                <span>–</span>
                <input
                  type="number"
                  min={1}
                  max={meta.pageCount}
                  value={rangeTo}
                  onChange={(e) => setRangeTo(e.target.value)}
                  aria-label="End page"
                  className="font-code h-6 w-14 rounded border border-[#d4d4d4] bg-[#ffffff] px-1.5 text-center text-[11px] text-[#171717] focus:border-[#2563eb] focus:outline-none dark:border-[#333333] dark:bg-[#1a1a1a] dark:text-[#ededed]"
                />
              </div>
            )}
          </div>

          {/* Include Toggles */}
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { key: "includePinned" as const, label: `Pinned pages (${pinCount})` },
                { key: "includeHighlights" as const, label: `Highlights (${hlCount})` },
                { key: "includeNotes" as const, label: `Notes (${noteCount})` },
                { key: "includePageExcerpts" as const, label: "Excerpts for pinned pages" },
              ] as const
            ).map((item) => (
              <label
                key={item.key}
                className="flex cursor-pointer items-center gap-2 rounded-md border border-[#ececec] bg-[#fafafa] px-2.5 py-1.5 text-[#262626] transition-colors hover:bg-[#f2f2f2] dark:border-[#2a2a2a] dark:bg-[#1e1e1e] dark:text-[#e5e5e5] dark:hover:bg-[#262626]"
              >
                <input
                  type="checkbox"
                  checked={options[item.key]}
                  onChange={(e) =>
                    setOptions((prev) => ({ ...prev, [item.key]: e.target.checked }))
                  }
                  className="h-3.5 w-3.5 rounded accent-[#2563eb]"
                />
                <span className="truncate">{item.label}</span>
              </label>
            ))}
          </div>

          {/* Highlight Color Filter */}
          {options.includeHighlights && (meta.highlights || []).length > 0 && (
            <div className="flex items-center gap-1.5 pt-0.5 text-[11px] text-[#737373] dark:text-[#a3a3a3]">
              <span>Highlight color:</span>
              {COLOR_DOTS.map((c) => {
                const active = colorFilter === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setColorFilter(c.id)}
                    title={c.label}
                    className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${
                      active
                        ? "bg-[#171717] text-white dark:bg-[#ededed] dark:text-[#111111]"
                        : "hover:bg-[#f0f0f0] dark:hover:bg-[#262626]"
                    }`}
                  >
                    {c.dotClass && <span className={`h-2.5 w-2.5 rounded-full ${c.dotClass}`} />}
                    <span>{c.id === "all" ? "All" : c.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Live Markdown Preview */}
        <div className="flex-1 overflow-y-auto bg-[#fafafa] px-4 py-3 dark:bg-[#111111]">
          {selectedItemCount === 0 ? (
            <div className="py-10 text-center text-xs text-[#737373] dark:text-[#a3a3a3]">
              No pinned pages, highlights, or notes match this selection. Select text on any page
              and choose a color to highlight it, tap the pin button in the toolbar to pin a page,
              or use Add note in the contents panel. On a keyboard,{" "}
              <kbd className="font-code rounded bg-[#eaeaea] px-1 py-0.5 text-[11px] dark:bg-[#262626]">
                B
              </kbd>{" "}
              pins and{" "}
              <kbd className="font-code rounded bg-[#eaeaea] px-1 py-0.5 text-[11px] dark:bg-[#262626]">
                N
              </kbd>{" "}
              adds a note.
            </div>
          ) : (
            <pre className="font-code whitespace-pre-wrap break-words text-[11px] leading-relaxed text-[#333333] dark:text-[#d4d4d4]">
              {previewMarkdown}
            </pre>
          )}
        </div>

        {pdfError && (
          <p role="alert" className="px-4 pt-2 text-xs text-[#b91c1c] dark:text-[#f87171]">
            {pdfError}
          </p>
        )}
        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#eeeeee] px-4 py-3 dark:border-[#262626]">
          <button
            type="button"
            disabled={selectedItemCount === 0}
            onClick={handleCopyMarkdown}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#e5e5e5] bg-[#ffffff] px-3 text-xs font-medium text-[#404040] transition-colors hover:bg-[#f5f5f5] disabled:opacity-40 dark:border-[#2e2e2e] dark:bg-[#1c1c1c] dark:text-[#d4d4d4] dark:hover:bg-[#262626]"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-[#16a34a]" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? "Copied" : "Copy Markdown"}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={selectedItemCount === 0}
              onClick={() =>
                downloadStudyMarkdown(meta, outline, indexedPages, pageLabels, effectiveOptions)
              }
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#d4d4d4] bg-[#ffffff] px-3 text-xs font-medium text-[#171717] transition-colors hover:bg-[#f5f5f5] disabled:opacity-40 dark:border-[#333333] dark:bg-[#222222] dark:text-[#ededed] dark:hover:bg-[#2d2d2d]"
            >
              <FileCode2 className="h-3.5 w-3.5" />
              Download .md
            </button>

            <button
              type="button"
              disabled={selectedItemCount === 0 || pdfBusy}
              onClick={() => {
                setPdfBusy(true);
                setPdfError("");
                downloadStudyPdf(meta, outline, indexedPages, pageLabels, effectiveOptions)
                  .catch(() => setPdfError("Couldn't make the PDF. Try Download .md instead."))
                  .finally(() => setPdfBusy(false));
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#171717] px-3.5 text-xs font-medium text-white transition-colors hover:bg-[#333333] disabled:opacity-40 dark:bg-[#ededed] dark:text-[#111111] dark:hover:bg-[#d4d4d4]"
            >
              <Download className="h-3.5 w-3.5" />
              <FileText className="h-3.5 w-3.5" />
              {pdfBusy ? "Preparing PDF…" : "Download .pdf"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
