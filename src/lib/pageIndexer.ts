import type { IndexedPage, PageSignals } from "../types";
import { buildPriorityPageOrder, type PageRangeWindow } from "./seamlessUx";

export const EMPTY_SIGNALS: PageSignals = {
  hasAbstract: false,
  hasIntro: false,
  hasMethod: false,
  hasExperiments: false,
  hasConclusion: false,
  hasLimitations: false,
  hasRelatedWork: false,
  hasReferences: false,
  hasAppendix: false,
  tableCount: 0,
  figureCount: 0,
  equationScore: 0,
  citationCount: 0,
};

/** A page counts as done once it was extracted, even if it turned out blank. */
export function isPageExtracted(p: IndexedPage | undefined): boolean {
  if (!p) return false;
  return p.extracted === true || p.text.length > 0 || p.headings.length > 0 || p.captions.length > 0;
}

/**
 * Extracts every page that is not in `existingPages` yet, a batch at a time, reporting progress
 * and saving a checkpoint every 120 pages. When `priorityPage` is given, pages radiating outward
 * from the reader's current position are extracted first, followed by any `extraPriorityRange`
 * (such as back-of-book Answer Keys) so exercise-answer lookups work within seconds.
 */
export async function indexPagesProgressively(
  total: number,
  existingPages: IndexedPage[] | undefined,
  extractPage: (pageNumber: number) => Promise<IndexedPage>,
  onProgress: (indexedCount: number, total: number, pages: IndexedPage[]) => void,
  signal: AbortSignal,
  onCheckpoint?: (pages: IndexedPage[]) => void,
  priorityPage?: number,
  extraPriorityRange?: PageRangeWindow | PageRangeWindow[] | null
): Promise<IndexedPage[]> {
  const pages: IndexedPage[] = Array.from({ length: total }, (_, i) => {
    const cached = existingPages?.[i];
    if (cached && cached.page === i + 1) return cached;
    return { page: i + 1, text: "", headings: [], captions: [], signals: EMPTY_SIGNALS };
  });

  const rawMissing: number[] = [];
  for (let p = 1; p <= total; p++) {
    if (!isPageExtracted(pages[p - 1])) rawMissing.push(p);
  }
  const missingPageNums = buildPriorityPageOrder(rawMissing, priorityPage, extraPriorityRange);
  let doneCount = total - missingPageNums.length;

  if (missingPageNums.length === 0) {
    onProgress(total, total, pages);
    return pages;
  }
  if (doneCount > 0) onProgress(doneCount, total, pages);

  const BATCH_SIZE = 12;
  let lastCheckpoint = doneCount;

  for (let idx = 0; idx < missingPageNums.length; idx += BATCH_SIZE) {
    if (signal.aborted) return pages;
    const slice = missingPageNums.slice(idx, idx + BATCH_SIZE);
    await Promise.all(
      slice.map((p) => {
        if (isPageExtracted(pages[p - 1])) return Promise.resolve();
        return extractPage(p)
          .then((indexed) => {
            pages[p - 1] = { ...indexed, extracted: true };
          })
          .catch(() => {
            // keep the empty placeholder; it is retried on the next open
          });
      })
    );
    if (signal.aborted) return pages;
    doneCount = Math.min(total, doneCount + slice.length);
    onProgress(doneCount, total, pages);

    if (onCheckpoint && doneCount - lastCheckpoint >= 120) {
      lastCheckpoint = doneCount;
      onCheckpoint([...pages]);
    }

    await new Promise((r) => setTimeout(r, 0));
  }

  onProgress(total, total, pages);
  return pages;
}
