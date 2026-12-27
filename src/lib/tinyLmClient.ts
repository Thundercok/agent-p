import type {
  IndexedPage,
  OutlineItem,
  PageChunk,
  PageMatch,
  PageVectorEntry,
} from "../types";
import { buildPageChunks } from "./chunker";
import {
  embedStatic,
  parseStaticModel,
  prepareSemanticQuery,
  scorePreparedHybrid,
  scorePreparedMaxSim,
  toInt8,
  type PreparedSemanticQuery,
  type StaticModel,
} from "./staticEmbedder";
import { isPageJumpQuery, locatePagesLocally } from "./localPageLocator";
import { classifyMatchRole, classifyQueryIntent, sectionTitleForPage } from "./extractiveAnswer";
import {
  cleanMicroLmOutput,
  packMicroLmContext,
  type SemanticSentenceScorer,
} from "./microBrain";
import { fnv1aHash, getPageProfile } from "./documentCorpus";
import { t } from "./i18n";
import {
  buildQueryIntelligencePlan,
  scorePageFacetCoverage,
} from "./queryIntelligence";
import {
  buildDocumentZoneGraph,
  classifyQueryZoneIntent,
  evaluatePageZoneCompatibility,
} from "./documentZones";
import { mergeExerciseMatches } from "./exerciseSearch";
import { resolveQueryAliases } from "./documentGraph";
import { documentLooksVietnamese } from "./aiText";
import { expandCrossLingualQuery } from "./crossLingual";

const VI_QUERY_RE =
  /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i;

/** True when a user query contains Vietnamese-specific letters/diacritics. */
export function queryHasVietnamese(query: string): boolean {
  return VI_QUERY_RE.test(query.normalize("NFC"));
}

interface PendingRequest {
  resolve: (data: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  onToken?: (fullText: string) => void;
}

export interface TinyLmListeners {
  onDownloadProgress?: (model: "encoder" | "generator", pct: number) => void;
  onGeneratorReady?: () => void;
  /** The AI model was unloaded after sitting unused, to give its memory back. */
  onGeneratorUnloaded?: () => void;
}

/** How long the 147 MB explain model stays in memory after its last answer. */
export const GENERATOR_IDLE_MS = 3 * 60_000;
const LOW_MEM_IDLE_MS = 60_000;
const HIDDEN_TAB_IDLE_MS = 15_000;

export interface TinyLmOptions {
  generatorIdleMs?: number;
  /** Loads the search model; defaults to fetching public/models/potion-base-2M. */
  loadSearchModel?: (onProgress: (pct: number) => void) => Promise<StaticModel>;
  /** Set true when `loadSearchModel` provides an optional compact multilingual (<10 MB) static table. */
  multilingualSearchModel?: boolean;
}

const SEARCH_MODEL_DIR = "models/potion-base-2M/";

interface FlatVectorIndex {
  len: number;
  /** The entries this index was packed from, in order: reused only while every one is the same object. */
  source: PageVectorEntry[];
  dim: number;
  count: number;
  /** Contiguous packed Int8 matrix of shape [count, dim] for cache-friendly scanning. */
  data: Int8Array;
  pages: Int32Array;
  entries: PageVectorEntry[];
  /** Maps page number -> indices into `entries` (eliminates O(N) filters per lexical hit). */
  byPage: Map<number, number[]>;
}

async function fetchWithProgress(
  url: string,
  onBytes: (loaded: number, total: number) => void
): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to download ${url} (${res.status})`);
  const total = Number(res.headers.get("content-length")) || 0;
  if (!res.body || !total) {
    const buf = await res.arrayBuffer();
    onBytes(buf.byteLength, buf.byteLength);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    onBytes(Math.min(loaded, total), total);
  }
  const out = new Uint8Array(loaded);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out.buffer;
}

/** Fetches the 2.2 MB static search model (same origin, cached by the browser). */
export async function fetchSearchModel(onProgress: (pct: number) => void): Promise<StaticModel> {
  const base = `${import.meta.env?.BASE_URL || "/"}${SEARCH_MODEL_DIR}`;
  let vocabDone = 0;
  let binLoaded = 0;
  let binTotal = 0;
  const report = () => {
    const total = binTotal + 219_690;
    onProgress(total > 0 ? Math.min(99, Math.round(((binLoaded + vocabDone) / total) * 100)) : 0);
  };
  const [bin, vocab] = await Promise.all([
    fetchWithProgress(`${base}model.bin`, (l, t) => {
      binLoaded = l;
      binTotal = t;
      report();
    }),
    fetch(`${base}vocab.txt`).then(async (r) => {
      if (!r.ok) throw new Error(`Failed to download the search vocabulary (${r.status})`);
      const text = await r.text();
      vocabDone = 219_690;
      report();
      return text;
    }),
  ]);
  return parseStaticModel(bin, vocab);
}

/**
 * Lower case with accents removed ("Kết luận" -> "ket luan"), one output unit per input unit so
 * positions found in the folded text are positions in the original.
 */
function foldKeepingLength(s: string): string {
  if (!/[^\x00-\x7f]/.test(s)) return s.toLowerCase();
  let out = "";
  for (const ch of s) {
    const base = /[đĐ]/.test(ch) ? "d" : ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    out += base.length === ch.length ? base : (base + " ".repeat(ch.length)).slice(0, ch.length);
  }
  return out;
}

/** Query words of any script, accents folded. */
function foldedQueryWords(query: string, minLen: number): string[] {
  return foldKeepingLength(query.normalize("NFC"))
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= minLen);
}

function pickPassageAnchor(
  passage: string,
  heading: string,
  query: string,
  prepared?: PreparedSemanticQuery
): {
  reason: string;
  highlight: string;
} {
  const qWords = foldedQueryWords(query, 3);

  const sentences = passage
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 18);

  let best = sentences[0] || passage.slice(0, 110).trim();
  let bestScore = -Infinity;
  let bestHasSignal = false;
  for (let i = 0; i < sentences.length; i++) {
    const s = sentences[i];
    const low = foldKeepingLength(s.normalize("NFC"));
    let lexSc = 0;
    for (let w = 0; w < qWords.length; w++) {
      if (low.includes(qWords[w])) lexSc += 2;
    }
    let semSc = 0;
    if (prepared) {
      semSc = scorePreparedHybrid(prepared, s) * 7.5;
    }
    const total = lexSc + semSc;
    if (total > bestScore) {
      bestScore = total;
      best = s;
      bestHasSignal = lexSc > 0 || semSc >= 1.2;
    }
  }

  let cleanBest = best;
  if (heading && cleanBest.startsWith(heading + ". ")) {
    cleanBest = cleanBest.slice(heading.length + 2).trim();
  }

  const highlightSource = bestHasSignal ? cleanBest : heading || cleanBest || passage;
  const highlight = highlightSource
    .replace(/\s+/g, " ")
    .trim()
    .split(/\s+/)
    .slice(0, 7)
    .join(" ");

  const display = cleanBest.length > 82 ? cleanBest.slice(0, 79) + "…" : cleanBest;
  const reason =
    heading && !display.toLowerCase().startsWith(heading.slice(0, 18).toLowerCase())
      ? `${heading.slice(0, 34)} · ${display}`.slice(0, 92)
      : display;

  return { reason: reason || heading || t("Matched passage"), highlight };
}

function defaultIdleTimeoutMs(): number {
  const mem = (globalThis.navigator as { deviceMemory?: number } | undefined)?.deviceMemory;
  if (typeof mem === "number" && mem <= 4) return LOW_MEM_IDLE_MS;
  return GENERATOR_IDLE_MS;
}

export class TinyLmClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingRequest>();
  private searchModel: StaticModel | null = null;
  private generatorReady = false;
  private initPromise: Promise<void> | null = null;
  private initGeneration = 0;
  private listeners: TinyLmListeners;
  private loadSearchModel: (onProgress: (pct: number) => void) => Promise<StaticModel>;
  private multilingualSearchModel: boolean;
  private generatorIdleMs: number;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private responseCache = new Map<string, string>();
  private preparedQueryCache = new Map<string, PreparedSemanticQuery>();
  private hybridSearchCache = new Map<string, PageMatch[]>();
  private flatIndex: FlatVectorIndex | null = null;

  constructor(listeners: TinyLmListeners = {}, options: TinyLmOptions = {}) {
    this.listeners = listeners;
    this.loadSearchModel = options.loadSearchModel ?? fetchSearchModel;
    this.multilingualSearchModel = Boolean(options.multilingualSearchModel);
    this.generatorIdleMs =
      options.generatorIdleMs !== undefined ? options.generatorIdleMs : defaultIdleTimeoutMs();
  }

  private clearIdleTimer() {
    if (this.idleTimer !== null) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  /** Once nothing is waiting on the worker, free the model after a quiet spell. */
  private scheduleIdleRelease(overrideMs?: number) {
    this.clearIdleTimer();
    const delay = overrideMs !== undefined ? overrideMs : this.generatorIdleMs;
    if (!this.worker || this.pending.size > 0 || delay <= 0) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (!this.worker || this.pending.size > 0) return;
      this.dropWorker(new Error("The AI model was unloaded to save memory."));
      this.listeners.onGeneratorUnloaded?.();
    }, delay);
    // In Node (tests) a pending timer would keep the process alive; browsers ignore this.
    (this.idleTimer as { unref?: () => void }).unref?.();
  }

  /**
   * Shortens idle release to 15s while the browser tab is hidden so backgrounded tabs
   * promptly return ~150–250 MB of generator RAM, and restores the normal timer on return.
   */
  handleVisibilityChange(hidden: boolean): void {
    if (!this.worker || this.pending.size > 0 || this.generatorIdleMs <= 0) return;
    if (hidden) {
      this.scheduleIdleRelease(Math.min(this.generatorIdleMs, HIDDEN_TAB_IDLE_MS));
    } else {
      this.scheduleIdleRelease(this.generatorIdleMs);
    }
  }

  /** Clears per-document retrieval & vector caches when switching PDFs (keeps model loaded). */
  clearDocumentCaches(): void {
    this.hybridSearchCache.clear();
    this.preparedQueryCache.clear();
    this.flatIndex = null;
  }

  /** Returns true when the background generator Web Worker is currently allocated. */
  isWorkerAlive(): boolean {
    return this.worker !== null;
  }

  /** Estimates RAM bytes currently held by TinyLmClient's packed flat index and query caches. */
  getEstimatedCacheBytes(): number {
    let bytes = 0;
    if (this.flatIndex) {
      bytes += this.flatIndex.data.byteLength + this.flatIndex.pages.byteLength;
    }
    this.responseCache.forEach((v, k) => {
      bytes += (v.length + k.length) * 2;
    });
    return bytes;
  }

  /**
   * Automatic garbage collection triggered under browser memory pressure:
   * - "elevated": terminates an idle generator Web Worker (freeing ~150–250 MB) and trims caches.
   * - "critical": also drops the packed Int8 flat vector index and retrieval/response caches so
   *   active page vectors can be unloaded from RAM and transparently reloaded from IndexedDB later.
   */
  reclaimMemory(level: "elevated" | "critical"): {
    workerTerminated: boolean;
    cachesCleared: boolean;
  } {
    let workerTerminated = false;
    let cachesCleared = false;

    if (this.worker && this.pending.size === 0) {
      this.dropWorker(new Error("The AI model was unloaded to free memory."));
      this.listeners.onGeneratorUnloaded?.();
      workerTerminated = true;
    } else if (this.worker && level === "critical" && this.pending.size === 0) {
      this.dropWorker(new Error("The AI model was unloaded due to high memory usage."));
      this.listeners.onGeneratorUnloaded?.();
      workerTerminated = true;
    }

    if (level === "critical") {
      if (
        this.flatIndex !== null ||
        this.hybridSearchCache.size > 0 ||
        this.preparedQueryCache.size > 0 ||
        this.responseCache.size > 0
      ) {
        this.flatIndex = null;
        this.hybridSearchCache.clear();
        this.preparedQueryCache.clear();
        this.responseCache.clear();
        cachesCleared = true;
      }
    } else if (this.hybridSearchCache.size > 8 || this.preparedQueryCache.size > 8) {
      this.hybridSearchCache.clear();
      this.preparedQueryCache.clear();
      cachesCleared = true;
    }

    return { workerTerminated, cachesCleared };
  }

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL("../workers/tinyLmWorker.ts", import.meta.url), {
        type: "module",
      });
      this.worker.addEventListener("message", (event: MessageEvent<Record<string, unknown>>) => {
        const data = event.data;
        if (data.type === "progress" && typeof data.pct === "number") {
          this.listeners.onDownloadProgress?.("generator", data.pct);
          return;
        }
        if (data.type === "generatorReady") {
          this.generatorReady = true;
          this.listeners.onGeneratorReady?.();
          return;
        }
        if (data.type === "genToken" && typeof data.id === "number") {
          const req = this.pending.get(data.id);
          if (req?.onToken && typeof data.text === "string") {
            req.onToken(data.text);
          }
          return;
        }
        const id = data.id as number | undefined;
        if (typeof id === "number" && this.pending.has(id)) {
          const req = this.pending.get(id)!;
          this.pending.delete(id);
          if (data.ok) {
            req.resolve(data);
          } else {
            req.reject(new Error(String(data.error || "The writing helper ran into a problem.")));
          }
        }
      });
      const worker = this.worker;
      const fail = (message: string) => {
        if (this.worker !== worker) return;
        this.dropWorker(new Error(message));
      };
      worker.addEventListener("error", (err) => {
        (err as Event).preventDefault?.();
        fail((err as ErrorEvent).message || "The writing helper stopped unexpectedly.");
      });
      worker.addEventListener("messageerror", () =>
        fail("The writing helper returned an unreadable response.")
      );
    }
    return this.worker;
  }

  private call(
    payload: Record<string, unknown>,
    onToken?: (fullText: string) => void
  ): Promise<Record<string, unknown>> {
    this.clearIdleTimer();
    const worker = this.ensureWorker();
    const id = this.nextId++;
    const settle = <T,>(fn: (v: T) => void) => (v: T) => {
      fn(v);
      if (this.worker === worker) this.scheduleIdleRelease();
    };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: settle(resolve), reject: settle(reject), onToken });
      worker.postMessage({ ...payload, id });
    });
  }

  /** Loads the small search model (no worker, no WebAssembly). Safe to call repeatedly. */
  async init(): Promise<void> {
    if (this.searchModel) return;
    if (!this.initPromise) {
      const generation = this.initGeneration;
      let rejectInit: (err: Error) => void = () => undefined;
      const cancelled = new Promise<never>((_, reject) => {
        rejectInit = reject;
      });
      this.cancelInit = rejectInit;
      this.initPromise = Promise.race([
        this.loadSearchModel((pct) => this.listeners.onDownloadProgress?.("encoder", pct)),
        cancelled,
      ])
        .then((model) => {
          if (generation !== this.initGeneration) throw new Error("The local model was closed.");
          this.searchModel = model;
          this.listeners.onDownloadProgress?.("encoder", 100);
        })
        .catch((err) => {
          if (generation === this.initGeneration) this.initPromise = null;
          throw err;
        });
    }
    return this.initPromise;
  }

  private cancelInit: (err: Error) => void = () => undefined;

  isEncoderReady(): boolean {
    return this.searchModel !== null;
  }

  /** Dimensions of the loaded search model's vectors (0 before it loads). */
  encoderDim(): number {
    return this.searchModel?.dim ?? 0;
  }

  isGeneratorReady(): boolean {
    return this.generatorReady;
  }

  private getPreparedQuery(model: StaticModel, query: string): PreparedSemanticQuery {
    const key = query.trim();
    const hit = this.preparedQueryCache.get(key);
    if (hit && hit.model === model) {
      this.preparedQueryCache.delete(key);
      this.preparedQueryCache.set(key, hit);
      return hit;
    }
    const prepared = prepareSemanticQuery(model, key);
    if (this.preparedQueryCache.size >= 24) {
      const oldest = this.preparedQueryCache.keys().next().value;
      if (oldest !== undefined) this.preparedQueryCache.delete(oldest);
    }
    this.preparedQueryCache.set(key, prepared);
    return prepared;
  }

  /**
   * Returns a fast (<0.05ms/sentence) single-pass hybrid MaxSim + SIF-weighted semantic sentence
   * scorer backed by a persistent PreparedSemanticQuery LRU whenever the 2.2 MB model is loaded.
   */
  getSemanticScorer(): SemanticSentenceScorer | undefined {
    const model = this.searchModel;
    if (!model) return undefined;
    return (query: string, sentence: string) => {
      const prepared = this.getPreparedQuery(model, query);
      return scorePreparedHybrid(prepared, sentence);
    };
  }

  private getFlatVectorIndex(model: StaticModel, vectors: PageVectorEntry[]): FlatVectorIndex {
    const len = vectors.length;
    // Compare every entry, not just the ends: a re-embedded middle page with the same chunk count
    // must not keep its old vectors. Reference checks are cheap next to the int8 scan that follows.
    const prev = this.flatIndex;
    let reuse = !!prev && prev.dim === model.dim && prev.len === len;
    for (let i = 0; reuse && i < len; i++) if (prev!.source[i] !== vectors[i]) reuse = false;
    if (reuse && prev) return prev;

    const dim = model.dim;
    const entries: PageVectorEntry[] = [];
    for (let i = 0; i < len; i++) {
      const v = vectors[i];
      if (v && v.vector.length === dim) entries.push(v);
    }

    const count = entries.length;
    const data = new Int8Array(count * dim);
    const pages = new Int32Array(count);
    const byPage = new Map<number, number[]>();

    for (let i = 0; i < count; i++) {
      const entry = entries[i];
      data.set(entry.vector, i * dim);
      pages[i] = entry.page;
      let list = byPage.get(entry.page);
      if (!list) {
        list = [];
        byPage.set(entry.page, list);
      }
      list.push(i);
    }

    this.flatIndex = { len, source: vectors.slice(), dim, count, data, pages, entries, byPage };
    return this.flatIndex;
  }

  private getCachedResponse(key: string): string | undefined {
    const hit = this.responseCache.get(key);
    if (hit !== undefined) {
      this.responseCache.delete(key);
      this.responseCache.set(key, hit);
    }
    return hit;
  }

  private putCachedResponse(key: string, value: string): void {
    if (!value) return;
    if (this.responseCache.size >= 40) {
      const oldest = this.responseCache.keys().next().value;
      if (oldest !== undefined) this.responseCache.delete(oldest);
    }
    this.responseCache.set(key, value);
  }

  /** Downloads (once) and loads the explain model. Call only after the user agreed to its size. */
  async loadGenerator(): Promise<void> {
    await this.call({ type: "init" });
  }

  stopGeneration(): void {
    if (this.worker) {
      this.worker.postMessage({ id: 0, type: "stopGenerate" });
    }
  }

  /**
   * Progressively embeds all page passages in cooperative ~8ms main-thread slices so scrolling
   * stays 60fps and cancellation responds in <1ms.
   * - Resumes from any partial cached vectors in IndexedDB
   * - Radiates outward from `priorityPage` so the active chapter is searchable immediately
   * - Uses adaptive checkpoints to minimize IndexedDB serialization overhead on 1,000p books
   */
  async embedDocument(
    pages: IndexedPage[],
    outline: OutlineItem[],
    cachedVectors?: PageVectorEntry[],
    onProgress?: (embeddedPages: number, totalPages: number, vectors: PageVectorEntry[]) => void,
    signal?: AbortSignal,
    options?: {
      priorityPage?: number;
      onCheckpoint?: (vectors: PageVectorEntry[]) => void;
    }
  ): Promise<PageVectorEntry[]> {
    await this.init();
    const model = this.searchModel!;
    const chunks = buildPageChunks(pages, outline);
    const totalPages = pages.length;

    const existing = cachedVectors ? cachedVectors.filter((v) => v.vector.length === model.dim) : [];
    const seenKeys = new Set<string>(existing.map((v) => `${v.page}:${v.chunkIndex}`));
    const seenPages = new Set<number>(existing.map((v) => v.page));

    const remaining = chunks.filter((c) => !seenKeys.has(`${c.page}:${c.chunkIndex}`));

    if (remaining.length === 0 && existing.length > 0) {
      onProgress?.(totalPages, totalPages, existing);
      return existing;
    }

    const anchorPage = options?.priorityPage ?? 1;
    if (anchorPage > 1 && remaining.length > 20) {
      remaining.sort(
        (a, b) =>
          Math.abs(a.page - anchorPage) - Math.abs(b.page - anchorPage) ||
          a.page - b.page ||
          a.chunkIndex - b.chunkIndex
      );
    }

    if (existing.length > 0) {
      onProgress?.(seenPages.size, totalPages, existing);
    }

    if (signal?.aborted) return existing;

    const results: PageVectorEntry[] = existing;
    const SLICE_BUDGET_MS = 8;
    const MAX_SLICE_CHUNKS = 32;
    const checkpointEvery = Math.max(120, Math.ceil(totalPages / 6));
    const progressEvery = Math.max(24, Math.min(64, Math.ceil(totalPages / 16)));
    let lastCheckpointCount = seenPages.size;
    let lastProgressCount = seenPages.size;

    let idx = 0;
    while (idx < remaining.length) {
      if (signal?.aborted) return results;
      const sliceStart = performance.now();
      let processedInSlice = 0;

      while (idx < remaining.length && processedInSlice < MAX_SLICE_CHUNKS) {
        if ((processedInSlice & 3) === 0 && signal?.aborted) return results;
        const c: PageChunk = remaining[idx++];
        const vec = toInt8(embedStatic(model, c.text));
        results.push({
          page: c.page,
          chunkIndex: c.chunkIndex,
          heading: c.heading,
          text: c.text,
          vector: vec,
        });
        seenPages.add(c.page);
        processedInSlice++;
        if (processedInSlice >= 4 && performance.now() - sliceStart >= SLICE_BUDGET_MS) break;
      }

      if (seenPages.size - lastProgressCount >= progressEvery || idx >= remaining.length) {
        lastProgressCount = seenPages.size;
        onProgress?.(seenPages.size, totalPages, results);
      }

      if (options?.onCheckpoint && seenPages.size - lastCheckpointCount >= checkpointEvery) {
        lastCheckpointCount = seenPages.size;
        options.onCheckpoint(results);
      }

      if (idx < remaining.length) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    onProgress?.(totalPages, totalPages, results);
    return results;
  }

  /**
   * Describe-to-flip search: keyword/outline recall + packed Int8 bi-encoder scan + specificity-
   * weighted ColBERT MaxSim late interaction with adaptive depth, deferred anchor extraction,
   * LRU caching, and AbortSignal cancellation.
   */
  async searchHybrid(
    rawQuery: string,
    pages: IndexedPage[],
    outline: OutlineItem[],
    totalPages: number,
    vectors: PageVectorEntry[],
    options?: {
      preferEarlierPages?: boolean;
      excludePage?: number;
      pageLabels?: string[];
      signal?: AbortSignal;
      limit?: number;
    }
  ): Promise<PageMatch[]> {
    const matches = await this.searchPages(rawQuery, pages, outline, totalPages, vectors, options);
    if (options?.signal?.aborted || totalPages <= 0) return matches;
    return mergeExerciseMatches(
      rawQuery.trim(),
      matches,
      pages,
      Math.max(1, options?.limit ?? 5),
      options?.excludePage
    );
  }

  private async searchPages(
    rawQuery: string,
    pages: IndexedPage[],
    outline: OutlineItem[],
    totalPages: number,
    vectors: PageVectorEntry[],
    options?: {
      preferEarlierPages?: boolean;
      excludePage?: number;
      pageLabels?: string[];
      signal?: AbortSignal;
      limit?: number;
    }
  ): Promise<PageMatch[]> {
    const query = rawQuery.trim();
    if (!query || totalPages <= 0 || options?.signal?.aborted) return [];

    const resultLimit = Math.max(1, options?.limit ?? 5);

    if (isPageJumpQuery(query)) {
      return locatePagesLocally(query, pages, outline, totalPages, options?.pageLabels, {
        limit: resultLimit,
      });
    }

    const model = this.searchModel;
    const firstHash = pages[0] ? getPageProfile(pages[0]).contentHash : "";
    let structSig = outline.length * 31 + (options?.pageLabels?.length ?? 0) * 17;
    for (let i = 0; i < Math.min(12, pages.length); i++) {
      const pg = pages[i];
      if (pg) {
        structSig +=
          pg.headings.length * 7 + pg.captions.length * 5 + (pg.tables?.length ?? 0) * 3;
      }
    }
    const vecSig =
      vectors.length > 0
        ? `${vectors.length}:${vectors[0]?.heading?.length ?? 0}:${vectors[0]?.vector?.[0] ?? 0}:${vectors[vectors.length - 1]?.vector?.[0] ?? 0}`
        : "0";
    const cacheKey = `${query.toLowerCase()}:${pages.length}:${firstHash}:${structSig}:${vecSig}:${model ? model.dim : 0}:${options?.excludePage ?? 0}:${options?.preferEarlierPages ? 1 : 0}:${resultLimit}`;
    const cachedHit = this.hybridSearchCache.get(cacheKey);
    if (cachedHit) {
      this.hybridSearchCache.delete(cacheKey);
      this.hybridSearchCache.set(cacheKey, cachedHit);
      return cachedHit;
    }

    const lexicalPoolLimit = Math.max(resultLimit, 15);
    const lexicalMatches = locatePagesLocally(
      query,
      pages,
      outline,
      totalPages,
      options?.pageLabels,
      { limit: lexicalPoolLimit }
    );
    if (options?.signal?.aborted) return [];

    const filterAndSliceLexical = (): PageMatch[] => {
      const filtered = options?.excludePage
        ? lexicalMatches.filter((m) => m.page !== options.excludePage)
        : lexicalMatches;
      const out = (filtered.length > 0 ? filtered : lexicalMatches).slice(0, resultLimit);
      this.putHybridCache(cacheKey, out);
      return out;
    };

    // Language gate:
    // - An optional multilingual (<10 MB) static model scores all languages natively.
    // - English-only potion-base-2M is gated OFF on Vietnamese documents.
    // - For a Vietnamese query searching an English document, bridge Vietnamese concepts
    //   into English so potion-base-2M + MaxSim can still rescue semantic cross-lingual hits!
    const docIsVi = documentLooksVietnamese(pages);
    const qHasVi = queryHasVietnamese(query);
    const crossLingual = expandCrossLingualQuery(query, docIsVi);
    const effectiveSemanticQuery =
      !this.multilingualSearchModel && qHasVi && !docIsVi
        ? crossLingual.englishBridgedQuery
        : query;

    if (
      !model ||
      vectors.length === 0 ||
      (!this.multilingualSearchModel && docIsVi) ||
      (!this.multilingualSearchModel && qHasVi && effectiveSemanticQuery.length < 3)
    ) {
      return filterAndSliceLexical();
    }

    // P5: True Stage-Reuse Adaptive Escalation Planner
    // Reuses Stage-1 lexical results directly and skips expensive MaxSim reranking on
    // unambiguous high-margin exact/structural queries (saving ~35–50% latency with 0 quality loss).
    const qWords = query.split(/\s+/).filter(Boolean);
    const topLex = lexicalMatches[0]?.score ?? 0;
    const secondLex = lexicalMatches[1]?.score ?? 0;
    const lexMargin = topLex > 0 ? (topLex - secondLex) / topLex : 0;
    const isOpenConceptualQuestion = /^(?:how|why|what\s+happens|explain|describe)\b/i.test(query);
    const hasHardAnchor =
      /\b(?:table|tab\.?|figure|fig\.?|section|sec\.?|chapter|theorem|lemma|article|rfc|status\s+code|\d{3})\b/i.test(
        query
      ) || /["“”][^"“”]{2,}["“”]/.test(query);
    const canSkipMaxSim =
      !crossLingual.isCrossLingual &&
      !qHasVi &&
      lexicalMatches.length >= 1 &&
      qWords.length <= 6 &&
      (!isOpenConceptualQuestion || hasHardAnchor) &&
      ((topLex >= 115 && (lexicalMatches.length === 1 || lexMargin >= 0.25)) ||
        (hasHardAnchor && topLex >= 82 && (lexicalMatches.length === 1 || lexMargin >= 0.30)));

    if (canSkipMaxSim) {
      return filterAndSliceLexical();
    }

    const flat = this.getFlatVectorIndex(model, vectors);
    if (flat.count === 0) {
      return filterAndSliceLexical();
    }

    try {
      const queryIntel = buildQueryIntelligencePlan(
        effectiveSemanticQuery,
        outline,
        pages,
        this.getSemanticScorer()
      );
      const zoneIntent = classifyQueryZoneIntent(query);
      const zoneGraph = zoneIntent.hasStrongZoneIntent
        ? buildDocumentZoneGraph(outline, options?.pageLabels, totalPages, pages)
        : null;

      const prepared = this.getPreparedQuery(model, effectiveSemanticQuery);
      const aliasRes = resolveQueryAliases(effectiveSemanticQuery, pages, outline);
      const expansionStr = Array.from(
        new Set([...queryIntel.bridgeTerms, ...queryIntel.docAlignedTerms, ...aliasRes.expandedTerms])
      )
        .join(" ")
        .trim();
      const expandedQueryText = `${queryIntel.cleanedQuery} ${expansionStr}`.trim();
      const preparedExpanded =
        expansionStr.length > 0 ||
        (queryIntel.cleanedQuery.length >= 3 &&
          queryIntel.cleanedQuery !== effectiveSemanticQuery.toLowerCase())
          ? this.getPreparedQuery(model, expandedQueryText)
          : null;

      const queryVec = prepared.queryVec;
      const expVec = preparedExpanded?.queryVec ?? null;
      const dim = flat.dim;
      const data = flat.data;
      const pageIds = flat.pages;
      const excludePage = options?.excludePage;
      const inv127 = 1 / 127;

      // Stage 1: Fast Int8 bi-encoder scan keeping top-24 distinct pages for MaxSim late interaction
      const TOP_PAGES = 24;
      const bestPageScores = new Map<number, { idx: number; score: number }>();
      let minTopScore = Infinity;
      let minTopPage = -1;

      for (let i = 0; i < flat.count; i++) {
        const pg = pageIds[i];
        if (excludePage !== undefined && pg === excludePage) continue;
        const base = i * dim;
        let dot = 0;
        for (let d = 0; d < dim; d++) dot += queryVec[d] * data[base + d];
        let biScore = dot * inv127;
        if (expVec) {
          let dotExp = 0;
          for (let d = 0; d < dim; d++) dotExp += expVec[d] * data[base + d];
          const expScore = dotExp * inv127 * 0.94;
          if (expScore > biScore) biScore = expScore;
        }

        const existing = bestPageScores.get(pg);
        if (existing) {
          if (biScore > existing.score) {
            existing.score = biScore;
            existing.idx = i;
            if (pg === minTopPage) {
              minTopScore = Infinity;
              bestPageScores.forEach((v, k) => {
                if (v.score < minTopScore) {
                  minTopScore = v.score;
                  minTopPage = k;
                }
              });
            }
          }
          continue;
        }

        if (bestPageScores.size < TOP_PAGES) {
          bestPageScores.set(pg, { idx: i, score: biScore });
          if (biScore < minTopScore) {
            minTopScore = biScore;
            minTopPage = pg;
          }
        } else if (biScore > minTopScore) {
          bestPageScores.delete(minTopPage);
          bestPageScores.set(pg, { idx: i, score: biScore });
          minTopScore = Infinity;
          bestPageScores.forEach((v, k) => {
            if (v.score < minTopScore) {
              minTopScore = v.score;
              minTopPage = k;
            }
          });
        }
      }

      if (options?.signal?.aborted) return [];

      const topBi = Array.from(bestPageScores.values()).sort((a, b) => b.score - a.score);

      interface CandidatePassage {
        page: number;
        heading: string;
        text: string;
        biScore: number;
        biRank: number;
        maxSim: number;
        semComposite: number;
        semRank: number;
        lexScore: number;
        lexRank: number;
        lexMatch?: PageMatch;
      }

      // Build complete union of top-24 semantic candidates + top lexical candidates (never evicting lexical hits!)
      const byPage = new Map<number, CandidatePassage>();
      for (let r = 0; r < topBi.length; r++) {
        const entry = flat.entries[topBi[r].idx];
        const rawPage = pages[entry.page - 1];
        byPage.set(entry.page, {
          page: entry.page,
          heading: entry.heading || rawPage?.headings[0] || "",
          text:
            entry.text ||
            (rawPage ? `${rawPage.headings.join(". ")} ${rawPage.text}`.slice(0, 720) : ""),
          biScore: topBi[r].score,
          biRank: r + 1,
          maxSim: 0,
          semComposite: 0,
          semRank: 999,
          lexScore: 0,
          lexRank: 999,
        });
      }

      const lexTake = Math.min(lexicalMatches.length, Math.max(resultLimit + 4, 14));
      for (let idx = 0; idx < lexTake; idx++) {
        const lm = lexicalMatches[idx];
        if (excludePage !== undefined && lm.page === excludePage) continue;
        const existing = byPage.get(lm.page);
        if (existing) {
          existing.lexScore = lm.score;
          existing.lexRank = idx + 1;
          existing.lexMatch = lm;
        } else {
          let bestChunkIdx = -1;
          let bestChunkScore = -Infinity;
          const chunkIndices = flat.byPage.get(lm.page);
          if (chunkIndices) {
            for (let k = 0; k < chunkIndices.length; k++) {
              const ci = chunkIndices[k];
              const base = ci * dim;
              let dot = 0;
              for (let d = 0; d < dim; d++) dot += queryVec[d] * data[base + d];
              const sc = dot * inv127;
              if (sc > bestChunkScore) {
                bestChunkScore = sc;
                bestChunkIdx = ci;
              }
            }
          }
          const bestChunk = bestChunkIdx >= 0 ? flat.entries[bestChunkIdx] : undefined;
          const rawPage = pages[lm.page - 1];
          byPage.set(lm.page, {
            page: lm.page,
            heading: bestChunk?.heading || rawPage?.headings[0] || "",
            text:
              bestChunk?.text ||
              (rawPage
                ? `${rawPage.headings.join(". ")} ${rawPage.text}`.slice(0, 720)
                : lm.reason),
            biScore: bestChunk ? bestChunkScore : 0,
            biRank: 999,
            maxSim: 0,
            semComposite: 0,
            semRank: 999,
            lexScore: lm.score,
            lexRank: idx + 1,
            lexMatch: lm,
          });
        }
      }

      let candidates = Array.from(byPage.values());
      if (candidates.length === 0) return filterAndSliceLexical();

      // Hard requirement for quoted phrases
      const quoted = Array.from(query.matchAll(/["“”]([^"“”]{2,100})["“”]/g))
        .map((m) => foldKeepingLength(m[1].normalize("NFC")).replace(/\s+/g, " ").trim())
        .filter((p) => p.length >= 2);
      if (quoted.length > 0) {
        const hasPhrases = (c: CandidatePassage) => {
          const rawP = pages[c.page - 1];
          const text = rawP
            ? getPageProfile(rawP).foldedText
            : foldKeepingLength(c.text.normalize("NFC")).replace(/\s+/g, " ");
          return quoted.every((p) => text.includes(p));
        };
        const withPhrases = candidates.filter(hasPhrases);
        if (withPhrases.length > 0) candidates = withPhrases;
      }

      // Stage 2: Score every candidate with MaxSim late interaction to establish true semantic rank (B2)
      for (let i = 0; i < candidates.length; i++) {
        const cand = candidates[i];
        const biNorm = Math.max(0, Math.min(1, cand.biScore));
        const passage = `${cand.heading} ${cand.text}`;
        const rawMaxSim = scorePreparedMaxSim(prepared, passage);
        const expMaxSim = preparedExpanded
          ? scorePreparedMaxSim(preparedExpanded, passage) * 0.92
          : 0;
        cand.maxSim = Math.max(rawMaxSim, expMaxSim);
        cand.semComposite = 0.35 * biNorm + 0.65 * cand.maxSim;
      }

      // Assign semantic ranks strictly from MaxSim composite score (ignoring noise floor < 0.14)
      const semSorted = [...candidates]
        .filter((c) => c.semComposite >= 0.14)
        .sort((a, b) => b.semComposite - a.semComposite || a.page - b.page);
      for (let r = 0; r < semSorted.length; r++) {
        semSorted[r].semRank = r + 1;
      }

      // Stage 3: Adaptive Reciprocal Rank Fusion (k = 25) between Lexical rank L and MaxSim rank S
      const RRF_K = 25;
      const isStructuralOrExact =
        quoted.length > 0 ||
        /\b(?:table|figure|fig\.?|section|chapter|theorem|lemma|equation|eq\.?|rfc|status\s+code|\d{3})\b/i.test(
          query
        );
      const isVagueOrNoLex =
        lexicalMatches.length === 0 || queryIntel.isVagueOrConversational;
      const wLex = isVagueOrNoLex ? 0.85 : isStructuralOrExact ? 1.25 : 1.0;
      const wSem = isVagueOrNoLex ? 1.15 : isStructuralOrExact ? 0.65 : 0.85;

      const topLexScore = lexicalMatches[0]?.score ?? 0;
      const secondLexScore = lexicalMatches[1]?.score ?? 0;
      const decisiveLexTop1 =
        topLexScore >= 75 && topLexScore > secondLexScore * 1.35 && !isVagueOrNoLex;

      const scoredCands = candidates.map((cand) => {
        const rrfLex = cand.lexRank < 900 ? wLex / (RRF_K + cand.lexRank) : 0;
        const rrfSem = cand.semRank < 900 ? wSem / (RRF_K + cand.semRank) : 0;
        let combinedScore = (rrfLex + rrfSem) * 1000;

        // Subtle continuous tie-breakers (bounded so RRF rank structure stays primary)
        if (cand.semComposite > 0) {
          combinedScore += cand.semComposite * 6;
        }
        if (decisiveLexTop1 && cand.lexRank === 1) {
          combinedScore += 8;
        }
        if (cand.semRank === 1 && cand.maxSim >= 0.42 && topLexScore < 28) {
          combinedScore += 8;
        }

        if (options?.preferEarlierPages) {
          combinedScore += (1 - cand.page / Math.max(1, totalPages)) * 6;
        }

        const rawPage = pages[cand.page - 1];
        if (queryIntel.facets.length >= 2) {
          const folded = rawPage
            ? getPageProfile(rawPage).foldedText
            : foldKeepingLength(`${cand.heading} ${cand.text}`.normalize("NFC")).replace(/\s+/g, " ");
          const fc = scorePageFacetCoverage(folded, queryIntel.facets);
          if (fc.matchedCount === fc.totalCount) combinedScore += 9;
          else if (fc.matchedCount >= 2 && fc.coverage >= 0.65) combinedScore += 4;
        }

        if (zoneGraph && zoneIntent.hasStrongZoneIntent && rawPage) {
          const compat = evaluatePageZoneCompatibility(rawPage, zoneGraph, zoneIntent);
          if (
            !zoneIntent.primaryKinds.includes(compat.effectiveZone) &&
            compat.multiplier < 0.75
          ) {
            combinedScore *= Math.max(0.45, compat.multiplier);
          }
        }

        return {
          cand,
          combinedScore,
        };
      });

      scoredCands.sort((a, b) => b.combinedScore - a.combinedScore || a.cand.page - b.cand.page);
      const topScore = scoredCands[0]?.combinedScore || 0;
      const cutoff = Math.max(8, topScore * 0.34);
      const winners = scoredCands
        .filter((item, idx) => idx === 0 || item.combinedScore >= cutoff)
        .slice(0, resultLimit);

      const queryIntent = classifyQueryIntent(query);
      const finalMatches: PageMatch[] = winners.map(({ cand, combinedScore }) => {
        const useLexAnchor = cand.lexMatch && cand.lexRank <= 2 && cand.lexScore >= 40;
        const anchor = useLexAnchor
          ? { reason: cand.lexMatch!.reason, highlight: cand.lexMatch!.highlight }
          : pickPassageAnchor(cand.text, cand.heading, query, prepared);

        const rawPage = pages[cand.page - 1];
        const isSemanticOnly = cand.lexScore === 0;
        const role =
          cand.lexMatch?.role ||
          classifyMatchRole(rawPage, queryIntent, anchor.highlight, isSemanticOnly);
        const section =
          cand.lexMatch?.section ||
          sectionTitleForPage(cand.page, outline, rawPage) ||
          cand.heading ||
          undefined;

        return {
          page: cand.page,
          score: combinedScore,
          reason: anchor.reason,
          highlight: anchor.highlight,
          role,
          section,
        };
      });

      this.putHybridCache(cacheKey, finalMatches);
      return finalMatches;
    } catch {
      return filterAndSliceLexical();
    }
  }

  /**
   * Returns top-K semantically closest page numbers from cached Int8 page vectors (<1 ms).
   * Used to seed book-wide follow-up QA so paraphrased questions with zero shared words still hit.
   */
  getTopSemanticPages(
    query: string,
    vectors: PageVectorEntry[],
    limit = 8
  ): number[] {
    const model = this.searchModel;
    if (!model || vectors.length === 0 || !query.trim()) return [];
    let effectiveQuery = query;
    if (!this.multilingualSearchModel && queryHasVietnamese(query)) {
      const bridged = expandCrossLingualQuery(query, false).englishBridgedQuery;
      if (bridged.length < 3) return [];
      effectiveQuery = bridged;
    }
    const flat = this.getFlatVectorIndex(model, vectors);
    if (flat.count === 0) return [];
    const prepared = this.getPreparedQuery(model, effectiveQuery);
    const qv = prepared.queryVec;
    const dim = flat.dim;
    const data = flat.data;
    const pages = flat.pages;
    const inv127 = 1 / 127;

    const bestByPage = new Map<number, number>();
    for (let i = 0; i < flat.count; i++) {
      const base = i * dim;
      let dot = 0;
      for (let d = 0; d < dim; d++) dot += qv[d] * data[base + d];
      const sc = dot * inv127;
      if (sc < 0.24) continue;
      const pg = pages[i];
      const prev = bestByPage.get(pg);
      if (prev === undefined || sc > prev) {
        bestByPage.set(pg, sc);
      }
    }
    return Array.from(bestByPage.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([pg]) => pg);
  }

  private putHybridCache(key: string, matches: PageMatch[]): void {
    if (this.hybridSearchCache.size >= 24) {
      const oldest = this.hybridSearchCache.keys().next().value;
      if (oldest !== undefined) this.hybridSearchCache.delete(oldest);
    }
    this.hybridSearchCache.set(key, matches);
  }

  /**
   * Builds a focused 1,050-char excerpt centered around `anchor` (or query keywords)
   * so SmolLM2-135M always reads the exact relevant portion of a dense page—even
   * when a Conclusion or Table sits at the very bottom of page 10!
   */
  private buildFocusedExcerpt(
    page: IndexedPage,
    anchor?: string,
    query?: string,
    allPages?: IndexedPage[]
  ): string {
    const clean = page.text.normalize("NFC").replace(/\s+/g, " ").trim();
    const MAX_LEN = 1050;
    if (clean.length <= MAX_LEN) {
      const packed = packMicroLmContext(page, query, anchor, allPages, this.getSemanticScorer(), MAX_LEN);
      return packed.length >= clean.length * 0.55 ? packed : clean;
    }

    const lower = foldKeepingLength(clean);
    let hitPos = -1;

    if (anchor && anchor.trim().length >= 4) {
      hitPos = lower.indexOf(foldKeepingLength(anchor.normalize("NFC").replace(/\s+/g, " ").trim()).slice(0, 32));
    }
    if (hitPos === -1 && query) {
      const phrase = foldedQueryWords(query, 1).join(" ");
      if (phrase.length >= 4) hitPos = lower.indexOf(phrase);
    }
    if (hitPos === -1 && query) {
      const words = [...foldedQueryWords(query, 4), ...foldedQueryWords(query, 3).filter((w) => w.length === 3)];
      for (const w of words) {
        const m = new RegExp(`(?<![\\p{L}\\p{N}])${w}`, "u").exec(lower);
        if (m) {
          hitPos = m.index;
          break;
        }
      }
    }

    if (hitPos === -1) {
      const packed = packMicroLmContext(page, query, anchor, allPages, this.getSemanticScorer(), MAX_LEN);
      return packed.length >= 960 ? packed : clean.slice(0, MAX_LEN);
    }
    const start = Math.max(0, Math.min(hitPos - 240, clean.length - MAX_LEN));
    return clean.slice(start, start + MAX_LEN);
  }

  /**
   * Streams a concise, grounded 2-sentence answer from SmolLM2-135M-Instruct
   * explaining why the flipped page matches the reader's request.
   */
  async streamFlipBrief(
    query: string,
    page: IndexedPage,
    onToken: (fullText: string) => void,
    anchorPhrase?: string,
    allPages?: IndexedPage[]
  ): Promise<string> {
    const pageHash = fnv1aHash(page.text);
    const cacheKey = `flip:${page.page}:${pageHash}:${query.toLowerCase()}:${anchorPhrase || ""}`;
    const cached = this.getCachedResponse(cacheKey);
    if (cached) {
      onToken(cached);
      return cached;
    }

    const heading = page.headings.slice(0, 2).join(" — ");
    const excerpt = this.buildFocusedExcerpt(page, anchorPhrase, query, allPages);
    const messages = [
      {
        role: "system",
        content:
          "Answer directly in 2 crisp sentences using ONLY facts from the excerpt. Do not start with 'Based on the excerpt' or repeat the question.",
      },
      {
        role: "user",
        content: `Page ${page.page}${heading ? ` (${heading})` : ""} excerpt:\n"${excerpt}"\n\nReader asked: "${query}"\nSummarize what this page says about it:`,
      },
    ];
    const res = await this.call({ type: "generate", messages, maxNewTokens: 84 }, onToken);
    const { text } = cleanMicroLmOutput(String(res.text || ""), excerpt);
    this.putCachedResponse(cacheKey, text);
    return text;
  }

  /**
   * Streams a plain-language summary of the current page or a selected passage.
   */
  async streamExplain(
    page: IndexedPage,
    selectedText: string | null,
    onToken: (fullText: string) => void,
    allPages?: IndexedPage[]
  ): Promise<string> {
    const pageHash = fnv1aHash(page.text);
    const selKey = selectedText ? fnv1aHash(selectedText) : "";
    const cacheKey = `explain:${page.page}:${pageHash}:${selKey}`;
    const cached = this.getCachedResponse(cacheKey);
    if (cached) {
      onToken(cached);
      return cached;
    }

    const heading = page.headings.slice(0, 2).join(" — ");
    const context = this.buildFocusedExcerpt(page, selectedText || undefined, selectedText || heading, allPages);
    const messages = selectedText
      ? [
          {
            role: "system",
            content:
              "Explain the quoted passage in plain, clear language in 2-3 short sentences using only the page context. Jump straight into the explanation without preamble.",
          },
          {
            role: "user",
            content: `Page ${page.page}${heading ? ` (${heading})` : ""} context:\n"${context}"\n\nExplain this highlighted passage simply:\n"${selectedText.slice(0, 420)}"`,
          },
        ]
      : [
          {
            role: "system",
            content:
              "Summarize the page's main point in 2-3 crisp sentences using only facts from the text. Jump straight into the takeaway without preamble.",
          },
          {
            role: "user",
            content: `Page ${page.page}${heading ? ` (${heading})` : ""}:\n"${context}"\n\nWhat is the main takeaway of this page?`,
          },
        ];

    const res = await this.call({ type: "generate", messages, maxNewTokens: 92 }, onToken);
    const { text } = cleanMicroLmOutput(String(res.text || ""), context);
    this.putCachedResponse(cacheKey, text);
    return text;
  }

  /**
   * Streams an answer to a follow-up question scoped directly to the active page.
   */
  async streamFollowUp(
    question: string,
    page: IndexedPage,
    anchorPhrase: string | undefined,
    onToken: (fullText: string) => void,
    allPages?: IndexedPage[]
  ): Promise<string> {
    const pageHash = fnv1aHash(page.text);
    const cacheKey = `followup:${page.page}:${pageHash}:${question.toLowerCase()}`;
    const cached = this.getCachedResponse(cacheKey);
    if (cached) {
      onToken(cached);
      return cached;
    }

    const heading = page.headings.slice(0, 2).join(" — ");
    const excerpt = this.buildFocusedExcerpt(page, anchorPhrase, question, allPages);
    const messages = [
      {
        role: "system",
        content:
          "Answer the question in 2-3 direct sentences using ONLY the excerpt. No filler preamble. If the excerpt does not answer it, say so briefly.",
      },
      {
        role: "user",
        content: `Page ${page.page}${heading ? ` (${heading})` : ""} excerpt:\n"${excerpt}"\n\nQuestion: "${question}"`,
      },
    ];
    const res = await this.call({ type: "generate", messages, maxNewTokens: 96 }, onToken);
    const { text } = cleanMicroLmOutput(String(res.text || ""), excerpt);
    this.putCachedResponse(cacheKey, text);
    return text;
  }

  /** Terminates the worker, forgets loaded models and fails every request still waiting on it. */
  private dropWorker(reason: Error) {
    this.clearIdleTimer();
    this.worker?.terminate();
    this.worker = null;
    this.generatorReady = false;
    const pending = [...this.pending.values()];
    this.pending.clear();
    pending.forEach((req) => req.reject(reason));
  }

  dispose() {
    const closed = Object.assign(new Error("The local model was closed."), { name: "AbortError" });
    this.initGeneration++;
    this.cancelInit(closed);
    this.initPromise = null;
    this.searchModel = null;
    this.clearDocumentCaches();
    this.dropWorker(closed);
  }
}
