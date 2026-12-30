import type { IndexedPage, OutlineItem, PageMatch } from "../types";
import type { RawTextItem } from "./pdfColumnLayout";
import { extractIndexedPageFromItems } from "./pageExtract";
import {
  buildPersistedSearchIndex,
  searchAcrossLibraryIndexes,
  type LibraryBookSearchResult,
  type LibrarySearchFilter,
  type PersistedSearchIndex,
} from "./searchIndexCache";
import type { LocatePagesOptions } from "./localPageLocator";
import type { DeepParsedRegion } from "./agenticRegionParser";
import type { TextIndexWorkerRequest, TextIndexWorkerResponse } from "../workers/textIndexWorker";

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (err: unknown) => void;
}

let workerInstance: Worker | null = null;
let workerDisabled = false;
let nextReqId = 1;
const pending = new Map<number, PendingRequest>();
let syncedBookKey = "";

// Each page object gets a stable id the first time the sync key sees it. Pages are replaced, not
// edited in place, when their text changes (OCR, late extraction), so a new id means new text.
const pageIds = new WeakMap<object, number>();
let nextPageId = 1;

function objectId(obj: object | null | undefined): string {
  if (!obj) return "-";
  let id = pageIds.get(obj);
  if (id === undefined) {
    id = nextPageId++;
    pageIds.set(obj, id);
  }
  return String(id);
}

/**
 * Identifies what the worker holds for the active book. It changes whenever any page is swapped
 * for a new object (OCR text, a page extracted on demand) even if the page count stays the same,
 * so the worker never searches text that the reader has since replaced.
 */
export function bookSyncKey(
  docId: string,
  pages: IndexedPage[],
  outline: OutlineItem[],
  totalPages: number,
  pageLabels?: string[]
): string {
  const ids = new Array<string>(pages.length);
  for (let i = 0; i < pages.length; i++) ids[i] = objectId(pages[i]);
  return `${docId}:${totalPages}:${objectId(outline)}:${objectId(pageLabels)}:${pages.length}:${ids.join(",")}`;
}

function rejectAllPending(reason: unknown): void {
  for (const [, req] of pending) req.reject(reason);
  pending.clear();
}

function getWorker(): Worker | null {
  if (workerDisabled || typeof Worker === "undefined") return null;
  if (workerInstance) return workerInstance;
  try {
    const w = new Worker(new URL("../workers/textIndexWorker.ts", import.meta.url), {
      type: "module",
    });
    w.addEventListener("message", (event: MessageEvent<TextIndexWorkerResponse>) => {
      const msg = event.data;
      const req = pending.get(msg.reqId);
      if (!req) return;
      pending.delete(msg.reqId);
      if (msg.type === "extracted") req.resolve(msg.page);
      else if (msg.type === "searchIndex") req.resolve(msg.index);
      else if (msg.type === "bookSet") req.resolve(msg.warmedMs);
      else if (msg.type === "located") req.resolve(msg.matches);
      else if (msg.type === "parsedRegion") req.resolve(msg.parsed);
      else if (msg.type === "libraryResults") req.resolve(msg.results);
      else req.reject(new Error(msg.message));
    });
    w.addEventListener("error", (err) => {
      workerDisabled = true;
      workerInstance = null;
      syncedBookKey = "";
      rejectAllPending(err);
    });
    workerInstance = w;
    return w;
  } catch {
    workerDisabled = true;
    return null;
  }
}

function post<T>(msg: Omit<TextIndexWorkerRequest, "reqId"> & { reqId?: number }): Promise<T> {
  const w = getWorker();
  if (!w) return Promise.reject(new Error("Text index worker unavailable"));
  const reqId = nextReqId++;
  return new Promise<T>((resolve, reject) => {
    pending.set(reqId, { resolve: resolve as (v: unknown) => void, reject });
    try {
      w.postMessage({ ...msg, reqId });
    } catch (err) {
      pending.delete(reqId);
      reject(err);
    }
  });
}

/** Slims pdf.js text items to plain transferable fields before posting to the worker. */
function trimItemsForWorker(items: RawTextItem[]): RawTextItem[] {
  const out = new Array<RawTextItem>(items.length);
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    out[i] = {
      str: it.str,
      hasEOL: it.hasEOL,
      transform: it.transform,
      width: it.width,
      fontName: it.fontName,
    };
  }
  return out;
}

/**
 * Reconstructs lines, columns, headings, tables, and signals off the main thread when Workers
 * are available, transparently falling back to direct extraction otherwise.
 */
export async function extractPageInWorker(
  pageNumber: number,
  items: RawTextItem[],
  pageHeight?: number,
  pageWidth?: number
): Promise<IndexedPage> {
  if (getWorker()) {
    try {
      return await post<IndexedPage>({
        type: "extract",
        pageNumber,
        items: trimItemsForWorker(items),
        pageHeight,
        pageWidth,
      } as TextIndexWorkerRequest);
    } catch {
      // Transparent fallback to main-thread extraction
    }
  }
  return extractIndexedPageFromItems(pageNumber, items, pageHeight, pageWidth);
}

/**
 * Builds the compact persisted BM25 + positional + structure search index off the main thread.
 */
export async function buildSearchIndexInWorker(
  id: string,
  fileName: string,
  pages: IndexedPage[]
): Promise<PersistedSearchIndex> {
  if (getWorker()) {
    try {
      return await post<PersistedSearchIndex>({
        type: "buildSearchIndex",
        id,
        fileName,
        pages,
        now: Date.now(),
      } as TextIndexWorkerRequest);
    } catch {
      // Transparent fallback to main-thread index build
    }
  }
  return buildPersistedSearchIndex(id, fileName, pages);
}

/**
 * Sends the active book's pages to the worker and pre-warms BM25/alias caches in the background
 * so the reader's first search query executes off the main thread in <30 ms.
 */
export async function syncBookToWorker(
  docId: string,
  pages: IndexedPage[],
  outline: OutlineItem[],
  totalPages: number,
  pageLabels?: string[],
  warm = true
): Promise<number> {
  const key = bookSyncKey(docId, pages, outline, totalPages, pageLabels);
  if (key === syncedBookKey && getWorker()) return 0;
  if (getWorker()) {
    try {
      const warmedMs = await post<number>({
        type: "setBook",
        docId,
        pages,
        outline,
        totalPages,
        pageLabels,
        warm,
      } as TextIndexWorkerRequest);
      syncedBookKey = key;
      return warmedMs;
    } catch {
      // Fallback gracefully
    }
  }
  return 0;
}

/**
 * Runs `locatePagesLocally` inside the background Web Worker when available, falling back
 * to a lazy main-thread import when Workers are disabled.
 */
export async function locatePagesInWorker(
  docId: string,
  query: string,
  pages: IndexedPage[],
  outline: OutlineItem[],
  totalPages: number,
  pageLabels?: string[],
  options?: LocatePagesOptions
): Promise<PageMatch[]> {
  if (getWorker()) {
    try {
      await syncBookToWorker(docId, pages, outline, totalPages, pageLabels, false);
      return await post<PageMatch[]>({
        type: "locatePages",
        docId,
        query,
        options,
      } as TextIndexWorkerRequest);
    } catch {
      // Fall through to main thread
    }
  }
  const { locatePagesLocally } = await import("./localPageLocator");
  return locatePagesLocally(query, pages, outline, totalPages, pageLabels, options);
}

/**
 * Executes cross-library BM25 + phrase/proximity + EN<->VI + table/equation search inside the
 * background Web Worker with transparent main-thread fallback.
 */
export async function searchLibraryInWorker(
  indexes: PersistedSearchIndex[],
  query: string,
  options?: {
    filter?: LibrarySearchFilter;
    maxBooks?: number;
    maxHitsPerBook?: number;
  }
): Promise<LibraryBookSearchResult[]> {
  if (getWorker()) {
    try {
      return await post<LibraryBookSearchResult[]>({
        type: "searchLibrary",
        indexes,
        query,
        filter: options?.filter,
        maxBooks: options?.maxBooks,
        maxHitsPerBook: options?.maxHitsPerBook,
      } as TextIndexWorkerRequest);
    } catch {
      // Fall through to main thread
    }
  }
  const { expandCrossLingualQuery } = await import("./crossLingual");
  const cl = expandCrossLingualQuery(query, false);
  return searchAcrossLibraryIndexes(indexes, query, {
    filter: options?.filter,
    maxBooks: options?.maxBooks,
    maxHitsPerBook: options?.maxHitsPerBook,
    extraTerms: cl.isCrossLingual ? cl.terms : undefined,
  });
}

/**
 * AgenticOCR on-demand deep region parser executed inside the worker with fallback.
 */
export async function parseRegionInWorker(
  docId: string,
  page: number,
  regionId: string,
  fallbackPage?: IndexedPage
): Promise<DeepParsedRegion | null> {
  if (getWorker()) {
    try {
      return await post<DeepParsedRegion | null>({
        type: "parseRegion",
        docId,
        page,
        regionId,
      } as TextIndexWorkerRequest);
    } catch {
      // Fall through to lazy main-thread parse
    }
  }
  const reg = fallbackPage?.layout?.regions.find((r) => r.id === regionId);
  if (!fallbackPage || !reg) return null;
  const { parseRegionOnDemand } = await import("./agenticRegionParser");
  return parseRegionOnDemand(
    docId,
    page,
    reg,
    fallbackPage.tables,
    fallbackPage.layout?.width,
    fallbackPage.layout?.height
  );
}

/** Disposes the worker instance (primarily useful for cleanup/tests). */
export function disposeTextIndexWorker(): void {
  if (workerInstance) {
    workerInstance.terminate();
    workerInstance = null;
  }
  syncedBookKey = "";
  rejectAllPending(new Error("Text index worker disposed"));
}
