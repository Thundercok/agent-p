import type { PDFDocumentProxy } from "pdfjs-dist";
import type { IndexedPage, OcrState } from "../types";
import { buildIndexedPageFromRawText } from "./pageSignals";
import { pageHasRealText, type OcrWord } from "./imageText";

/**
 * Lightweight Local On-Device OCR Engine (< 30 MB budget: ~7.2 MB SIMD WASM + tessdata_fast).
 *
 * - Runs 100% locally in a browser Web Worker via `tesseract.js` (zero API keys, zero uploads).
 * - Automatically detects scanned/image-only PDF pages while ignoring truly empty pages.
 * - Priority-queues the currently visible page first, then scans surrounding pages in idle slices.
 * - Reports live download & per-page scanning progress so readers see real feedback while reading.
 * - Automatically terminates its worker after idle time to reclaim RAM.
 */

export const SCANNED_PAGE_TEXT_THRESHOLD = 38;
export const OCR_IDLE_UNLOAD_MS = 90_000;

export type OcrLangCode = "eng" | "eng+vie";

interface TesseractWorkerLike {
  setParameters?: (params: Record<string, string>) => Promise<unknown>;
  recognize: (
    image: HTMLCanvasElement | Blob | ImageData,
    options?: Record<string, unknown>,
    output?: { blocks?: boolean }
  ) => Promise<{
    data: {
      text?: string;
      confidence?: number;
      blocks?: Array<{
        paragraphs?: Array<{ lines?: Array<{ words?: Array<{ text?: string; confidence?: number }> }> }>;
      }> | null;
    };
  }>;
  terminate: () => Promise<unknown>;
}

/**
 * Heuristic check for pages that appear to lack a native embedded text layer
 * (e.g. photographed textbooks, scanned handouts, image slides).
 */
export function isLikelyScannedPage(page: IndexedPage | undefined): boolean {
  if (!page || page.ocrExtracted) return false;
  const trimmed = page.text.replace(/\s+/g, " ").trim();
  // Letters and digits of every script: a Chinese, Russian or Greek text layer is real text,
  // not a scan (the old Latin-only class sent such pages to English OCR, which replaced them).
  const letters = trimmed.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
  // A Han/Kana/Hangul character carries about a word, so it counts three times.
  const wide = trimmed.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu)?.length ?? 0;
  // Pure page numbers or tiny artifacts (< 38 chars) indicate an image-only scan
  return trimmed.length + wide * 2 < SCANNED_PAGE_TEXT_THRESHOLD || letters + wide * 2 < 24;
}

/**
 * Finds all page numbers in a document that look scanned/image-only,
 * ordered with priority around `priorityPage` (current page first, then expanding outward).
 */
export function prioritizeScannedPages(
  pages: IndexedPage[],
  priorityPage = 1,
  maxScanPages = 60
): number[] {
  const candidates: number[] = [];
  for (const p of pages) {
    if (p && p.extracted !== false && isLikelyScannedPage(p)) {
      candidates.push(p.page);
    }
  }
  candidates.sort(
    (a, b) => Math.abs(a - priorityPage) - Math.abs(b - priorityPage) || a - b
  );
  return candidates.slice(0, maxScanPages);
}

/**
 * Inspects PDF drawing operators on a page to distinguish a real scanned image page
 * from an intentionally blank separator page (avoids wasting OCR cycles on blank pages).
 */
export async function pageHasRenderableImageContent(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  ops?: object
): Promise<boolean> {
  try {
    const page = await pdf.getPage(pageNumber);
    const opList = await page.getOperatorList();
    if (!opList || !Array.isArray(opList.fnArray)) return true;
    // Any picture paint is content: a scan that is one full-page picture has very few operators.
    const codes = (ops ?? (await import("pdfjs-dist")).OPS) as Record<string, number>;
    const imageOps = new Set(
      [
        "paintImageXObject",
        "paintInlineImageXObject",
        "paintImageMaskXObject",
        "paintImageXObjectRepeat",
        "paintImageMaskXObjectRepeat",
        "paintImageMaskXObjectGroup",
        "paintJpegXObject",
      ]
        .map((k) => codes[k])
        .filter((n): n is number => typeof n === "number")
    );
    if (opList.fnArray.some((fn: number) => imageOps.has(fn))) return true;
    // If there are substantial drawing ops (> 12), the page has visible content (images/paths/scans).
    return opList.fnArray.length >= 12;
  } catch {
    return true;
  }
}

/**
 * Renders a PDF page onto an offscreen canvas at crisp OCR resolution (~150-170 DPI)
 * and applies gentle contrast normalization so faint or yellowed scans read cleanly.
 */
export async function renderPdfPageForOcr(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  targetWidth = 1480
): Promise<HTMLCanvasElement> {
  const page = await pdf.getPage(pageNumber);
  const baseViewport = page.getViewport({ scale: 1 });
  const scale = Math.max(1.35, Math.min(2.2, targetWidth / Math.max(1, baseViewport.width)));
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas 2D context unavailable");

  // White paper backing for transparent scanned PDFs
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({ canvasContext: ctx, viewport }).promise;

  // Mild grayscale + contrast stretch to sharpen faint ink on scanned pages
  try {
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const gray = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
      const stretched = Math.max(0, Math.min(255, (gray - 128) * 1.24 + 132));
      d[i] = stretched;
      d[i + 1] = stretched;
      d[i + 2] = stretched;
    }
    ctx.putImageData(img, 0, 0);
  } catch {
    // Tainted canvas or memory constraint — raw rendered canvas still works great
  }

  return canvas;
}

export interface LocalOcrOptions {
  idleUnloadMs?: number;
  onStateChange?: (state: OcrState) => void;
  /** Injectable factory for unit testing without real WASM/network downloads. */
  createWorkerFn?: (
    lang: OcrLangCode,
    onProgress: (pct: number) => void
  ) => Promise<TesseractWorkerLike>;
  /**
   * Asked before the engine is downloaded. The engine and its language data come from outside
   * servers, so nothing is fetched while this returns false.
   */
  allowDownload?: () => boolean;
}

/** Thrown by `preload` when the reader has not agreed to the OCR download. */
export class OcrConsentRequiredError extends Error {
  constructor() {
    super("OCR download not agreed to");
    this.name = "OcrConsentRequiredError";
  }
}

type OcrBlocks = Awaited<ReturnType<TesseractWorkerLike["recognize"]>>["data"]["blocks"];

function wordLines(blocks: OcrBlocks): OcrWord[][] {
  const lines: OcrWord[][] = [];
  for (const block of blocks ?? []) {
    for (const para of block.paragraphs ?? []) {
      for (const line of para.lines ?? []) {
        const words = (line.words ?? [])
          .filter((w) => typeof w.text === "string" && w.text.trim())
          .map((w) => ({ text: (w.text as string).trim(), confidence: Number(w.confidence) || 0 }));
        if (words.length > 0) lines.push(words);
      }
    }
  }
  return lines;
}

export class LocalOcrClient {
  private worker: TesseractWorkerLike | null = null;
  private workerLang: OcrLangCode | null = null;
  private loadingPromise: Promise<TesseractWorkerLike> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private readonly idleUnloadMs: number;
  private readonly onStateChange?: (state: OcrState) => void;
  private readonly createWorkerFn?: LocalOcrOptions["createWorkerFn"];
  private readonly allowDownload?: () => boolean;

  private state: OcrState = {
    phase: "idle",
    downloadPct: 0,
    donePages: 0,
    totalScannedPages: 0,
    currentOcrPage: null,
    engineReady: false,
  };

  constructor(options: LocalOcrOptions = {}) {
    this.idleUnloadMs = options.idleUnloadMs ?? OCR_IDLE_UNLOAD_MS;
    this.onStateChange = options.onStateChange;
    this.createWorkerFn = options.createWorkerFn;
    this.allowDownload = options.allowDownload;
  }

  getState(): OcrState {
    return { ...this.state };
  }

  isReady(): boolean {
    return Boolean(this.worker);
  }

  private emit(patch: Partial<OcrState>): void {
    this.state = { ...this.state, ...patch };
    this.onStateChange?.({ ...this.state });
  }

  private touchIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    if (this.idleUnloadMs <= 0) return;
    this.idleTimer = setTimeout(() => {
      void this.unloadWorker();
    }, this.idleUnloadMs);
  }

  /**
   * Preloads the lightweight local OCR worker (~7.2 MB `tessdata_fast`, well under 30 MB)
   * with live percentage updates while the user reads.
   */
  async preload(lang: OcrLangCode = "eng"): Promise<TesseractWorkerLike> {
    if (this.disposed) throw new Error("OCR client disposed");
    if (this.worker && this.workerLang === lang) {
      this.touchIdleTimer();
      return this.worker;
    }
    if (this.loadingPromise && this.workerLang === lang) {
      return this.loadingPromise;
    }
    // One load at a time: a second language waits for the first load to settle, then swaps the
    // worker. Two overlapping loads would leave one worker running unseen and could hand a page
    // to the wrong language.
    if (this.loadingPromise) {
      await this.loadingPromise.catch(() => undefined);
      return this.preload(lang);
    }
    if (this.allowDownload && !this.allowDownload()) {
      throw new OcrConsentRequiredError();
    }

    if (this.worker && this.workerLang !== lang) {
      await this.unloadWorker();
    }

    this.workerLang = lang;
    this.emit({
      phase: "preloading",
      downloadPct: Math.max(5, this.state.downloadPct),
      error: undefined,
    });

    const onPct = (pct: number) => {
      if (this.disposed) return;
      const clamped = Math.max(5, Math.min(99, Math.round(pct)));
      this.emit({
        phase: "preloading",
        downloadPct: Math.max(this.state.downloadPct, clamped),
      });
    };

    const loadTask = (async () => {
      try {
        let worker: TesseractWorkerLike;
        if (this.createWorkerFn) {
          worker = await this.createWorkerFn(lang, onPct);
        } else {
          const { createWorker } = await import("tesseract.js");
          const w = await createWorker(lang, 1, {
            // Fast 4.1 MB quantized LSTM models (well under the 30 MB lightweight budget)
            langPath: "https://tessdata.projectnaptha.com/4.0.0_fast",
            logger: (msg: { status?: string; progress?: number }) => {
              if (typeof msg?.progress !== "number") return;
              const p = msg.progress;
              const status = msg.status || "";
              if (status.includes("loading tesseract core")) {
                onPct(8 + p * 22);
              } else if (status.includes("loading language")) {
                onPct(30 + p * 52);
              } else if (status.includes("initializing")) {
                onPct(82 + p * 16);
              }
            },
          });
          worker = w as unknown as TesseractWorkerLike;
        }

        if (this.disposed) {
          await worker.terminate().catch(() => undefined);
          throw new Error("OCR client disposed");
        }

        this.worker = worker;
        this.emit({
          phase: this.state.totalScannedPages > this.state.donePages ? "scanning" : "ready",
          downloadPct: 100,
          engineReady: true,
          error: undefined,
        });
        this.touchIdleTimer();
        return worker;
      } catch (err) {
        this.worker = null;
        this.workerLang = null;
        this.emit({
          phase: "error",
          engineReady: false,
          error: err instanceof Error ? err.message : String(err),
        });
        throw err;
      } finally {
        this.loadingPromise = null;
      }
    })();

    this.loadingPromise = loadTask;
    return loadTask;
  }

  /**
   * Runs local OCR on a single rendered PDF page and returns a fully structured IndexedPage.
   */
  async recognizePage(
    pdf: PDFDocumentProxy,
    pageNumber: number,
    lang: OcrLangCode = "eng"
  ): Promise<IndexedPage | null> {
    const worker = await this.preload(lang);
    const hasVisual = await pageHasRenderableImageContent(pdf, pageNumber);
    if (!hasVisual) return null;

    this.emit({
      phase: "scanning",
      currentOcrPage: pageNumber,
    });

    const canvas = await renderPdfPageForOcr(pdf, pageNumber);
    try {
      const result = await worker.recognize(canvas, {}, { blocks: true });
      this.touchIdleTimer();
      const rawText = (result?.data?.text || "").trim();
      if (rawText.length < 12) return null;
      // With word data, judge the page as a whole; without it, the plain text is all there is.
      const lines = wordLines(result?.data?.blocks);
      if (lines.length > 0 && !pageHasRealText(lines)) return null;
      return buildIndexedPageFromRawText(pageNumber, rawText, true);
    } finally {
      // Explicitly release canvas backing store immediately to keep RAM low
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  /**
   * Reads one canvas and returns its words, line by line, each with Tesseract's confidence.
   * The caller owns the canvas and releases it.
   */
  async recognizeLines(
    canvas: HTMLCanvasElement,
    lang: OcrLangCode = "eng",
    options: { sparse?: boolean } = {}
  ): Promise<OcrWord[][]> {
    const worker = await this.preload(lang);
    // Sparse text (mode 11) finds small scattered labels, as in charts; the default is mode 3.
    const sparse = Boolean(options.sparse && worker.setParameters);
    if (sparse) await worker.setParameters!({ tessedit_pageseg_mode: "11" });
    let result;
    try {
      result = await worker.recognize(canvas, {}, { blocks: true });
    } finally {
      if (sparse) await worker.setParameters!({ tessedit_pageseg_mode: "3" }).catch(() => undefined);
    }
    this.touchIdleTimer();
    const lines = wordLines(result?.data?.blocks);
    return lines;
  }

  /**
   * Reads a standalone image canvas (screenshot, photo, slide) using local Tesseract OCR
   * while preserving reading order and paragraph breaks. Caller owns and releases the canvas.
   */
  async recognizeCanvas(
    canvas: HTMLCanvasElement,
    lang: OcrLangCode = "eng"
  ): Promise<{ text: string; confidence: number }> {
    const worker = await this.preload(lang);
    this.emit({ phase: "scanning", currentOcrPage: null });
    const result = await worker.recognize(canvas, {}, { blocks: true });
    this.touchIdleTimer();

    const blocks = result?.data?.blocks ?? [];
    const paragraphs: string[] = [];
    for (const block of blocks) {
      for (const para of block.paragraphs ?? []) {
        const lines: string[] = [];
        for (const line of para.lines ?? []) {
          const text = (line.words ?? [])
            .map((w) => (typeof w.text === "string" ? w.text.trim() : ""))
            .filter(Boolean)
            .join(" ");
          if (text) lines.push(text);
        }
        if (lines.length > 0) paragraphs.push(lines.join("\n"));
      }
    }

    const fallback = (result?.data?.text || "").replace(/\r\n?/g, "\n").trim();
    const text = paragraphs.length > 0 ? paragraphs.join("\n\n").trim() : fallback;
    const confidence = Math.round(Number(result?.data?.confidence) || 0);
    return { text, confidence };
  }

  /**
   * Scans a prioritized queue of scanned/image-only pages in the background while reading,
   * calling `onPageOcrd` immediately after each page so search & Q&A update live.
   */
  async scanPagesProgressively(
    pdf: PDFDocumentProxy,
    pageNumbers: number[],
    options: {
      lang?: OcrLangCode;
      signal?: AbortSignal;
      onPageOcrd: (page: IndexedPage, done: number, total: number) => void;
    }
  ): Promise<number> {
    if (pageNumbers.length === 0 || options.signal?.aborted) return 0;
    const lang = options.lang ?? "eng";
    const total = pageNumbers.length;

    this.emit({
      phase: this.worker ? "scanning" : "preloading",
      donePages: 0,
      totalScannedPages: total,
      currentOcrPage: pageNumbers[0] ?? null,
    });

    await this.preload(lang);
    if (options.signal?.aborted) return 0;

    let completed = 0;
    let recovered = 0;

    for (const pageNum of pageNumbers) {
      if (this.disposed || options.signal?.aborted) break;
      this.emit({
        phase: "scanning",
        donePages: completed,
        totalScannedPages: total,
        currentOcrPage: pageNum,
      });

      try {
        const indexed = await this.recognizePage(pdf, pageNum, lang);
        completed++;
        if (indexed && !options.signal?.aborted) {
          recovered++;
          options.onPageOcrd(indexed, completed, total);
        }
      } catch {
        completed++;
      }

      this.emit({
        phase: completed >= total ? "ready" : "scanning",
        donePages: completed,
        totalScannedPages: total,
        currentOcrPage: completed >= total ? null : pageNumbers[completed] ?? null,
      });

      // Yield briefly to keep scrolling and typing at 60fps
      await new Promise((r) => setTimeout(r, 40));
    }

    if (!this.disposed && !options.signal?.aborted) {
      this.emit({
        phase: "ready",
        downloadPct: 100,
        donePages: completed,
        totalScannedPages: total,
        currentOcrPage: null,
        engineReady: true,
      });
    }
    return recovered;
  }

  async unloadWorker(): Promise<void> {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    const w = this.worker;
    this.worker = null;
    this.workerLang = null;
    if (w) {
      await w.terminate().catch(() => undefined);
    }
    if (!this.disposed) {
      this.emit({ engineReady: false });
    }
  }

  dispose(): void {
    this.disposed = true;
    void this.unloadWorker();
  }
}
