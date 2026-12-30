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

export type PersistOpenedOutcome =
  | { kind: "saved" }
  | { kind: "updated" }
  | { kind: "updateFailed" }
  | { kind: "saveFailed"; error: unknown; freeBytes: number | null };

export interface PersistOpenedDeps {
  fitsInStorage: (byteLength: number) => Promise<{ fits: boolean; freeBytes: number | null }>;
  savePdf: (meta: StoredPdfMeta, bytes: Uint8Array) => Promise<void>;
  updateMeta: (meta: StoredPdfMeta) => Promise<boolean>;
}

/**
 * Remembers a PDF that is already on screen. The reader never waits on this: it runs after the
 * viewer has the document, and it never rejects, so a full or blocked browser storage only
 * changes what the reader is told, not whether they can read.
 */
export async function persistOpenedPdf(
  meta: StoredPdfMeta,
  bytes: Uint8Array,
  persistNew: boolean,
  deps: PersistOpenedDeps
): Promise<PersistOpenedOutcome> {
  if (!persistNew) {
    try {
      return (await deps.updateMeta(meta)) ? { kind: "updated" } : { kind: "updateFailed" };
    } catch {
      return { kind: "updateFailed" };
    }
  }
  try {
    const room = await deps.fitsInStorage(bytes.byteLength);
    if (!room.fits) {
      const error = Object.assign(new Error("PDF larger than free storage"), { name: "QuotaExceededError" });
      return { kind: "saveFailed", error, freeBytes: room.freeBytes };
    }
    await deps.savePdf(meta, bytes);
    return { kind: "saved" };
  } catch (error) {
    // freeBytes is only known to be short when the size check said so.
    return { kind: "saveFailed", error, freeBytes: null };
  }
}
