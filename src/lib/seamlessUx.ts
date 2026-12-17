import type { HighlightColor, IndexedPage, MatchRole, OutlineItem } from "../types";
import { locatePagesLocally } from "./localPageLocator";
import { sectionTitleForPage } from "./extractiveAnswer";

export interface LivePreviewHit {
  page: number;
  printedLabel?: string;
  title: string;
  snippet: string;
  highlight: string;
  role?: MatchRole;
  kind: "toc" | "match";
}

export interface PageRangeWindow {
  start: number;
  end: number;
}

/**
 * Orders missing page numbers radiating outward from `priorityPage` so the reader's
 * current chapter is indexed first. When an `extraPriorityRange` (such as a textbook's
 * back-of-book Answers section A75–A187) is detected, those pages are indexed right after
 * the immediate reading window so exercise-answer searches work within seconds even on
 * 900-page textbooks.
 */
export function buildPriorityPageOrder(
  missingPageNums: number[],
  priorityPage?: number,
  extraPriorityRange?: PageRangeWindow | PageRangeWindow[] | null
): number[] {
  if (missingPageNums.length <= 1) {
    return [...missingPageNums];
  }
  const hasAnchor = Boolean(priorityPage && priorityPage > 1);
  const rawRanges = Array.isArray(extraPriorityRange)
    ? extraPriorityRange
    : extraPriorityRange
      ? [extraPriorityRange]
      : [];
  const validRanges = rawRanges.filter((r) => r.start >= 1 && r.end >= r.start);
  const hasExtra = validRanges.length > 0;
  if (!hasAnchor && !hasExtra) {
    return [...missingPageNums];
  }

  const anchor = priorityPage && priorityPage >= 1 ? priorityPage : 1;
  const IMMEDIATE_RADIUS = 24;

  const isInExtra = (p: number): boolean => {
    for (let i = 0; i < validRanges.length; i++) {
      if (p >= validRanges[i].start && p <= validRanges[i].end) return true;
    }
    return false;
  };

  const tierOf = (p: number): number => {
    if (Math.abs(p - anchor) <= IMMEDIATE_RADIUS) return 0;
    if (hasExtra && isInExtra(p)) return 1;
    return 2;
  };

  return [...missingPageNums].sort((a, b) => {
    if (hasExtra) {
      const ta = tierOf(a);
      const tb = tierOf(b);
      if (ta !== tb) return ta - tb;
      if (ta === 1) return a - b;
    }
    const da = Math.abs(a - anchor);
    const db = Math.abs(b - anchor);
    if (da !== db) return da - db;
    // Prefer forward reading direction on ties (anchor + k before anchor - k)
    const fa = a >= anchor ? 0 : 1;
    const fb = b >= anchor ? 0 : 1;
    if (fa !== fb) return fa - fb;
    return a - b;
  });
}

/**
 * Decides whether React state should receive a fresh `indexedPages` snapshot during
 * progressive indexing. Committing every 12 pages on a 1,000-page book triggers ~85
 * whole-book re-renders; committing at early warmup + periodic milestones keeps the
 * UI responsive while still keeping search live via `indexedPagesRef`.
 */
export function shouldCommitIndexedSnapshot(
  done: number,
  total: number,
  lastCommitted: number
): boolean {
  if (total <= 0) return false;
  if (done >= total) return true;
  if (lastCommitted === 0 && done >= Math.min(24, total)) return true;
  if (total <= 60 && done - lastCommitted >= 24) return true;
  return done - lastCommitted >= 120;
}

/**
 * Builds fast (<5ms) instant type-ahead preview items as the user types in the search bar,
 * combining TOC section matches with top local conceptual matches—without moving the page
 * until the user picks an item or submits with Enter.
 */
export function buildLiveSearchPreview(
  rawQuery: string,
  pages: IndexedPage[],
  outline: OutlineItem[],
  totalPages: number,
  pageLabels: string[] = [],
  limit = 4
): LivePreviewHit[] {
  const q = rawQuery.trim();
  if (q.length < 2 || totalPages <= 0) return [];

  const seenPages = new Set<number>();
  const out: LivePreviewHit[] = [];
  const qLower = q.toLowerCase();
  const labelFor = (p: number): string | undefined => {
    const lbl = pageLabels[p - 1];
    return lbl && lbl !== String(p) ? lbl : undefined;
  };

  // 1. Instant exact/substring TOC matches feel magical while typing chapter names
  if (outline.length > 0 && !/^["“]/.test(q)) {
    for (const item of outline) {
      if (out.length >= 2) break;
      if (item.title.toLowerCase().includes(qLower) && !seenPages.has(item.page)) {
        seenPages.add(item.page);
        out.push({
          page: item.page,
          printedLabel: labelFor(item.page),
          title: item.title,
          snippet: item.title,
          highlight: item.title.split(/\s+/).slice(0, 6).join(" "),
          role: "section",
          kind: "toc",
        });
      }
    }
  }

  // 2. Fast local conceptual & keyword matches (lightweight skips Pass-2 PRF for instant typing)
  const localHits = locatePagesLocally(q, pages, outline, totalPages, pageLabels, {
    lightweight: true,
    limit: Math.max(limit, 4),
  });
  for (const hit of localHits) {
    if (out.length >= limit) break;
    if (seenPages.has(hit.page)) continue;
    seenPages.add(hit.page);
    const pageObj = pages[hit.page - 1];
    const section = hit.section || sectionTitleForPage(hit.page, outline, pageObj);
    out.push({
      page: hit.page,
      printedLabel: labelFor(hit.page),
      title: section || hit.reason,
      snippet: hit.reason,
      highlight: hit.highlight,
      role: hit.role,
      kind: "match",
    });
  }

  return out.slice(0, limit);
}

/**
 * Estimates comfortable reading minutes remaining for a section (average ~1.5 min/page
 * for dense textbooks/papers, minimum 1 min when >= 1 page remains).
 */
export function estimateReadingMinutes(pagesLeft: number | null): number | null {
  if (pagesLeft === null || pagesLeft <= 0) return null;
  return Math.max(1, Math.round(pagesLeft * 1.5));
}

/**
 * Extracts a direct downloadable https:// PDF link from pasted clipboard text so a user
 * on the start screen can simply press Ctrl+V / Cmd+V without opening the URL form.
 */
export function extractPastedPdfUrl(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed || /\s/.test(trimmed) || trimmed.length > 1000) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  const pathLower = parsed.pathname.toLowerCase();
  const hostLower = parsed.hostname.toLowerCase();
  if (
    pathLower.endsWith(".pdf") ||
    pathLower.includes("/pdf/") ||
    (hostLower.endsWith("arxiv.org") && /^\/pdf\/[\w.-]+/.test(pathLower)) ||
    (hostLower.endsWith("openreview.net") && pathLower === "/pdf")
  ) {
    return parsed.toString();
  }
  return null;
}

const VALID_HIGHLIGHT_COLORS = new Set<HighlightColor>(["yellow", "green", "blue", "rose"]);

export function parseStoredHighlightColor(raw: string | null | undefined): HighlightColor {
  if (raw && VALID_HIGHLIGHT_COLORS.has(raw as HighlightColor)) {
    return raw as HighlightColor;
  }
  return "yellow";
}

/**
 * Roving active-index helper for keyboard navigation inside the search dropdown.
 */
export function stepDropdownIndex(
  current: number,
  delta: 1 | -1,
  count: number
): number {
  if (count <= 0) return -1;
  if (current < 0) return delta === 1 ? 0 : count - 1;
  return (current + delta + count) % count;
}

/**
 * Computes reading completion percentage for a stored PDF meta row (0..100).
 */
export function readingProgressPercent(lastPage: number, pageCount: number): number {
  if (pageCount <= 1) return 100;
  const clamped = Math.max(1, Math.min(pageCount, lastPage));
  return Math.round(((clamped - 1) / (pageCount - 1)) * 100);
}
