import React, { useEffect, useMemo, useRef, useState } from "react";
import { useFocusTrap } from "../lib/useFocusTrap";
import { Check, Copy, Download, FileCode2, FileSpreadsheet, FileText, X } from "lucide-react";
import type { HighlightColor, IndexedPage, OutlineItem, StoredPdfMeta } from "../types";
import { exportRange } from "../lib/pageRangeInput";
import {
  buildStudyCsv,
  buildStudyMarkdown,
  buildStudyPlainText,
  downloadFullText,
  downloadStudyCsv,
  downloadStudyMarkdown,
  downloadStudyPdf,
  ExportFontUnavailableError,
  downloadStudyPlainText,
  highlightInPageRange,
  type ExportOptions,
} from "../lib/studyExporter";
import { buildFullText, type PageReader } from "../lib/fullTextExport";
import { pickOcrLang } from "../lib/aiText";
import { formatModelSize, OCR_ENGINE_BYTES } from "../lib/modelConsent";
import { getLang, t, tk, useLang } from "../lib/i18n";
import type { PDFDocumentProxy } from "pdfjs-dist";

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  meta: StoredPdfMeta;
  outline: OutlineItem[];
  indexedPages: IndexedPage[];
  pageLabels: string[];
  /** Reads one page's lines straight from the PDF; needed for the full-text download. */
  readPage?: PageReader;
  /** The open document, for reading text inside images (OCR) when the reader asks for it. */
  pdf?: PDFDocumentProxy | null;
  activeChapterRange?: { title: string; startPage: number; endPage: number } | null;
}

const COLOR_DOTS: { id: HighlightColor | "all"; label: string; dotClass?: string }[] = [
  { id: "all", label: tk("All colors") },
  { id: "yellow", label: tk("Yellow"), dotClass: "bg-[#facc15]" },
  { id: "green", label: tk("Green"), dotClass: "bg-[#4ade80]" },
  { id: "blue", label: tk("Blue"), dotClass: "bg-[#60a5fa]" },
  { id: "rose", label: tk("Rose"), dotClass: "bg-[#fb7185]" },
];

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  onClose,
  meta,
  outline,
  indexedPages,
  pageLabels,
  activeChapterRange,
  readPage,
  pdf,
}) => {
  useLang();
  const [scope, setScope] = useState<"all" | "chapter" | "range">("all");
  const [rangeFrom, setRangeFrom] = useState("1");
  const [rangeTo, setRangeTo] = useState(String(meta.pageCount));
  const [colorFilter, setColorFilter] = useState<HighlightColor | "all">("all");
  const [options, setOptions] = useState<ExportOptions>({
    includePinned: true,
    includeHighlights: true,
    includeNotes: true,
    includePageExcerpts: true,
    includeSnips: true,
  });
  const [copied, setCopied] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState("");
  const [textBusy, setTextBusy] = useState(false);
  const [textProgress, setTextProgress] = useState("");
  const [textNote, setTextNote] = useState("");
  const [readImages, setReadImages] = useState(false);
  const textAbortRef = useRef<AbortController | null>(null);
  const [previewFormat, setPreviewFormat] = useState<"md" | "txt" | "csv">("md");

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

  const hasFormulaSnips = useMemo(
    () => (meta.snips || []).some((s) => Boolean(s.latex?.trim())),
    [meta.snips]
  );

  const { pinCount, hlCount, noteCount, snipCount } = useMemo(() => {
    const minP = effectiveOptions.pageFrom ?? 1;
    const maxP = effectiveOptions.pageTo ?? meta.pageCount;
    const inRange = (p: number) => p >= minP && p <= maxP;
    return {
      pinCount: meta.pinnedPages.filter(inRange).length,
      hlCount: (meta.highlights || []).filter(
        (h) => highlightInPageRange(h, minP, maxP) && (colorFilter === "all" || h.color === colorFilter)
      ).length,
      noteCount: (meta.notes || []).filter((n) => inRange(n.page)).length,
      snipCount: (meta.snips || []).filter((s) => inRange(s.page) && Boolean(s.latex?.trim())).length,
    };
  }, [meta.pinnedPages, meta.highlights, meta.notes, meta.snips, meta.pageCount, effectiveOptions.pageFrom, effectiveOptions.pageTo, colorFilter]);

  const selectedItemCount =
    (options.includePinned ? pinCount : 0) +
    (options.includeHighlights ? hlCount : 0) +
    (options.includeNotes ? noteCount : 0) +
    (options.includeSnips !== false ? snipCount : 0);

  const previewText = useMemo(() => {
    if (!open) return "";
    if (previewFormat === "csv") {
      return buildStudyCsv(meta, outline, indexedPages, pageLabels, effectiveOptions).replace(/^\uFEFF/, "");
    }
    if (previewFormat === "txt") {
      return buildStudyPlainText(meta, outline, indexedPages, pageLabels, effectiveOptions);
    }
    return buildStudyMarkdown(meta, outline, indexedPages, pageLabels, effectiveOptions);
  }, [open, previewFormat, meta, outline, indexedPages, pageLabels, effectiveOptions]);

  // Closing the dialog (or leaving the document) cancels a running OCR pass.
  useEffect(() => {
    if (!open) textAbortRef.current?.abort();
    return () => textAbortRef.current?.abort();
  }, [open]);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap(dialogRef, open);

  if (!open) return null;

  const handleCopyPreview = () => {
    navigator.clipboard
      ?.writeText(previewText)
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
      aria-label={t("Export study summary")}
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
              {t("Export study summary")}
            </h2>
            <p className="truncate text-[11px] text-[#737373] dark:text-[#a3a3a3]">
              {meta.fileName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close export")}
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
                {t("All pages")}
              </button>
              {activeChapterRange && (
                <button
                  type="button"
                  onClick={() => setScope("chapter")}
                  title={`${activeChapterRange.title} (${t("p. {from}–{to}", { from: activeChapterRange.startPage, to: activeChapterRange.endPage })})`}
                  className={`max-w-[180px] truncate rounded px-2 py-1 transition-colors ${
                    scope === "chapter"
                      ? "bg-[#ffffff] font-medium text-[#171717] shadow-xs dark:bg-[#2a2a2a] dark:text-[#ededed]"
                      : "text-[#666666] hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:text-[#ededed]"
                  }`}
                >
                  {t("This section (p. {from}–{to})", { from: activeChapterRange.startPage, to: activeChapterRange.endPage })}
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
                {t("Page range")}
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
                  aria-label={t("Start page")}
                  className="font-code h-6 w-14 rounded border border-[#d4d4d4] bg-[#ffffff] px-1.5 text-center text-[11px] text-[#171717] focus:border-[#2563eb] focus:outline-none dark:border-[#333333] dark:bg-[#1a1a1a] dark:text-[#ededed]"
                />
                <span>–</span>
                <input
                  type="number"
                  min={1}
                  max={meta.pageCount}
                  value={rangeTo}
                  onChange={(e) => setRangeTo(e.target.value)}
                  aria-label={t("End page")}
                  className="font-code h-6 w-14 rounded border border-[#d4d4d4] bg-[#ffffff] px-1.5 text-center text-[11px] text-[#171717] focus:border-[#2563eb] focus:outline-none dark:border-[#333333] dark:bg-[#1a1a1a] dark:text-[#ededed]"
                />
              </div>
            )}
          </div>

          {/* Include Toggles */}
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { key: "includePinned" as const, label: t("Pinned pages ({n})", { n: pinCount }) },
                { key: "includeHighlights" as const, label: t("Highlights ({n})", { n: hlCount }) },
                { key: "includeNotes" as const, label: t("Notes ({n})", { n: noteCount }) },
                { key: "includePageExcerpts" as const, label: t("Excerpts for pinned pages") },
                ...(hasFormulaSnips
                  ? [{ key: "includeSnips" as const, label: t("Formulas ({n})", { n: snipCount }) }]
                  : []),
              ] as const
            ).map((item) => (
              <label
                key={item.key}
                className="flex cursor-pointer items-center gap-2 rounded-md border border-[#ececec] bg-[#fafafa] px-2.5 py-1.5 text-[#262626] transition-colors hover:bg-[#f2f2f2] dark:border-[#2a2a2a] dark:bg-[#1e1e1e] dark:text-[#e5e5e5] dark:hover:bg-[#262626]"
              >
                <input
                  type="checkbox"
                  checked={item.key === "includeSnips" ? options.includeSnips !== false : Boolean(options[item.key])}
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
              <span>{t("Highlight color:")}</span>
              {COLOR_DOTS.map((c) => {
                const active = colorFilter === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setColorFilter(c.id)}
                    aria-pressed={active}
                    title={t(c.label)}
                    className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${
                      active
                        ? "bg-[#171717] text-white dark:bg-[#ededed] dark:text-[#111111]"
                        : "hover:bg-[#f0f0f0] dark:hover:bg-[#262626]"
                    }`}
                  >
                    {c.dotClass && <span className={`h-2.5 w-2.5 rounded-full ${c.dotClass}`} />}
                    <span>{c.id === "all" ? t("All") : t(c.label)}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Format Preview Switcher */}
        <div className="flex items-center justify-between gap-2 border-b border-[#eeeeee] bg-[#ffffff] px-4 py-2 dark:border-[#262626] dark:bg-[#16181d]">
          <span className="text-[11px] font-medium text-[#71717a] dark:text-[#a1a1aa]">
            {t("Preview format")}
          </span>
          <div className="inline-flex items-center rounded-md border border-[#e4e4e7] bg-[#f4f4f5] p-0.5 text-[11px] dark:border-[#27272a] dark:bg-[#20232b]">
            {(
              [
                { id: "md", label: t("Markdown") },
                { id: "txt", label: t("Plain text") },
                { id: "csv", label: t("CSV") },
              ] as const
            ).map((fmt) => (
              <button
                key={fmt.id}
                type="button"
                onClick={() => setPreviewFormat(fmt.id)}
                className={`rounded px-2 py-0.5 transition-colors ${
                  previewFormat === fmt.id
                    ? "bg-[#ffffff] font-medium text-[#18181b] shadow-xs dark:bg-[#2c303a] dark:text-[#f4f4f5]"
                    : "text-[#71717a] hover:text-[#18181b] dark:text-[#a1a1aa] dark:hover:text-[#f4f4f5]"
                }`}
              >
                {fmt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Live Format Preview */}
        <div className="flex-1 overflow-y-auto bg-[#fafafa] px-4 py-3 dark:bg-[#111216]">
          {selectedItemCount === 0 ? (
            <div className="py-10 text-center text-xs text-[#737373] dark:text-[#a3a3a3]">
              {t("No pinned pages, highlights, or notes match this selection. Select text on any page and choose a color to highlight it, tap the pin button in the toolbar to pin a page, or use Add note in the contents panel. On a keyboard, B pins and N adds a note.")}
            </div>
          ) : (
            <pre className="font-code whitespace-pre-wrap break-words text-[11px] leading-relaxed text-[#333333] dark:text-[#d4d4d4]">
              {previewText}
            </pre>
          )}
        </div>

        {pdfError && (
          <p role="alert" className="px-4 pt-2 text-xs text-[#b91c1c] dark:text-[#f87171]">
            {pdfError}
          </p>
        )}
        {textNote && (
          <p role="status" className="px-4 pt-2 text-xs text-[#a16207] dark:text-[#facc15]">
            {textNote}
          </p>
        )}
        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#eeeeee] px-4 py-3 dark:border-[#262626]">
          <button
            type="button"
            disabled={selectedItemCount === 0}
            onClick={handleCopyPreview}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-3 text-xs font-medium text-[#3f3f46] transition-colors hover:bg-[#f4f4f5] disabled:opacity-40 dark:border-[#27272a] dark:bg-[#1d1f26] dark:text-[#d4d4d8] dark:hover:bg-[#252831]"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-[#16a34a]" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? t("Copied") : t("Copy")}
          </button>

          <div className="flex flex-wrap items-center gap-1.5">
            <label className="inline-flex items-center gap-1.5 text-xs text-[#3f3f46] dark:text-[#d4d4d8]">
              <input
                type="checkbox"
                checked={readImages}
                disabled={textBusy || !pdf}
                onChange={(e) => setReadImages(e.target.checked)}
              />
              {t("Also read text in images (OCR, {size})", { size: formatModelSize(OCR_ENGINE_BYTES) })}
            </label>
            <button
              type="button"
              disabled={!readPage || textBusy}
              onClick={() => {
                if (!readPage) return;
                setTextBusy(true);
                setPdfError("");
                setTextNote("");
                const abort = new AbortController();
                textAbortRef.current = abort;
                let dispose: (() => void) | undefined;
                void (async () => {
                  try {
                    let ocr;
                    if (readImages && pdf) {
                      // Loaded only now: the reader ticked the box, which is the consent.
                      const { createImageOcr } = await import("../lib/fullTextOcr");
                      const handle = createImageOcr({
                        pdf,
                        lang: pickOcrLang(indexedPages, getLang()),
                        signal: abort.signal,
                        onEngineLoading: (pct) =>
                          setTextProgress(t("Loading OCR… {pct}%", { pct })),
                      });
                      dispose = handle.dispose;
                      ocr = handle.ocr;
                    }
                    const { text, failedPages, ocrFailedPages, ocrUnavailable } = await buildFullText({
                      pageCount: meta.pageCount,
                      indexedPages,
                      read: readPage,
                      ocr,
                      signal: abort.signal,
                      onProgress: (d, total, phase) =>
                        setTextProgress(
                          phase === "ocr" ? t("Images {done}/{total}", { done: d, total }) : `${d}/${total}`
                        ),
                    });
                    if (abort.signal.aborted) return;
                    downloadFullText(meta.fileName, text);
                    const notes: string[] = [];
                    if (failedPages.length > 0) {
                      notes.push(t("{n} pages could not be read; the file says which.", { n: failedPages.length }));
                    }
                    if (ocrUnavailable) {
                      notes.push(t("Images were not read: OCR could not run (offline?). The text was still saved."));
                    } else if (ocrFailedPages.length > 0) {
                      notes.push(t("Images were not read on {n} pages. The text was still saved.", { n: ocrFailedPages.length }));
                    }
                    setTextNote(notes.join(" "));
                  } catch (err) {
                    if (!abort.signal.aborted) setPdfError(t("Couldn't read the pages. Try again."));
                    void err;
                  } finally {
                    dispose?.();
                    if (textAbortRef.current === abort) textAbortRef.current = null;
                    setTextBusy(false);
                    setTextProgress("");
                  }
                })();
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#d4d4d8] bg-[#ffffff] px-2.5 text-xs font-medium text-[#18181b] transition-colors hover:bg-[#f4f4f5] disabled:opacity-40 dark:border-[#333640] dark:bg-[#22252d] dark:text-[#f4f4f5] dark:hover:bg-[#2c303a]"
            >
              <FileText className="h-3.5 w-3.5" />
              {textBusy ? `${t("Reading pages…")} ${textProgress}` : t("Download full text (.txt)")}
            </button>

            <button
              type="button"
              disabled={selectedItemCount === 0}
              onClick={() =>
                downloadStudyMarkdown(meta, outline, indexedPages, pageLabels, effectiveOptions)
              }
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#d4d4d8] bg-[#ffffff] px-2.5 text-xs font-medium text-[#18181b] transition-colors hover:bg-[#f4f4f5] disabled:opacity-40 dark:border-[#333640] dark:bg-[#22252d] dark:text-[#f4f4f5] dark:hover:bg-[#2c303a]"
            >
              <FileCode2 className="h-3.5 w-3.5" />
              {t("Download .md")}
            </button>

            <button
              type="button"
              disabled={selectedItemCount === 0}
              onClick={() =>
                downloadStudyPlainText(meta, outline, indexedPages, pageLabels, effectiveOptions)
              }
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#d4d4d8] bg-[#ffffff] px-2.5 text-xs font-medium text-[#18181b] transition-colors hover:bg-[#f4f4f5] disabled:opacity-40 dark:border-[#333640] dark:bg-[#22252d] dark:text-[#f4f4f5] dark:hover:bg-[#2c303a]"
            >
              <FileText className="h-3.5 w-3.5" />
              {t("Download .txt")}
            </button>

            <button
              type="button"
              disabled={selectedItemCount === 0}
              onClick={() =>
                downloadStudyCsv(meta, outline, indexedPages, pageLabels, effectiveOptions)
              }
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#d4d4d8] bg-[#ffffff] px-2.5 text-xs font-medium text-[#18181b] transition-colors hover:bg-[#f4f4f5] disabled:opacity-40 dark:border-[#333640] dark:bg-[#22252d] dark:text-[#f4f4f5] dark:hover:bg-[#2c303a]"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              {t("Download .csv")}
            </button>

            <button
              type="button"
              disabled={selectedItemCount === 0 || pdfBusy}
              onClick={() => {
                setPdfBusy(true);
                setPdfError("");
                downloadStudyPdf(meta, outline, indexedPages, pageLabels, effectiveOptions)
                  .catch((err) =>
                    setPdfError(
                      err instanceof ExportFontUnavailableError
                        ? t("The PDF font couldn't be loaded (offline?), so Vietnamese letters would be lost. Download .md instead, or try again when online.")
                        : t("Couldn't make the PDF. Try Download .md instead.")
                    )
                  )
                  .finally(() => setPdfBusy(false));
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#18181b] px-3 text-xs font-medium text-white transition-colors hover:bg-[#27272a] disabled:opacity-40 dark:bg-[#f4f4f5] dark:text-[#111216] dark:hover:bg-[#d4d4d8]"
            >
              <Download className="h-3.5 w-3.5" />
              {pdfBusy ? t("Preparing PDF…") : t("Download .pdf")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
