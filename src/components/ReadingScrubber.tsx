import React, { useMemo, useRef, useState } from "react";
import type { IndexedPage, OutlineItem, PageMatch } from "../types";
import { scrubberKeyTarget } from "../lib/readerKeys";
import { t, useLang } from "../lib/i18n";

interface ReadingScrubberProps {
  totalPages: number;
  currentPage: number;
  pinnedPages: number[];
  annotatedPages: number[];
  matches: PageMatch[];
  outline: OutlineItem[];
  indexedPages: IndexedPage[];
  onScrubToPage: (page: number, isIntermediateDrag?: boolean) => void;
}

export const ReadingScrubber: React.FC<ReadingScrubberProps> = ({
  totalPages,
  currentPage,
  pinnedPages,
  annotatedPages,
  matches,
  outline,
  indexedPages,
  onScrubToPage,
}) => {
  useLang();
  const barRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const lastDragJumpRef = useRef(0);
  const [hoverInfo, setHoverInfo] = useState<{ page: number; xPct: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const sortedOutline = useMemo(
    () => [...outline].sort((a, b) => a.page - b.page),
    [outline]
  );

  if (totalPages <= 1) return null;

  const displayPage = isDragging && hoverInfo ? hoverInfo.page : currentPage;
  const progressPct = ((displayPage - 1) / Math.max(1, totalPages - 1)) * 100;

  const pageFromClientX = (clientX: number): { page: number; xPct: number } => {
    const rect = barRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return { page: 1, xPct: 0 };
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const page = Math.max(1, Math.min(totalPages, Math.round(ratio * (totalPages - 1)) + 1));
    return { page, xPct: ratio * 100 };
  };

  const getSectionAt = (page: number): string => {
    let title = "";
    for (const item of sortedOutline) {
      if (item.page <= page) title = item.title;
      else break;
    }
    if (title) return title;
    return indexedPages[page - 1]?.headings[0] || "";
  };

  const hoverTitle = hoverInfo ? getSectionAt(hoverInfo.page) : "";
  const hoverPct = hoverInfo
    ? Math.round(((hoverInfo.page - 1) / Math.max(1, totalPages - 1)) * 100)
    : 0;

  return (
    <div
      ref={barRef}
      role="slider"
      aria-label={t("Document reading progress")}
      aria-valuemin={1}
      aria-valuemax={totalPages}
      aria-valuenow={currentPage}
      aria-valuetext={t("Page {n} of {total}", { n: currentPage, total: totalPages })}
      tabIndex={0}
      onKeyDown={(e) => {
        const target = scrubberKeyTarget(e.key, currentPage, totalPages);
        if (target === null) return;
        // Handled here, so the reader's own arrow-key shortcuts do not turn the page again.
        e.preventDefault();
        e.stopPropagation();
        onScrubToPage(target, false);
      }}
      onPointerDown={(e) => {
        e.preventDefault();
        (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
        draggingRef.current = true;
        setIsDragging(true);
        const info = pageFromClientX(e.clientX);
        setHoverInfo(info);
        lastDragJumpRef.current = info.page;
        onScrubToPage(info.page, false);
      }}
      onPointerMove={(e) => {
        const info = pageFromClientX(e.clientX);
        setHoverInfo(info);
        if (draggingRef.current && info.page !== lastDragJumpRef.current) {
          lastDragJumpRef.current = info.page;
          onScrubToPage(info.page, true);
        }
      }}
      onPointerUp={(e) => {
        if (!draggingRef.current) return;
        draggingRef.current = false;
        setIsDragging(false);
        const info = pageFromClientX(e.clientX);
        if (info.page !== lastDragJumpRef.current) {
          onScrubToPage(info.page, true);
        }
        try {
          (e.currentTarget as HTMLDivElement).releasePointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }}
      onPointerCancel={() => {
        // A system gesture or a scroll took the pointer: end the drag, or hovering later
        // would keep turning pages with no button pressed.
        draggingRef.current = false;
        setIsDragging(false);
        setHoverInfo(null);
      }}
      onLostPointerCapture={() => {
        draggingRef.current = false;
        setIsDragging(false);
      }}
      onPointerLeave={() => {
        if (!draggingRef.current) setHoverInfo(null);
      }}
      className={`group relative z-20 w-full shrink-0 cursor-pointer select-none touch-none bg-[#eaeaea] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2563eb] transition-[height] duration-150 dark:bg-[#222222] ${
        isDragging ? "h-2.5" : "h-1.5 hover:h-2.5"
      }`}
    >
      {/* Taller invisible hit area, so a thumb can grab the 6 px bar on a phone */}
      <span aria-hidden="true" className="absolute inset-x-0 -top-1.5 -bottom-1.5 pointer-coarse:-top-3 pointer-coarse:-bottom-4" />

      {/* Active Progress Fill */}
      <div
        className="pointer-events-none h-full bg-[#2563eb]/75 transition-[width] duration-75 dark:bg-[#60a5fa]/75"
        style={{ width: `${progressPct}%` }}
      />

      {/* Highlight / Note Ticks (Emerald) */}
      {annotatedPages.map((p) => {
        const left = ((p - 1) / Math.max(1, totalPages - 1)) * 100;
        return (
          <span
            key={`ann-${p}`}
            aria-hidden="true"
            style={{ left: `${left}%` }}
            className="pointer-events-none absolute top-0 h-full w-0.5 -translate-x-1/2 bg-[#16a34a] dark:bg-[#4ade80]"
          />
        );
      })}

      {/* Pinned Page Ticks (Amber) */}
      {pinnedPages.map((p) => {
        const left = ((p - 1) / Math.max(1, totalPages - 1)) * 100;
        return (
          <span
            key={`pin-${p}`}
            aria-hidden="true"
            style={{ left: `${left}%` }}
            className="pointer-events-none absolute top-0 h-full w-0.5 -translate-x-1/2 bg-[#d97706] dark:bg-[#fbbf24]"
          />
        );
      })}

      {/* Search Match Ticks (Blue) */}
      {matches.map((m, idx) => {
        const left = ((m.page - 1) / Math.max(1, totalPages - 1)) * 100;
        return (
          <span
            key={`match-${m.page}-${idx}`}
            aria-hidden="true"
            style={{ left: `${left}%` }}
            className="pointer-events-none absolute top-0 h-full w-1 -translate-x-1/2 bg-[#2563eb] dark:bg-[#60a5fa]"
          />
        );
      })}

      {/* Hover / Drag Tooltip with Page, Percentage & Chapter Name */}
      {hoverInfo && (
        <div
          style={{ left: `${Math.max(10, Math.min(90, hoverInfo.xPct))}%` }}
          className="pointer-events-none absolute top-3.5 z-30 flex max-w-xs -translate-x-1/2 items-center gap-1.5 rounded-md border border-[#e0e0e0] bg-[#ffffff] px-2 py-1 text-[11px] shadow-md dark:border-[#333333] dark:bg-[#1c1c1c]"
        >
          <span className="font-code shrink-0 font-semibold text-[#2563eb] dark:text-[#60a5fa]">
            {t("p. {n}", { n: hoverInfo.page })}
          </span>
          <span className="font-code shrink-0 text-[11px] text-[#6b6b6b]">
            {hoverPct}%
          </span>
          {hoverTitle && (
            <span className="truncate text-[#404040] dark:text-[#d4d4d4]">
              {hoverTitle}
            </span>
          )}
        </div>
      )}
    </div>
  );
};
