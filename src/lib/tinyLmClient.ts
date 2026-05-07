import type {
  IndexedPage,
  OutlineItem,
  PageChunk,
  PageMatch,
  PageVectorEntry,
} from "../types";
import { buildPageChunks, cosineSimilarityInt8 } from "./chunker";
import { embedStatic, parseStaticModel, toInt8, type StaticModel } from "./staticEmbedder";
import { isPageJumpQuery, locatePagesLocally } from "./localPageLocator";
import { t } from "./i18n";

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

export interface TinyLmOptions {
  generatorIdleMs?: number;
  /** Loads the search model; defaults to fetching public/models/potion-base-2M. */
  loadSearchModel?: (onProgress: (pct: number) => void) => Promise<StaticModel>;
}

const SEARCH_MODEL_DIR = "models/potion-base-2M/";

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
  // Content-Length is the compressed size when the host compresses the file, while the stream
  // gives decompressed bytes, so collect chunks instead of trusting it as the final size.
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

function pickPassageAnchor(passage: string, heading: string, query: string): {
  reason: string;
  highlight: string;
} {
  const qWords = foldedQueryWords(query, 3);

  const sentences = passage
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 18);

  let best = sentences[0] || passage.slice(0, 110).trim();
  let bestScore = -1;
  for (const s of sentences) {
    const low = foldKeepingLength(s.normalize("NFC"));
    let sc = 0;
    for (const w of qWords) {
      if (low.includes(w)) sc += 2;
    }
    if (sc > bestScore) {
      bestScore = sc;
      best = s;
    }
  }

  let cleanBest = best;
  if (heading && cleanBest.startsWith(heading + ". ")) {
    cleanBest = cleanBest.slice(heading.length + 2).trim();
  }

  const highlightSource =
    bestScore > 0 ? cleanBest : heading || cleanBest || passage;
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
  private generatorIdleMs: number;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(listeners: TinyLmListeners = {}, options: TinyLmOptions = {}) {
    this.listeners = listeners;
    this.loadSearchModel = options.loadSearchModel ?? fetchSearchModel;
    this.generatorIdleMs = options.generatorIdleMs ?? GENERATOR_IDLE_MS;
  }

  private clearIdleTimer() {
    if (this.idleTimer !== null) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  /** Once nothing is waiting on the worker, free the model after a quiet spell. */
  private scheduleIdleRelease() {
    this.clearIdleTimer();
    if (!this.worker || this.pending.size > 0 || this.generatorIdleMs <= 0) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (!this.worker || this.pending.size > 0) return;
      this.dropWorker(new Error("The AI model was unloaded to save memory."));
      this.listeners.onGeneratorUnloaded?.();
    }, this.generatorIdleMs);
    // In Node (tests) a pending timer would keep the process alive; browsers ignore this.
    (this.idleTimer as { unref?: () => void }).unref?.();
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
            req.reject(new Error(String(data.error || "Tiny LM worker error")));
          }
        }
      });
      const worker = this.worker;
      const fail = (message: string) => {
        // A worker that threw at load or ran out of memory never answers again: drop it so the
        // next request spawns a fresh one instead of waiting forever on a dead one.
        if (this.worker !== worker) return;
        this.dropWorker(new Error(message));
      };
      worker.addEventListener("error", (err) => {
        (err as Event).preventDefault?.();
        fail((err as ErrorEvent).message || "Tiny LM worker failed");
      });
      worker.addEventListener("messageerror", () => fail("Tiny LM worker sent an unreadable message"));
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
   * Progressively embeds all page passages in small batches inside the Web Worker.
   * - Resumes from any partial cached vectors in IndexedDB (never loses progress on reload!)
   * - Radiates outward from `priorityPage` so neural search works immediately on the chapter you're reading
   * - Invokes `onCheckpoint` periodically so massive 1,000-page books persist progress incrementally
   */
  async embedDocument(
    pages: IndexedPage[],
    outline: OutlineItem[],
    cachedVectors: PageVectorEntry[] | undefined,
    onProgress: (embeddedPages: number, totalPages: number, vectors: PageVectorEntry[]) => void,
    signal: AbortSignal,
    options?: {
      priorityPage?: number;
      onCheckpoint?: (vectors: PageVectorEntry[]) => void;
    }
  ): Promise<PageVectorEntry[]> {
    await this.init();
    const model = this.searchModel!;
    const chunks = buildPageChunks(pages, outline);
    const totalPages = pages.length;

    // Vectors saved by an older search model (other dimensions) cannot be compared; rebuild them.
    const existing = cachedVectors ? cachedVectors.filter((v) => v.vector.length === model.dim) : [];
    const seenKeys = new Set<string>(existing.map((v) => `${v.page}:${v.chunkIndex}`));
    const seenPages = new Set<number>(existing.map((v) => v.page));

    const remaining = chunks.filter((c) => !seenKeys.has(`${c.page}:${c.chunkIndex}`));

    if (remaining.length === 0 && existing.length > 0) {
      onProgress(totalPages, totalPages, existing);
      return existing;
    }

    // Prioritize chunks closest to the reader's current page so their active chapter is searchable first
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
      onProgress(seenPages.size, totalPages, existing);
    }

    if (signal.aborted) return existing;

    const results: PageVectorEntry[] = existing;
    const BATCH_SIZE = 32;
    let lastCheckpointCount = seenPages.size;

    for (let i = 0; i < remaining.length; i += BATCH_SIZE) {
      if (signal.aborted) return results;
      const slice: PageChunk[] = remaining.slice(i, i + BATCH_SIZE);
      const vecs = slice.map((c) => toInt8(embedStatic(model, c.text)));
      for (let j = 0; j < slice.length; j++) {
        if (!vecs[j]) continue;
        results.push({
          page: slice[j].page,
          chunkIndex: slice[j].chunkIndex,
          heading: slice[j].heading,
          text: slice[j].text,
          vector: vecs[j],
        });
        seenPages.add(slice[j].page);
      }

      onProgress(seenPages.size, totalPages, results);

      // Persist incremental vector checkpoints every 60 pages so closing a 1,000-page book never loses work
      if (options?.onCheckpoint && seenPages.size - lastCheckpointCount >= 60) {
        lastCheckpointCount = seenPages.size;
        options.onCheckpoint(results);
      }

      await new Promise((r) => setTimeout(r, 0));
    }

    onProgress(totalPages, totalPages, results);
    return results;
  }

  /**
   * Describe-to-flip search: keyword/outline recall, plus static-embedding cosine similarity
   * (potion-base-2M) when the search model is loaded. Without it, this is keyword search only.
   */
  async searchHybrid(
    rawQuery: string,
    pages: IndexedPage[],
    outline: OutlineItem[],
    totalPages: number,
    vectors: PageVectorEntry[],
    options?: { preferEarlierPages?: boolean; excludePage?: number; pageLabels?: string[] }
  ): Promise<PageMatch[]> {
    const query = rawQuery.trim();
    if (!query || totalPages <= 0) return [];

    if (isPageJumpQuery(query)) {
      return locatePagesLocally(query, pages, outline, totalPages, options?.pageLabels);
    }

    const lexicalMatches = locatePagesLocally(
      query,
      pages,
      outline,
      totalPages,
      options?.pageLabels
    );

    const model = this.searchModel;
    const usable = model ? vectors.filter((v) => v.vector.length === model.dim) : [];
    if (!model || usable.length === 0) {
      const filtered = options?.excludePage
        ? lexicalMatches.filter((m) => m.page !== options.excludePage)
        : lexicalMatches;
      return filtered.length > 0 ? filtered : lexicalMatches;
    }

    try {
      const queryVec = embedStatic(model, query);

      const scoredChunks = usable
        .filter((entry) => !options?.excludePage || entry.page !== options.excludePage)
        .map((entry) => ({
          entry,
          biScore: cosineSimilarityInt8(queryVec, entry.vector),
        }));
      scoredChunks.sort((a, b) => b.biScore - a.biScore);

      interface CandidatePassage {
        page: number;
        heading: string;
        text: string;
        biScore: number;
        biRank: number;
        lexScore: number;
        lexRank: number;
        lexMatch?: PageMatch;
      }

      const byPage = new Map<number, CandidatePassage>();

      let biRank = 0;
      for (const item of scoredChunks) {
        if (byPage.size >= 8) break;
        if (!byPage.has(item.entry.page)) {
          biRank++;
          byPage.set(item.entry.page, {
            page: item.entry.page,
            heading: item.entry.heading,
            text: item.entry.text,
            biScore: item.biScore,
            biRank,
            lexScore: 0,
            lexRank: 99,
          });
        }
      }

      const maxLex = lexicalMatches[0]?.score || 1;
      lexicalMatches.forEach((lm, idx) => {
        if (options?.excludePage && lm.page === options.excludePage) return;
        const existing = byPage.get(lm.page);
        if (existing) {
          existing.lexScore = lm.score;
          existing.lexRank = idx + 1;
          existing.lexMatch = lm;
        } else {
          const pageChunks = scoredChunks.filter((c) => c.entry.page === lm.page);
          const bestChunk = pageChunks[0];
          const rawPage = pages[lm.page - 1];
          byPage.set(lm.page, {
            page: lm.page,
            heading: bestChunk?.entry.heading || rawPage?.headings[0] || "",
            text:
              bestChunk?.entry.text ||
              (rawPage
                ? `${rawPage.headings.join(". ")} ${rawPage.text}`.slice(0, 720)
                : lm.reason),
            biScore: bestChunk?.biScore ?? 0,
            biRank: 99,
            lexScore: lm.score,
            lexRank: idx + 1,
            lexMatch: lm,
          });
        }
      });

      let candidates = Array.from(byPage.values()).slice(0, 10);
      if (candidates.length === 0) return lexicalMatches;

      // A quoted phrase is a hard requirement: when some candidate pages contain it word for word,
      // pages that are only similar in meaning must not outrank them.
      const quoted = Array.from(query.matchAll(/["“”]([^"“”]{2,100})["“”]/g))
        .map((m) => foldKeepingLength(m[1].normalize("NFC")).replace(/\s+/g, " ").trim())
        .filter((p) => p.length >= 2);
      if (quoted.length > 0) {
        const hasPhrases = (c: CandidatePassage) => {
          const text = foldKeepingLength((pages[c.page - 1]?.text || c.text).normalize("NFC")).replace(/\s+/g, " ");
          return quoted.every((p) => text.includes(p));
        };
        const withPhrases = candidates.filter(hasPhrases);
        if (withPhrases.length > 0) candidates = withPhrases;
      }

      const finalMatches: PageMatch[] = candidates.map((cand) => {
        const biNorm = Math.max(0, Math.min(1, cand.biScore));
        const lexNorm = cand.lexScore > 0 ? cand.lexScore / Math.max(35, maxLex) : 0;
        const rrf =
          (cand.biRank < 50 ? 14 / (4 + cand.biRank) : 0) +
          (cand.lexRank < 50 ? 14 / (4 + cand.lexRank) : 0);

        // When finding where a concept was first defined, gently favor earlier pages
        const earlyBonus = options?.preferEarlierPages
          ? (1 - cand.page / Math.max(1, totalPages)) * 10
          : 0;

        const combinedScore = biNorm * 36 + lexNorm * 32 + rrf + earlyBonus;

        const useLexAnchor = cand.lexMatch && cand.lexRank === 1 && cand.lexScore >= 48;
        const anchor = useLexAnchor
          ? { reason: cand.lexMatch!.reason, highlight: cand.lexMatch!.highlight }
          : pickPassageAnchor(cand.text, cand.heading, query);

        return {
          page: cand.page,
          score: combinedScore,
          reason: anchor.reason,
          highlight: anchor.highlight,
        };
      });

      finalMatches.sort((a, b) => b.score - a.score || a.page - b.page);
      const topScore = finalMatches[0]?.score || 0;
      const cutoff = Math.max(12, topScore * 0.42);
      return finalMatches
        .filter((m, idx) => idx === 0 || m.score >= cutoff)
        .slice(0, 5);
    } catch {
      return lexicalMatches;
    }
  }

  /**
   * Builds a focused 1,050-char excerpt centered around `anchor` (or query keywords)
   * so SmolLM2-135M always reads the exact relevant portion of a dense page—even
   * when a Conclusion or Table sits at the very bottom of page 10!
   */
  private buildFocusedExcerpt(page: IndexedPage, anchor?: string, query?: string): string {
    const clean = page.text.normalize("NFC").replace(/\s+/g, " ").trim();
    const MAX_LEN = 1050;
    if (clean.length <= MAX_LEN) return clean;

    // Accent-folded copy with the same positions, so "ket luan" and "kết luận" both find "Kết luận".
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

    if (hitPos === -1) return clean.slice(0, MAX_LEN);
    // Near the bottom of the page, start earlier so the excerpt stays full length.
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
    anchorPhrase?: string
  ): Promise<string> {
    const heading = page.headings.slice(0, 2).join(" — ");
    const excerpt = this.buildFocusedExcerpt(page, anchorPhrase, query);
    const messages = [
      {
        role: "system",
        content:
          "You are a concise PDF reading guide. Answer in 2 short, clear sentences grounded ONLY in the excerpt below. Be direct and helpful.",
      },
      {
        role: "user",
        content: `Page ${page.page}${heading ? ` (${heading})` : ""} excerpt:\n"${excerpt}"\n\nReader asked: "${query}"\nSummarize what this page says about it:`,
      },
    ];
    const res = await this.call({ type: "generate", messages, maxNewTokens: 85 }, onToken);
    return String(res.text || "");
  }

  /**
   * Streams a plain-language summary of the current page or a selected passage.
   */
  async streamExplain(
    page: IndexedPage,
    selectedText: string | null,
    onToken: (fullText: string) => void
  ): Promise<string> {
    const heading = page.headings.slice(0, 2).join(" — ");
    const context = this.buildFocusedExcerpt(page, selectedText || undefined);
    const messages = selectedText
      ? [
          {
            role: "system",
            content:
              "You explain difficult textbook or paper passages in plain, clear language in 2-3 short sentences using the page context.",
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
              "You summarize a single PDF page in 2-3 crisp, plain sentences covering its main point. Never invent facts outside the text.",
          },
          {
            role: "user",
            content: `Page ${page.page}${heading ? ` (${heading})` : ""}:\n"${context}"\n\nWhat is the main takeaway of this page?`,
          },
        ];

    const res = await this.call({ type: "generate", messages, maxNewTokens: 100 }, onToken);
    return String(res.text || "");
  }

  /**
   * Streams an answer to a follow-up question scoped directly to the active page.
   */
  async streamFollowUp(
    question: string,
    page: IndexedPage,
    anchorPhrase: string | undefined,
    onToken: (fullText: string) => void
  ): Promise<string> {
    const heading = page.headings.slice(0, 2).join(" — ");
    const excerpt = this.buildFocusedExcerpt(page, anchorPhrase, question);
    const messages = [
      {
        role: "system",
        content:
          "You answer a reader's follow-up question about a PDF page in 2-3 clear, concise sentences using ONLY the page excerpt. If it is not in the excerpt, say so briefly.",
      },
      {
        role: "user",
        content: `Page ${page.page}${heading ? ` (${heading})` : ""} excerpt:\n"${excerpt}"\n\nQuestion: "${question}"`,
      },
    ];
    const res = await this.call({ type: "generate", messages, maxNewTokens: 105 }, onToken);
    return String(res.text || "");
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
    this.dropWorker(closed);
  }
}
