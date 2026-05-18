import type { IndexedPage, PageVectorEntry, StoredPdfMeta, StoredPdfRecord } from "../types";

export interface LocalReopenPlan {
  meta: StoredPdfMeta;
  persist: boolean;
  indexedPages?: IndexedPage[];
  vectors?: PageVectorEntry[];
}

/**
 * Reopening a local file that matches a Recent entry. When the browser no longer
 * holds that entry's bytes, the same record is saved again, so its pins,
 * highlights and notes stay and later changes are kept.
 */
export function planLocalReopen(
  existing: StoredPdfMeta,
  stored: StoredPdfRecord | null
): LocalReopenPlan {
  if (!stored) return { meta: existing, persist: true };
  return {
    meta: stored.meta,
    persist: false,
    indexedPages: stored.indexedPages,
    vectors: stored.vectors,
  };
}
