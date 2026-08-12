import type { IndexedPage, StoredPdfMeta, StoredPdfRecord } from "../types";

const DB_NAME = "pdf_reader_hnh_v2";
const DB_VERSION = 1;
const STORE_META = "meta";
const STORE_FILES = "files";
const STORE_INDEX = "page_index_v2";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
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
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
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
  });
}

export async function updateStoredMeta(meta: StoredPdfMeta): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_META, "readwrite");
      tx.objectStore(STORE_META).put(meta);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

export async function saveStoredPageIndex(
  id: string,
  indexedPages: IndexedPage[]
): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_INDEX, "readwrite");
      tx.objectStore(STORE_INDEX).put(indexedPages, id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore cache write errors
  }
}

export async function loadStoredPdf(id: string): Promise<StoredPdfRecord | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_META, STORE_FILES, STORE_INDEX], "readonly");
      const metaReq = tx.objectStore(STORE_META).get(id);
      const fileReq = tx.objectStore(STORE_FILES).get(id);
      const indexReq = tx.objectStore(STORE_INDEX).get(id);
      tx.oncomplete = () => {
        const meta = metaReq.result as StoredPdfMeta | undefined;
        const rawBytes = fileReq.result as Uint8Array | ArrayBuffer | undefined;
        const indexedPages = indexReq.result as IndexedPage[] | undefined;
        if (!meta || !rawBytes) {
          resolve(null);
          return;
        }
        const bytes = rawBytes instanceof Uint8Array ? rawBytes : new Uint8Array(rawBytes);
        resolve({ meta, bytes, indexedPages });
      };
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    return null;
  }
}

export async function deleteStoredPdf(id: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_META, STORE_FILES, STORE_INDEX], "readwrite");
      tx.objectStore(STORE_META).delete(id);
      tx.objectStore(STORE_FILES).delete(id);
      tx.objectStore(STORE_INDEX).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}
