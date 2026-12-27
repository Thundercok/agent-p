import React, { useEffect, useState } from "react";
import { Check, Loader2, ScanText, X } from "lucide-react";
import type { OcrState, TinyLmState } from "../types";
import { t, useLang } from "../lib/i18n";
import { formatModelSize, OCR_ENGINE_BYTES, SEARCH_MODEL_BYTES } from "../lib/modelConsent";

interface ModuleLoadStripProps {
  visible: boolean;
  isIndexing: boolean;
  indexedDone: number;
  indexedTotal: number;
  lmState: TinyLmState;
  ocrState: OcrState;
  onTriggerOcrPage?: () => void;
  showOcrAction?: boolean;
  /** Scanned pages waiting for the reader's yes to the OCR download (0 = no question). */
  ocrOfferPages?: number;
  onAcceptOcr?: () => void;
  onDeclineOcr?: () => void;
}

/**
 * Compact reading-edge progress strip shown while reading whenever lightweight (< 30 MB)
 * on-device modules are preloading or indexing:
 *  - PDF text indexing
 *  - Smart semantic search model (2.2 MB)
 *  - Local OCR engine (~7.2 MB) & live scanned-page OCR
 *
 * Uses compositor-only `transform: scaleX(...)` for the progress bar, tabular numerals,
 * zero pill clutter, and automatically fades out smoothly once everything is ready.
 */
export const ModuleLoadStrip: React.FC<ModuleLoadStripProps> = ({
  visible,
  isIndexing,
  indexedDone,
  indexedTotal,
  lmState,
  ocrState,
  onTriggerOcrPage,
  showOcrAction = false,
  ocrOfferPages = 0,
  onAcceptOcr,
  onDeclineOcr,
}) => {
  useLang();
  const [dismissed, setDismissed] = useState(false);
  const [justFinished, setJustFinished] = useState(false);

  const lmActive = lmState.phase === "loading" || lmState.phase === "embedding";
  const ocrActive = ocrState.phase === "preloading" || ocrState.phase === "scanning";
  const anyActive = isIndexing || lmActive || ocrActive;

  useEffect(() => {
    if (anyActive) {
      setDismissed(false);
      setJustFinished(false);
      return;
    }
    if (
      visible &&
      (lmState.phase === "ready" || (ocrState.phase === "ready" && ocrState.totalScannedPages > 0))
    ) {
      setJustFinished(true);
      const timer = window.setTimeout(() => setJustFinished(false), 2600);
      return () => window.clearTimeout(timer);
    }
  }, [anyActive, visible, lmState.phase, ocrState.phase, ocrState.totalScannedPages]);

  if (!visible || dismissed) return null;
  const ocrOffer = ocrOfferPages > 0 && !ocrActive && Boolean(onAcceptOcr);
  if (!anyActive && !justFinished && !showOcrAction && !ocrOffer) return null;

  // Compute real aggregate progress ratio (0..1)
  let pct = 100;
  let primaryLabel = "";
  let secondaryDetail = "";

  if (ocrState.phase === "preloading") {
    pct = Math.max(6, Math.min(99, ocrState.downloadPct));
    primaryLabel = t("Loading local OCR ({size})", { size: formatModelSize(OCR_ENGINE_BYTES) });
    secondaryDetail = `${pct}%`;
  } else if (ocrState.phase === "scanning") {
    const total = Math.max(1, ocrState.totalScannedPages);
    pct = Math.max(6, Math.min(99, Math.round((ocrState.donePages / total) * 100)));
    primaryLabel =
      ocrState.currentOcrPage !== null
        ? t("OCR scanning p. {n}", { n: ocrState.currentOcrPage })
        : t("Scanning pages with OCR");
    secondaryDetail = `${ocrState.donePages}/${total}`;
  } else if (lmState.phase === "loading") {
    pct = Math.max(6, Math.min(99, lmState.downloadPct));
    primaryLabel = t("Preloading smart search ({size})", { size: formatModelSize(SEARCH_MODEL_BYTES) });
    secondaryDetail = `${pct}%`;
  } else if (lmState.phase === "embedding") {
    const total = Math.max(1, lmState.totalPages);
    pct = Math.max(6, Math.min(99, Math.round((lmState.embeddedPages / total) * 100)));
    primaryLabel = t("Indexing page meaning");
    secondaryDetail = `${lmState.embeddedPages}/${total}`;
  } else if (isIndexing) {
    const total = Math.max(1, indexedTotal);
    pct = Math.max(4, Math.min(99, Math.round((indexedDone / total) * 100)));
    primaryLabel = t("Reading {done}/{total}", { done: indexedDone, total });
    secondaryDetail = `${pct}%`;
  } else if (justFinished) {
    pct = 100;
    primaryLabel =
      ocrState.phase === "ready" && ocrState.totalScannedPages > 0
        ? t("OCR & smart search ready")
        : t("Smart search ready");
    secondaryDetail = "100%";
  } else if (ocrOffer) {
    pct = 0;
    primaryLabel = t("{n} scanned pages have no text. Read them on this device? ({size} download from the OCR project's servers)", {
      n: ocrOfferPages,
      size: formatModelSize(OCR_ENGINE_BYTES),
    });
  } else if (showOcrAction) {
    pct = 0;
    primaryLabel = t("Scanned page detected — run local OCR to search and ask");
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="relative z-20 shrink-0 border-b border-[#e4e4e7] bg-[#fafafa]/95 px-3 sm:px-4 dark:border-[#23262e] dark:bg-[#14161b]/95"
    >
      <div className="mx-auto flex h-7 max-w-6xl items-center justify-between gap-3 text-[11px]">
        <div className="flex min-w-0 items-center gap-2 text-[#3f3f46] dark:text-[#d4d4d8]">
          {anyActive ? (
            <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#2563eb] dark:text-[#60a5fa]" />
          ) : justFinished ? (
            <Check className="h-3 w-3 shrink-0 text-[#16a34a] dark:text-[#4ade80]" />
          ) : (
            <ScanText className="h-3 w-3 shrink-0 text-[#2563eb] dark:text-[#60a5fa]" />
          )}
          <span className="truncate font-medium">{primaryLabel}</span>
          {secondaryDetail && (
            <>
              <span aria-hidden="true" className="text-[#a1a1aa] dark:text-[#52525b]">
                ·
              </span>
              <span className="font-code shrink-0 text-[#2563eb] dark:text-[#60a5fa]">
                {secondaryDetail}
              </span>
            </>
          )}
          {anyActive && lmActive && ocrActive && (
            <span className="hidden md:inline truncate text-[#71717a] dark:text-[#a1a1aa]">
              · {t("Smart search")} {lmState.phase === "loading" ? `${lmState.downloadPct}%` : `${lmState.embeddedPages}/${lmState.totalPages}`}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {ocrOffer && !anyActive && (
            <>
              <button
                type="button"
                onClick={onAcceptOcr}
                className="inline-flex h-5 items-center gap-1 rounded bg-[#2563eb] px-2 text-[11px] font-medium text-white whitespace-nowrap transition-colors hover:bg-[#1d4ed8]"
              >
                <ScanText className="h-3 w-3" />
                {t("Read text")}
              </button>
              <button
                type="button"
                onClick={onDeclineOcr}
                className="inline-flex h-5 items-center rounded px-2 text-[11px] font-medium text-[#3f3f46] whitespace-nowrap hover:bg-[#e4e4e7]/70 dark:text-[#d4d4d8] dark:hover:bg-[#272a33]"
              >
                {t("Not now")}
              </button>
            </>
          )}
          {showOcrAction && !ocrOffer && !anyActive && onTriggerOcrPage && (
            <button
              type="button"
              onClick={onTriggerOcrPage}
              className="inline-flex h-5 items-center gap-1 rounded bg-[#2563eb] px-2 text-[11px] font-medium text-white whitespace-nowrap transition-colors hover:bg-[#1d4ed8]"
            >
              <ScanText className="h-3 w-3" />
              {t("Scan page (OCR, {size})", { size: formatModelSize(OCR_ENGINE_BYTES) })}
            </button>
          )}
          <button
            type="button"
            onClick={() => setDismissed(true)}
            aria-label={t("Dismiss loading bar")}
            className="inline-flex h-5 w-5 items-center justify-center rounded text-[#71717a] hover:bg-[#e4e4e7]/70 hover:text-[#18181b] dark:text-[#a1a1aa] dark:hover:bg-[#272a33] dark:hover:text-[#fafafa]"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Compositor-only bottom hairline progress track */}
      {pct > 0 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] overflow-hidden bg-[#e4e4e7]/60 dark:bg-[#272a33]">
          <div
            className={`h-full origin-left transition-transform duration-200 ease-out ${
              justFinished
                ? "bg-[#16a34a] dark:bg-[#4ade80]"
                : "bg-[#2563eb] dark:bg-[#60a5fa]"
            }`}
            style={{ transform: `scaleX(${Math.max(0.03, Math.min(1, pct / 100))})` }}
          />
        </div>
      )}
    </div>
  );
};
