import type {
  IndexedPage,
  PageVectorEntry,
  SavedSnip,
  StoredPdfMeta,
  StoredPdfRecord,
} from "../types";
import { t } from "./i18n";
import type { PersistedSearchIndex } from "./searchIndexCache";

const SEARCH_INDEX_SCHEMA_VERSION = 2;
const DEFAULT_SEARCH_INDEX_MAX_BYTES = 50 * 1024 * 1024;

const DB_NAME = "pdf_reader_hnh_v2";
const DB_VERSION = 5;
const STORE_META = "meta";
const STORE_FILES = "files";
const STORE_INDEX = "page_index_v2";
const STORE_VECTORS_LEGACY = "page_vectors_v1";
const STORE_VECTORS_V2 = "page_vectors_v2";
/**
 * Snip images (up to 40 × ~220 kB per PDF) live apart from the meta record, which is rewritten on
 * every page turn and read whole by the Recent list. Keyed by PDF id; the value is SavedSnip[].
 */
const STORE_SNIPS = "snips_v1";
/**
 * Compact per-book BM25 & inverted postings index for instant reopen and library-wide search
 * without loading raw PDF bytes. Keyed by `id` (`PersistedSearchIndex`).
 */
const STORE_SEARCH_INDEX = "search_index_v1";

/**
 * Increment whenever vector quantization, chunking format, or model embedding space changes
 * so stale cached vectors are automatically invalidated and cleanly regenerated on demand.
 */
export const VECTOR_SCHEMA_VERSION = 2;
export const DEFAULT_VECTOR_MODEL_ID = "potion-base-2M-int8";

export interface VectorCacheLimits {
  /** Maximum number of distinct PDFs whose page embeddings are retained in IndexedDB. */
  maxDocs: number;
  /** Maximum approximate total byte budget across all cached PDF embedding sets. */
  maxBytes: number;
}

export const DEFAULT_VECTOR_CACHE_LIMITS: VectorCacheLimits = {
  maxDocs: 8,
  maxBytes: 48 * 1024 * 1024, // 48 MB
};

export interface StoredVectorRecord {
  id: string;
  schemaVersion: number;
  modelId: string;
  dim: number;
  byteSize: number;
  lastAccessedAt: number;
  updatedAt: number;
  vectors: PageVectorEntry[];
}

export interface SaveVectorsOptions {
  modelId?: string;
  limits?: Partial<VectorCacheLimits>;
  now?: number;
}

export interface SaveVectorsResult {
  saved: boolean;
  evictedIds: string[];
  byteSize: number;
}

export interface LoadVectorsOptions {
  expectedDim?: number;
  expectedModelId?: string;
  now?: number;
}

export interface VectorCacheStats {
  docCount: number;
  totalBytes: number;
  schemaVersion: number;
  entries: Array<{
    id: string;
    dim: number;
    byteSize: number;
    lastAccessedAt: number;
    vectorCount: number;
  }>;
}

/**
 * Estimates the retained RAM / IndexedDB footprint of an array of Int8 page vectors,
 * including quantized vector bytes, UTF-16 passage strings, headings, and per-entry overhead.
 */
export function estimateVectorsByteSize(vectors: PageVectorEntry[]): number {
  let bytes = 0;
  for (let i = 0; i < vectors.length; i++) {
    const entry = vectors[i];
    if (!entry) continue;
    bytes +=
      (entry.vector?.byteLength ?? entry.vector?.length ?? 0) +
      (entry.heading?.length ?? 0) * 2 +
      (entry.text?.length ?? 0) * 2 +
      64;
  }
  return bytes;
}

function isValidVectorArray(raw: unknown, expectedDim?: number): raw is PageVectorEntry[] {
  if (!Array.isArray(raw) || raw.length === 0) return false;
  const first = raw[0] as Partial<PageVectorEntry> | undefined;
  if (
    !first ||
    typeof first.page !== "number" ||
    !first.vector ||
    typeof first.vector.length !== "number" ||
    first.vector.length <= 0
  ) {
    return false;
  }
  if (expectedDim !== undefined && expectedDim > 0 && first.vector.length !== expectedDim) {
    return false;
  }
  return true;
}

function isValidStoredVectorRecord(
  raw: unknown,
  expectedDim?: number,
  expectedModelId?: string
): raw is StoredVectorRecord {
  if (!raw || typeof raw !== "object") return false;
  const rec = raw as Partial<StoredVectorRecord>;
  if (typeof rec.id !== "string" || rec.schemaVersion !== VECTOR_SCHEMA_VERSION) return false;
  if (expectedModelId && rec.modelId !== expectedModelId) return false;
  if (!isValidVectorArray(rec.vectors, expectedDim)) return false;
  if (typeof rec.dim === "number" && rec.dim > 0 && rec.vectors[0].vector.length !== rec.dim) {
    return false;
  }
  return true;
}

/**
 * A transaction that runs out of quota aborts without firing "error" or "complete";
 * every promise below also settles on "abort" so callers never wait forever.
 */
function abortError(): Error {
  return Object.assign(new Error("Browser storage transaction was aborted."), { name: "AbortError" });
}

/**
 * Why saved PDFs could not be read or written. "Missing" is not a problem: a load that finds
 * nothing resolves null. These are the cases where the data may still be there.
 *  - blocked: another tab holds an older version of the database open
 *  - quota: the browser's storage for this site is full
 *  - unavailable: storage is off, private browsing, or the database failed
 */
export type StorageProblem = "blocked" | "quota" | "unavailable";

export class StorageUnavailableError extends Error {
  readonly problem: StorageProblem;
  constructor(problem: StorageProblem, cause?: unknown) {
    super(cause instanceof Error ? cause.message : `Browser storage ${problem}`);
    this.name = "StorageUnavailableError";
    this.problem = problem;
  }
}

export function storageProblemOf(err: unknown): StorageProblem {
  if (err instanceof StorageUnavailableError) return err.problem;
  const name = (err as { name?: unknown } | null)?.name;
  if (name === "BlockedError") return "blocked";
  if (name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED") return "quota";
  return "unavailable";
}

/** The reader-facing sentence for a storage problem (already translated). */
export function storageProblemMessage(problem: StorageProblem): string {
  switch (problem) {
    case "blocked":
      return t("Saved PDFs can't be read while another tab of this app is open. Close the other tabs, then reload.");
    case "quota":
      return t("This browser's storage for the app is full. Remove a PDF from Recent to make room.");
    default:
      return t("This browser isn't letting the app use its storage (private browsing or storage turned off). PDFs still open, but aren't remembered.");
  }
}

let cachedDbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (cachedDbPromise) return cachedDbPromise;

  cachedDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    let gaveUp = false;
    // A tab still running an older version can hold the upgrade back indefinitely: fail now so
    // the app works without storage instead of waiting, and close the database if it opens later.
    req.onblocked = () => {
      gaveUp = true;
      cachedDbPromise = null;
      reject(
        Object.assign(
          new Error(t("Close other tabs of this app to use saved PDFs.")),
          { name: "BlockedError" }
        )
      );
    };
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_FILES)) {
        db.createObjectStore(STORE_FILES);
      }
      if (!db.objectStoreNames.contains(STORE_INDEX)) {
        db.createObjectStore(STORE_INDEX);
      }
      if (!db.objectStoreNames.contains(STORE_VECTORS_LEGACY)) {
        db.createObjectStore(STORE_VECTORS_LEGACY);
      }
      if (!db.objectStoreNames.contains(STORE_VECTORS_V2)) {
        db.createObjectStore(STORE_VECTORS_V2, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_SNIPS)) {
        db.createObjectStore(STORE_SNIPS);
      }
      if (!db.objectStoreNames.contains(STORE_SEARCH_INDEX)) {
        db.createObjectStore(STORE_SEARCH_INDEX, { keyPath: "id" });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      if (gaveUp) {
        db.close();
        return;
      }
      db.onclose = () => {
        cachedDbPromise = null;
      };
      db.onversionchange = () => {
        db.close();
        cachedDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      cachedDbPromise = null;
      reject(req.error);
    };
  });

  return cachedDbPromise;
}

/**
 * Writes `value` for PDF `id` only if that PDF's bytes are stored. A failed save (full quota)
 * or a delete must not leave a Recent entry with no file, or an orphan index/vector record
 * written by a late checkpoint.
 */
async function putForStoredFile(
  storeName: string,
  id: string,
  value: unknown,
  outOfLineKey: boolean
): Promise<boolean> {
  const db = await openDb();
  let wrote = false;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_FILES, storeName], "readwrite");
    const countReq = tx.objectStore(STORE_FILES).count(id);
    countReq.onsuccess = () => {
      if (countReq.result > 0) {
        const store = tx.objectStore(storeName);
        if (outOfLineKey) store.put(value, id);
        else store.put(value);
        wrote = true;
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? abortError());
  });
  return wrote;
}

async function deleteVectorStoresEntry(db: IDBDatabase, id: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_VECTORS_V2, STORE_VECTORS_LEGACY], "readwrite");
    tx.objectStore(STORE_VECTORS_V2).delete(id);
    tx.objectStore(STORE_VECTORS_LEGACY).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? abortError());
  }).catch(() => undefined);
}

/**
 * Evicts least-recently-accessed vector records from IndexedDB while the cache exceeds
 * `maxDocs` or `maxBytes`. Never evicts `protectedId` (the active PDF being saved/read).
 */
async function enforceVectorCacheLru(
  db: IDBDatabase,
  protectedId: string | null,
  limits: VectorCacheLimits
): Promise<string[]> {
  const allRecords = await new Promise<StoredVectorRecord[]>((resolve, reject) => {
    const tx = db.transaction(STORE_VECTORS_V2, "readonly");
    const req = tx.objectStore(STORE_VECTORS_V2).getAll();
    req.onsuccess = () => resolve((req.result as StoredVectorRecord[]) || []);
    req.onerror = () => reject(req.error);
    tx.onabort = () => reject(tx.error ?? abortError());
  });

  const evictedIds: string[] = [];
  const validRecords: StoredVectorRecord[] = [];

  for (const rec of allRecords) {
    if (!rec || typeof rec.id !== "string") continue;
    // Automatically purge records from incompatible older/newer schemas
    if (rec.schemaVersion !== VECTOR_SCHEMA_VERSION) {
      evictedIds.push(rec.id);
    } else {
      validRecords.push(rec);
    }
  }

  let totalBytes = validRecords.reduce(
    (sum, r) => sum + (typeof r.byteSize === "number" ? r.byteSize : estimateVectorsByteSize(r.vectors || [])),
    0
  );
  let remainingDocs = validRecords.length;

  // Sort oldest-accessed first for deterministic LRU eviction
  const candidates = validRecords
    .filter((r) => r.id !== protectedId)
    .sort((a, b) => (a.lastAccessedAt || 0) - (b.lastAccessedAt || 0) || (a.updatedAt || 0) - (b.updatedAt || 0));

  for (const cand of candidates) {
    if (remainingDocs <= limits.maxDocs && totalBytes <= limits.maxBytes) break;
    evictedIds.push(cand.id);
    remainingDocs--;
    totalBytes -= typeof cand.byteSize === "number" ? cand.byteSize : estimateVectorsByteSize(cand.vectors || []);
  }

  if (evictedIds.length > 0) {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_VECTORS_V2, STORE_VECTORS_LEGACY], "readwrite");
      const v2 = tx.objectStore(STORE_VECTORS_V2);
      const legacy = tx.objectStore(STORE_VECTORS_LEGACY);
      for (const evId of evictedIds) {
        v2.delete(evId);
        legacy.delete(evId);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? abortError());
    });
  }

  return evictedIds;
}

async function touchVectorRecordAccess(
  db: IDBDatabase,
  record: StoredVectorRecord,
  now: number
): Promise<void> {
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_VECTORS_V2, "readwrite");
      tx.objectStore(STORE_VECTORS_V2).put({
        ...record,
        lastAccessedAt: now,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? abortError());
    });
  } catch {
    // Non-fatal LRU touch error
  }
}

export async function listStoredPdfs(): Promise<StoredPdfMeta[]> {
  return (await listStoredPdfsChecked()).items;
}

/** Like listStoredPdfs, but says when storage could not be read instead of looking empty. */
export async function listStoredPdfsChecked(
  options: { withSnips?: boolean } = {}
): Promise<{ items: StoredPdfMeta[]; problem: StorageProblem | null }> {
  try {
    return { items: await readAllMeta(options.withSnips ?? false), problem: null };
  } catch (err) {
    return { items: [], problem: storageProblemOf(err) };
  }
}

/**
 * The snips array last written (or read) for each PDF. The app replaces the array only when a
 * snip changes, so a save whose array is the same object (a page turn) skips the snip images.
 */
const snipsOnDisk = new Map<string, SavedSnip[] | undefined>();

function splitSnips(meta: StoredPdfMeta): { rest: StoredPdfMeta; snips: SavedSnip[] | undefined } {
  const { snips, ...rest } = meta;
  return { rest, snips };
}

/** Meta records from before snips had their own store still carry them inline. */
async function moveInlineSnips(db: IDBDatabase, legacy: StoredPdfMeta[]): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_META, STORE_SNIPS], "readwrite");
    for (const meta of legacy) {
      const { rest, snips } = splitSnips(meta);
      tx.objectStore(STORE_SNIPS).put(snips ?? [], meta.id);
      tx.objectStore(STORE_META).put(rest);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? abortError());
  }).catch(() => undefined);
}

async function readAllMeta(withSnips = false): Promise<StoredPdfMeta[]> {
  const db = await openDb();
  const items = await new Promise<StoredPdfMeta[]>((resolve, reject) => {
    const tx = db.transaction(STORE_META, "readonly");
    const req = tx.objectStore(STORE_META).getAll();
    req.onsuccess = () => resolve((req.result as StoredPdfMeta[]) || []);
    req.onerror = () => reject(req.error);
    tx.onabort = () => reject(tx.error ?? abortError());
  });
  const legacy = items.filter((m) => m.snips !== undefined);
  if (legacy.length > 0) await moveInlineSnips(db, legacy);
  let result = items;
  if (withSnips) {
    const stored = await new Promise<(SavedSnip[] | undefined)[]>((resolve, reject) => {
      const tx = db.transaction(STORE_SNIPS, "readonly");
      const store = tx.objectStore(STORE_SNIPS);
      const reqs = items.map((m) => store.get(m.id));
      tx.oncomplete = () => resolve(reqs.map((r) => r.result as SavedSnip[] | undefined));
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? abortError());
    });
    result = items.map((m, i) => {
      const snips = stored[i] ?? m.snips;
      const { rest } = splitSnips(m);
      return snips && snips.length > 0 ? { ...rest, snips } : rest;
    });
  } else {
    result = items.map((m) => (m.snips !== undefined ? splitSnips(m).rest : m));
  }
  result.sort((a, b) => b.openedAt - a.openedAt);
  return result;
}

export async function saveStoredPdf(
  meta: StoredPdfMeta,
  bytes: Uint8Array
): Promise<void> {
  const db = await openDb();
  const { rest, snips } = splitSnips(meta);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_META, STORE_FILES, STORE_SNIPS], "readwrite");
    tx.objectStore(STORE_META).put(rest);
    tx.objectStore(STORE_FILES).put(bytes, meta.id);
    // No snips field means "unknown" (a meta from the Recent list): leave stored snips alone.
    if (snips && snips.length > 0) tx.objectStore(STORE_SNIPS).put(snips, meta.id);
    else if (snips) tx.objectStore(STORE_SNIPS).delete(meta.id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? abortError());
  });
  if (snips) snipsOnDisk.set(meta.id, snips);
}

/**
 * Writes the meta record, and the snips only when the array changed since the last write.
 * A meta without a snips field (the Recent list strips them) never touches stored snips.
 * Resolves false when the browser refused the write (storage full or blocked), so the caller can say so.
 */
export async function updateStoredMeta(meta: StoredPdfMeta): Promise<boolean> {
  const { rest, snips } = splitSnips(meta);
  const writeSnips = snips !== undefined && (!snipsOnDisk.has(meta.id) || snipsOnDisk.get(meta.id) !== snips);
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const stores = writeSnips ? [STORE_FILES, STORE_META, STORE_SNIPS] : [STORE_FILES, STORE_META];
      const tx = db.transaction(stores, "readwrite");
      const countReq = tx.objectStore(STORE_FILES).count(meta.id);
      countReq.onsuccess = () => {
        if (countReq.result === 0) return;
        tx.objectStore(STORE_META).put(rest);
        if (writeSnips) {
          if (snips && snips.length > 0) tx.objectStore(STORE_SNIPS).put(snips, meta.id);
          else tx.objectStore(STORE_SNIPS).delete(meta.id);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? abortError());
    });
    if (writeSnips) snipsOnDisk.set(meta.id, snips);
    return true;
  } catch {
    return false;
  }
}

export async function saveStoredPageIndex(
  id: string,
  indexedPages: IndexedPage[]
): Promise<void> {
  try {
    await putForStoredFile(STORE_INDEX, id, indexedPages, true);
  } catch {
    // Ignore cache write errors
  }
}

/**
 * Persists page embeddings in the schema-versioned IndexedDB vector store (`page_vectors_v2`)
 * and enforces LRU eviction across documents when count or byte limits are exceeded.
 */
export async function saveStoredVectors(
  id: string,
  vectors: PageVectorEntry[],
  options?: SaveVectorsOptions
): Promise<SaveVectorsResult> {
  const byteSize = estimateVectorsByteSize(vectors);
  if (!vectors || vectors.length === 0) {
    return { saved: false, evictedIds: [], byteSize: 0 };
  }

  const now = options?.now ?? Date.now();
  const dim = vectors[0]?.vector?.length ?? 0;
  const limits: VectorCacheLimits = {
    maxDocs: options?.limits?.maxDocs ?? DEFAULT_VECTOR_CACHE_LIMITS.maxDocs,
    maxBytes: options?.limits?.maxBytes ?? DEFAULT_VECTOR_CACHE_LIMITS.maxBytes,
  };
  const record: StoredVectorRecord = {
    id,
    schemaVersion: VECTOR_SCHEMA_VERSION,
    modelId: options?.modelId ?? DEFAULT_VECTOR_MODEL_ID,
    dim,
    byteSize,
    lastAccessedAt: now,
    updatedAt: now,
    vectors,
  };

  try {
    const db = await openDb();
    let wrote = false;

    const writeRecord = async () => {
      let didWrite = false;
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(
          [STORE_FILES, STORE_VECTORS_V2, STORE_VECTORS_LEGACY],
          "readwrite"
        );
        const countReq = tx.objectStore(STORE_FILES).count(id);
        countReq.onsuccess = () => {
          if (countReq.result > 0) {
            tx.objectStore(STORE_VECTORS_V2).put(record);
            tx.objectStore(STORE_VECTORS_LEGACY).delete(id);
            didWrite = true;
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? abortError());
      });
      return didWrite;
    };

    try {
      wrote = await writeRecord();
    } catch {
      // If browser storage quota was hit, aggressively evict older vector caches and retry once.
      await enforceVectorCacheLru(db, id, {
        maxDocs: 1,
        maxBytes: Math.max(byteSize, Math.floor(limits.maxBytes * 0.25)),
      }).catch(() => []);
      wrote = await writeRecord();
    }

    if (!wrote) {
      return { saved: false, evictedIds: [], byteSize: 0 };
    }

    const evictedIds = await enforceVectorCacheLru(db, id, limits).catch(() => []);
    return { saved: true, evictedIds, byteSize };
  } catch {
    return { saved: false, evictedIds: [], byteSize: 0 };
  }
}

/**
 * Loads persisted page embeddings for `id`, validating schema version and dimensions,
 * transparently migrating legacy v1 records, purging stale/incompatible entries,
 * and updating `lastAccessedAt` for LRU tracking.
 */
export async function loadStoredVectors(
  id: string,
  options?: LoadVectorsOptions
): Promise<PageVectorEntry[] | undefined> {
  try {
    const db = await openDb();
    const now = options?.now ?? Date.now();
    const { v2Raw, legacyRaw } = await new Promise<{
      v2Raw: unknown;
      legacyRaw: unknown;
    }>((resolve, reject) => {
      const tx = db.transaction([STORE_VECTORS_V2, STORE_VECTORS_LEGACY], "readonly");
      const v2Req = tx.objectStore(STORE_VECTORS_V2).get(id);
      const legacyReq = tx.objectStore(STORE_VECTORS_LEGACY).get(id);
      tx.oncomplete = () => resolve({ v2Raw: v2Req.result, legacyRaw: legacyReq.result });
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? abortError());
    });

    if (v2Raw !== undefined) {
      if (isValidStoredVectorRecord(v2Raw, options?.expectedDim, options?.expectedModelId)) {
        void touchVectorRecordAccess(db, v2Raw, now);
        return v2Raw.vectors;
      }
      // Schema version or model/dimension mismatch -> purge stale entry cleanly
      await deleteVectorStoresEntry(db, id);
      return undefined;
    }

    if (legacyRaw !== undefined) {
      if (isValidVectorArray(legacyRaw, options?.expectedDim)) {
        // Transparently migrate legacy v1 vectors into versioned v2 store
        void saveStoredVectors(id, legacyRaw, {
          modelId: options?.expectedModelId ?? DEFAULT_VECTOR_MODEL_ID,
          now,
        });
        return legacyRaw;
      }
      await deleteVectorStoresEntry(db, id);
    }

    return undefined;
  } catch {
    return undefined;
  }
}

export async function getVectorCacheStats(): Promise<VectorCacheStats> {
  try {
    const db = await openDb();
    const allRecords = await new Promise<StoredVectorRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_VECTORS_V2, "readonly");
      const req = tx.objectStore(STORE_VECTORS_V2).getAll();
      req.onsuccess = () => resolve((req.result as StoredVectorRecord[]) || []);
      req.onerror = () => reject(req.error);
      tx.onabort = () => reject(tx.error ?? abortError());
    });

    const entries = allRecords
      .filter((r) => r && r.schemaVersion === VECTOR_SCHEMA_VERSION)
      .map((r) => ({
        id: r.id,
        dim: r.dim,
        byteSize: typeof r.byteSize === "number" ? r.byteSize : estimateVectorsByteSize(r.vectors || []),
        lastAccessedAt: r.lastAccessedAt || 0,
        vectorCount: Array.isArray(r.vectors) ? r.vectors.length : 0,
      }))
      .sort((a, b) => b.lastAccessedAt - a.lastAccessedAt);

    const totalBytes = entries.reduce((sum, e) => sum + e.byteSize, 0);
    return {
      docCount: entries.length,
      totalBytes,
      schemaVersion: VECTOR_SCHEMA_VERSION,
      entries,
    };
  } catch {
    return {
      docCount: 0,
      totalBytes: 0,
      schemaVersion: VECTOR_SCHEMA_VERSION,
      entries: [],
    };
  }
}

/**
 * Resolves null when the PDF is not saved. Rejects with StorageUnavailableError when storage
 * could not be read, so the caller does not tell the reader their file was deleted.
 */
export async function loadStoredPdf(id: string): Promise<StoredPdfRecord | null> {
  try {
    const db = await openDb();
    const now = Date.now();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(
        [STORE_META, STORE_FILES, STORE_INDEX, STORE_VECTORS_V2, STORE_VECTORS_LEGACY, STORE_SNIPS],
        "readonly"
      );
      const metaReq = tx.objectStore(STORE_META).get(id);
      const snipsReq = tx.objectStore(STORE_SNIPS).get(id);
      const fileReq = tx.objectStore(STORE_FILES).get(id);
      const indexReq = tx.objectStore(STORE_INDEX).get(id);
      const v2Req = tx.objectStore(STORE_VECTORS_V2).get(id);
      const legacyReq = tx.objectStore(STORE_VECTORS_LEGACY).get(id);
      tx.oncomplete = () => {
        const rawMeta = metaReq.result as StoredPdfMeta | undefined;
        const ownSnips = snipsReq.result as SavedSnip[] | undefined;
        let meta = rawMeta;
        if (rawMeta) {
          const { rest, snips: inlineSnips } = splitSnips(rawMeta);
          const snips = ownSnips ?? inlineSnips;
          meta = snips && snips.length > 0 ? { ...rest, snips } : rest;
          // Inline (older) snips are not on disk in their own store yet: the next save moves them.
          if (ownSnips !== undefined || inlineSnips === undefined) snipsOnDisk.set(id, meta.snips);
          else snipsOnDisk.delete(id);
        }
        const rawBytes = fileReq.result as Uint8Array | ArrayBuffer | undefined;
        const indexedPages = indexReq.result as IndexedPage[] | undefined;
        const v2Raw = v2Req.result as unknown;
        const legacyRaw = legacyReq.result as unknown;

        if (!meta || !rawBytes) {
          // Metadata without its file (left by an older version) is a dead Recent entry: remove it.
          if (meta && !rawBytes) {
            deleteStoredPdf(id).finally(() => resolve(null));
            return;
          }
          resolve(null);
          return;
        }

        let vectors: PageVectorEntry[] | undefined;
        if (v2Raw !== undefined) {
          if (isValidStoredVectorRecord(v2Raw)) {
            vectors = v2Raw.vectors;
            void touchVectorRecordAccess(db, v2Raw, now);
          } else {
            // Incompatible schema version: drop silently so vectors rebuild cleanly when needed.
            void deleteVectorStoresEntry(db, id);
          }
        } else if (legacyRaw !== undefined) {
          if (isValidVectorArray(legacyRaw)) {
            vectors = legacyRaw;
            void saveStoredVectors(id, legacyRaw, { now });
          } else {
            void deleteVectorStoresEntry(db, id);
          }
        }

        const bytes = rawBytes instanceof Uint8Array ? rawBytes : new Uint8Array(rawBytes);
        resolve({ meta, bytes, indexedPages, vectors });
      };
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? abortError());
    });
  } catch (err) {
    throw new StorageUnavailableError(storageProblemOf(err), err);
  }
}

/** loadStoredPdf for callers that can carry on without the saved copy. */
export async function loadStoredPdfOrNull(id: string): Promise<StoredPdfRecord | null> {
  try {
    return await loadStoredPdf(id);
  } catch {
    return null;
  }
}

export async function deleteStoredPdf(id: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        [STORE_META, STORE_FILES, STORE_INDEX, STORE_VECTORS_LEGACY, STORE_VECTORS_V2, STORE_SNIPS, STORE_SEARCH_INDEX],
        "readwrite"
      );
      tx.objectStore(STORE_META).delete(id);
      tx.objectStore(STORE_SNIPS).delete(id);
      snipsOnDisk.delete(id);
      tx.objectStore(STORE_FILES).delete(id);
      tx.objectStore(STORE_INDEX).delete(id);
      tx.objectStore(STORE_VECTORS_LEGACY).delete(id);
      tx.objectStore(STORE_VECTORS_V2).delete(id);
      tx.objectStore(STORE_SEARCH_INDEX).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? abortError());
    });
  } catch {
    // ignore
  }
}

function isValidPersistedSearchIndex(raw: unknown): raw is PersistedSearchIndex {
  if (!raw || typeof raw !== "object") return false;
  const rec = raw as Partial<PersistedSearchIndex>;
  return (
    typeof rec.id === "string" &&
    rec.schemaVersion === SEARCH_INDEX_SCHEMA_VERSION &&
    typeof rec.pageCount === "number" &&
    Array.isArray(rec.pageLens) &&
    !!rec.postings &&
    typeof rec.postings === "object"
  );
}

async function enforceSearchIndexLru(
  db: IDBDatabase,
  protectedId: string,
  maxBytes: number
): Promise<string[]> {
  const all = await new Promise<PersistedSearchIndex[]>((resolve, reject) => {
    const tx = db.transaction(STORE_SEARCH_INDEX, "readonly");
    const req = tx.objectStore(STORE_SEARCH_INDEX).getAll();
    req.onsuccess = () => resolve((req.result as PersistedSearchIndex[]) || []);
    req.onerror = () => reject(req.error);
    tx.onabort = () => reject(tx.error ?? abortError());
  });
  let total = all.reduce((s, r) => s + (typeof r?.byteSize === "number" ? r.byteSize : 0), 0);
  if (total <= maxBytes) return [];
  const candidates = all
    .filter((r) => r && r.id !== protectedId)
    .sort((a, b) => (a.lastAccessedAt || 0) - (b.lastAccessedAt || 0));
  const evicted: string[] = [];
  for (const rec of candidates) {
    if (total <= maxBytes) break;
    evicted.push(rec.id);
    total -= typeof rec.byteSize === "number" ? rec.byteSize : 0;
  }
  if (evicted.length === 0) return [];
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_SEARCH_INDEX, "readwrite");
    const store = tx.objectStore(STORE_SEARCH_INDEX);
    for (const id of evicted) store.delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? abortError());
  });
  return evicted;
}

/**
 * Persists a compact BM25 search index snapshot for `index.id` only if its PDF bytes still exist,
 * enforcing the soft LRU byte cap automatically.
 */
export async function saveStoredSearchIndex(
  index: PersistedSearchIndex,
  maxBytes: number = DEFAULT_SEARCH_INDEX_MAX_BYTES
): Promise<boolean> {
  if (!isValidPersistedSearchIndex(index)) return false;
  try {
    const wrote = await putForStoredFile(STORE_SEARCH_INDEX, index.id, index, false);
    if (!wrote) return false;
    const db = await openDb();
    await enforceSearchIndexLru(db, index.id, maxBytes).catch(() => []);
    return true;
  } catch {
    return false;
  }
}

/** Loads a persisted BM25 search index for instant reopen (returns null if missing or outdated). */
export async function loadStoredSearchIndex(id: string): Promise<PersistedSearchIndex | null> {
  try {
    const db = await openDb();
    const raw = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(STORE_SEARCH_INDEX, "readonly");
      const req = tx.objectStore(STORE_SEARCH_INDEX).get(id);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      tx.onabort = () => reject(tx.error ?? abortError());
    });
    if (!isValidPersistedSearchIndex(raw)) return null;
    // Best-effort LRU timestamp refresh
    const touched: PersistedSearchIndex = { ...raw, lastAccessedAt: Date.now() };
    void putForStoredFile(STORE_SEARCH_INDEX, id, touched, false).catch(() => false);
    return raw;
  } catch {
    return null;
  }
}

/** Lists all valid persisted search indexes for cross-library search without loading PDF bytes. */
export async function listStoredSearchIndexes(): Promise<PersistedSearchIndex[]> {
  try {
    const db = await openDb();
    const raw = await new Promise<unknown[]>((resolve, reject) => {
      const tx = db.transaction(STORE_SEARCH_INDEX, "readonly");
      const req = tx.objectStore(STORE_SEARCH_INDEX).getAll();
      req.onsuccess = () => resolve((req.result as unknown[]) || []);
      req.onerror = () => reject(req.error);
      tx.onabort = () => reject(tx.error ?? abortError());
    });
    return raw.filter(isValidPersistedSearchIndex);
  } catch {
    return [];
  }
}

/** Lists IDs of PDFs that have a valid persisted search index in IndexedDB. */
export async function listStoredSearchIndexIds(): Promise<Set<string>> {
  const all = await listStoredSearchIndexes();
  return new Set(all.map((r) => r.id));
}

export interface SearchIndexCacheStats {
  docCount: number;
  totalBytes: number;
  maxBytes: number;
  schemaVersion: number;
  entries: Array<{
    id: string;
    fileName: string;
    pageCount: number;
    byteSize: number;
    lastAccessedAt: number;
  }>;
}

/** Returns compact size and document statistics for the persisted BM25 search index cache. */
export async function getSearchIndexCacheStats(): Promise<SearchIndexCacheStats> {
  try {
    const all = await listStoredSearchIndexes();
    const entries = all
      .map((r) => ({
        id: r.id,
        fileName: r.fileName,
        pageCount: r.pageCount,
        byteSize: typeof r.byteSize === "number" ? r.byteSize : 0,
        lastAccessedAt: r.lastAccessedAt || 0,
      }))
      .sort((a, b) => b.lastAccessedAt - a.lastAccessedAt);
    const totalBytes = entries.reduce((sum, e) => sum + e.byteSize, 0);
    return {
      docCount: entries.length,
      totalBytes,
      maxBytes: DEFAULT_SEARCH_INDEX_MAX_BYTES,
      schemaVersion: SEARCH_INDEX_SCHEMA_VERSION,
      entries,
    };
  } catch {
    return {
      docCount: 0,
      totalBytes: 0,
      maxBytes: DEFAULT_SEARCH_INDEX_MAX_BYTES,
      schemaVersion: SEARCH_INDEX_SCHEMA_VERSION,
      entries: [],
    };
  }
}

/** Clears all cached BM25 search index snapshots (saved PDFs remain intact and re-index on reopen). */
export async function clearSearchIndexCache(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SEARCH_INDEX, "readwrite");
      tx.objectStore(STORE_SEARCH_INDEX).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? abortError());
    });
  } catch {
    // ignore
  }
}

/** Clears all cached Int8 page embedding vectors (saved PDFs and highlights remain intact). */
export async function clearVectorCache(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_VECTORS_V2, STORE_VECTORS_LEGACY], "readwrite");
      tx.objectStore(STORE_VECTORS_V2).clear();
      tx.objectStore(STORE_VECTORS_LEGACY).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? abortError());
    });
  } catch {
    // ignore
  }
}

/** Headroom kept for highlights, page text and search vectors written after the PDF itself. */
const SAVE_HEADROOM_BYTES = 8 * 1024 * 1024;

/**
 * False when the browser says the PDF can't fit in what is left of this site's storage, so the app
 * can say so up front instead of failing halfway through the write. Unknown (no estimate) is true.
 */
export async function pdfFitsInStorage(
  bytes: number,
  storage: { estimate?: () => Promise<{ usage?: number; quota?: number }> } | undefined = typeof navigator !== "undefined"
    ? navigator.storage
    : undefined
): Promise<{ fits: boolean; freeBytes: number | null }> {
  try {
    const est = await storage?.estimate?.();
    if (!est || typeof est.quota !== "number" || typeof est.usage !== "number") return { fits: true, freeBytes: null };
    const freeBytes = Math.max(0, est.quota - est.usage);
    return { fits: bytes + SAVE_HEADROOM_BYTES <= freeBytes, freeBytes };
  } catch {
    return { fits: true, freeBytes: null };
  }
}
