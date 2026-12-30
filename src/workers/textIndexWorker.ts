import type { IndexedPage, OutlineItem, PageMatch } from "../types";
import type { RawTextItem } from "../lib/pdfColumnLayout";
import { extractIndexedPageFromItems } from "../lib/pageExtract";
import {
  buildPersistedSearchIndex,
  searchAcrossLibraryIndexes,
  type LibraryBookSearchResult,
  type LibrarySearchFilter,
  type PersistedSearchIndex,
} from "../lib/searchIndexCache";
import { locatePagesLocally, type LocatePagesOptions } from "../lib/localPageLocator";
import { expandCrossLingualQuery } from "../lib/crossLingual";
import {
  denoiseRepeatedHeadersFooters,
  findBestRegionForPhrase,
} from "../lib/oxrLayoutEngine";
import {
  parseRegionOnDemand,
  type DeepParsedRegion,
} from "../lib/agenticRegionParser";

export type TextIndexWorkerRequest =
  | { type: "extract"; reqId: number; pageNumber: number; items: RawTextItem[]; pageHeight?: number; pageWidth?: number }
  | {
      type: "buildSearchIndex";
      reqId: number;
      id: string;
      fileName: string;
      pages: IndexedPage[];
      now?: number;
    }
  | {
      type: "setBook";
      reqId: number;
      docId: string;
      pages: IndexedPage[];
      outline: OutlineItem[];
      totalPages: number;
      pageLabels?: string[];
      warm?: boolean;
    }
  | {
      type: "locatePages";
      reqId: number;
      docId: string;
      query: string;
      options?: LocatePagesOptions;
    }
  | {
      type: "parseRegion";
      reqId: number;
      docId: string;
      page: number;
      regionId: string;
    }
  | {
      type: "searchLibrary";
      reqId: number;
      indexes: PersistedSearchIndex[];
      query: string;
      filter?: LibrarySearchFilter;
      maxBooks?: number;
      maxHitsPerBook?: number;
    };

export type TextIndexWorkerResponse =
  | { type: "extracted"; reqId: number; page: IndexedPage }
  | { type: "searchIndex"; reqId: number; index: PersistedSearchIndex }
  | { type: "bookSet"; reqId: number; docId: string; warmedMs: number; denoisedHeaders: number }
  | { type: "located"; reqId: number; matches: PageMatch[]; elapsedMs: number }
  | { type: "parsedRegion"; reqId: number; parsed: DeepParsedRegion | null }
  | { type: "libraryResults"; reqId: number; results: LibraryBookSearchResult[]; elapsedMs: number }
  | { type: "error"; reqId: number; message: string };

interface ActiveBookState {
  docId: string;
  pages: IndexedPage[];
  outline: OutlineItem[];
  totalPages: number;
  pageLabels?: string[];
}

let activeBook: ActiveBookState | null = null;

self.addEventListener("message", (event: MessageEvent<TextIndexWorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === "extract") {
      const page = extractIndexedPageFromItems(msg.pageNumber, msg.items, msg.pageHeight, msg.pageWidth);
      const reply: TextIndexWorkerResponse = { type: "extracted", reqId: msg.reqId, page };
      self.postMessage(reply);
      return;
    }
    if (msg.type === "buildSearchIndex") {
      const index = buildPersistedSearchIndex(msg.id, msg.fileName, msg.pages, msg.now);
      const reply: TextIndexWorkerResponse = { type: "searchIndex", reqId: msg.reqId, index };
      self.postMessage(reply);
      return;
    }
    if (msg.type === "setBook") {
      const layouts = msg.pages.map((p) => p?.layout).filter((l): l is NonNullable<typeof l> => Boolean(l));
      const denoisedHeaders = layouts.length >= 3 ? denoiseRepeatedHeadersFooters(layouts) : 0;
      activeBook = {
        docId: msg.docId,
        pages: msg.pages,
        outline: msg.outline,
        totalPages: msg.totalPages,
        pageLabels: msg.pageLabels,
      };
      let warmedMs = 0;
      if (msg.warm && msg.pages.length > 0) {
        const t0 = performance.now();
        expandCrossLingualQuery("chú ý", false);
        locatePagesLocally("introduction", msg.pages, msg.outline, msg.totalPages, msg.pageLabels, {
          limit: 1,
        });
        warmedMs = Math.round((performance.now() - t0) * 100) / 100;
      }
      const reply: TextIndexWorkerResponse = {
        type: "bookSet",
        reqId: msg.reqId,
        docId: msg.docId,
        warmedMs,
        denoisedHeaders,
      };
      self.postMessage(reply);
      return;
    }
    if (msg.type === "locatePages") {
      if (!activeBook || activeBook.docId !== msg.docId) {
        const reply: TextIndexWorkerResponse = { type: "located", reqId: msg.reqId, matches: [], elapsedMs: 0 };
        self.postMessage(reply);
        return;
      }
      const t0 = performance.now();
      const rawMatches = locatePagesLocally(
        msg.query,
        activeBook.pages,
        activeBook.outline,
        activeBook.totalPages,
        activeBook.pageLabels,
        msg.options
      );
      // Ground every hit onto its best OXR layout region bbox when layout snapshots exist
      const matches: PageMatch[] = rawMatches.map((m) => {
        const pObj = activeBook!.pages[m.page - 1];
        const reg = findBestRegionForPhrase(pObj?.layout, m.highlight || msg.query);
        if (!reg) return m;
        return {
          ...m,
          regionId: reg.id,
          regionType: reg.type,
          bbox: reg.bbox,
        };
      });
      const elapsedMs = Math.round((performance.now() - t0) * 100) / 100;
      const reply: TextIndexWorkerResponse = { type: "located", reqId: msg.reqId, matches, elapsedMs };
      self.postMessage(reply);
      return;
    }
    if (msg.type === "parseRegion") {
      if (!activeBook || activeBook.docId !== msg.docId) {
        const reply: TextIndexWorkerResponse = { type: "parsedRegion", reqId: msg.reqId, parsed: null };
        self.postMessage(reply);
        return;
      }
      const pObj = activeBook.pages[msg.page - 1];
      const reg = pObj?.layout?.regions.find((r) => r.id === msg.regionId);
      const parsed =
        pObj && reg
          ? parseRegionOnDemand(
              msg.docId,
              msg.page,
              reg,
              pObj.tables,
              pObj.layout?.width,
              pObj.layout?.height
            )
          : null;
      const reply: TextIndexWorkerResponse = { type: "parsedRegion", reqId: msg.reqId, parsed };
      self.postMessage(reply);
      return;
    }
    if (msg.type === "searchLibrary") {
      const t0 = performance.now();
      const cl = expandCrossLingualQuery(msg.query, false);
      const results = searchAcrossLibraryIndexes(msg.indexes, msg.query, {
        maxBooks: msg.maxBooks,
        maxHitsPerBook: msg.maxHitsPerBook,
        filter: msg.filter,
        extraTerms: cl.isCrossLingual ? cl.terms : undefined,
      });
      const elapsedMs = Math.round((performance.now() - t0) * 100) / 100;
      const reply: TextIndexWorkerResponse = {
        type: "libraryResults",
        reqId: msg.reqId,
        results,
        elapsedMs,
      };
      self.postMessage(reply);
      return;
    }
  } catch (err) {
    const reply: TextIndexWorkerResponse = {
      type: "error",
      reqId: msg.reqId,
      message: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(reply);
  }
});
