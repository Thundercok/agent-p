import type {
  IndexedPage,
  PageVectorEntry,
  StoredPdfMeta,
  StoredPdfRecord,
} from "../types";
import { t } from "./i18n";

const DB_NAME = "pdf_reader_hnh_v2";
const DB_VERSION = 2;
const STORE_META = "meta";
const STORE_FILES = "files";
const STORE_INDEX = "page_index_v2";
const STORE_VECTORS = "page_vectors_v1";

/**
 * A transaction that runs out of quota aborts without firing "error" or "complete";
 * every promise below also settles on "abort" so callers never wait forever.
 */
function abortError(): Error {
  return Object.assign(new Error("Browser storage transaction was aborted."), { name: "AbortError" });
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
      reject(Object.assign(new Error(t("Close other tabs of this app to use saved PDFs.")), { name: "BlockedError" }));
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
      if (!db.objectStoreNames.contains(STORE_VECTORS)) {
        db.createObjectStore(STORE_VECTORS);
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
async function putForStoredFile(storeName: string, id: string, value: unknown, outOfLineKey: boolean): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_FILES, storeName], "readwrite");
    const countReq = tx.objectStore(STORE_FILES).count(id);
    countReq.onsuccess = () => {
      if (countReq.result > 0) {
        const store = tx.objectStore(storeName);
        if (outOfLineKey) store.put(value, id);
        else store.put(value);
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? abortError());
  });
}

export async function listStoredPdfs(): Promise<StoredPdfMeta[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_META, "readonly");
      const req = tx.objectStore(STORE_META).getAll();
      req.onsuccess = () => {
        const items = (req.result as StoredPdfMeta[]) || [];
        items.sort((a, b) => b.openedAt - a.openedAt);
        resolve(items);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveStoredPdf(
  meta: StoredPdfMeta,
  bytes: Uint8Array
): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_META, STORE_FILES], "readwrite");
    tx.objectStore(STORE_META).put(meta);
    tx.objectStore(STORE_FILES).put(bytes, meta.id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? abortError());
  });
}

/** Resolves false when the browser refused the write (storage full or blocked), so the caller can say so. */
export async function updateStoredMeta(meta: StoredPdfMeta): Promise<boolean> {
  try {
    await putForStoredFile(STORE_META, meta.id, meta, false);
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

export async function saveStoredVectors(
  id: string,
  vectors: PageVectorEntry[]
): Promise<void> {
  try {
    await putForStoredFile(STORE_VECTORS, id, vectors, true);
  } catch {
    // Ignore cache write errors
  }
}

export async function loadStoredPdf(id: string): Promise<StoredPdfRecord | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(
        [STORE_META, STORE_FILES, STORE_INDEX, STORE_VECTORS],
        "readonly"
      );
      const metaReq = tx.objectStore(STORE_META).get(id);
      const fileReq = tx.objectStore(STORE_FILES).get(id);
      const indexReq = tx.objectStore(STORE_INDEX).get(id);
      const vecReq = tx.objectStore(STORE_VECTORS).get(id);
      tx.oncomplete = () => {
        const meta = metaReq.result as StoredPdfMeta | undefined;
        const rawBytes = fileReq.result as Uint8Array | ArrayBuffer | undefined;
        const indexedPages = indexReq.result as IndexedPage[] | undefined;
        const vectors = vecReq.result as PageVectorEntry[] | undefined;
        if (!meta || !rawBytes) {
          // Metadata without its file (left by an older version) is a dead Recent entry: remove it.
          if (meta && !rawBytes) {
            deleteStoredPdf(id).finally(() => resolve(null));
            return;
          }
          resolve(null);
          return;
        }
        const bytes = rawBytes instanceof Uint8Array ? rawBytes : new Uint8Array(rawBytes);
        resolve({ meta, bytes, indexedPages, vectors });
      };
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? abortError());
    });
  } catch {
    return null;
  }
}

export async function deleteStoredPdf(id: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        [STORE_META, STORE_FILES, STORE_INDEX, STORE_VECTORS],
        "readwrite"
      );
      tx.objectStore(STORE_META).delete(id);
      tx.objectStore(STORE_FILES).delete(id);
      tx.objectStore(STORE_INDEX).delete(id);
      tx.objectStore(STORE_VECTORS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? abortError());
    });
  } catch {
    // ignore
  }
}
