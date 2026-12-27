import type { IndexedPage } from "../types";
import { collectHyphenated, joinPageLines } from "./pageText";
import { isLikelyScannedPage } from "./ocrEngine";

export const IMAGE_TEXT_LABEL = "[Text in image, read by OCR]";

/** Thrown by an OCR reader when the engine cannot run at all (offline, blocked): no point asking again. */
export class OcrUnavailableError extends Error {
  constructor(message = "OCR is unavailable") {
    super(message);
    this.name = "OcrUnavailableError";
  }
}

export interface ImageOcr {
  /** A page with no text layer, read whole. */
  readScanned(page: number): Promise<string>;
  /** Text in the pictures of a page that has a text layer; "" when there is none worth keeping. */
  readImages(page: number, pageText: string): Promise<string>;
  signal?: AbortSignal;
}

export interface PageRead {
  lines: string[];
  /** Rotated text a two-column page leaves out of its reading order. */
  rotated: string[];
}

export type PageReader = (page: number) => Promise<PageRead>;

export interface FullTextInput {
  pageCount: number;
  indexedPages: IndexedPage[];
  read: PageReader;
  /** Present only when the reader asked for image text. Without it the export is text-layer only. */
  ocr?: ImageOcr;
  onProgress?: (done: number, total: number, phase: "text" | "ocr") => void;
  /** Cancels the export between batches, with or without OCR. */
  signal?: AbortSignal;
}

export interface FullTextResult {
  text: string;
  failedPages: number[];
  /** Pages where OCR failed; the rest of the page was still written. */
  ocrFailedPages: number[];
  /** OCR could not run at all, so no image was read. */
  ocrUnavailable: boolean;
}

const BATCH = 8;

type Slot = { kind: "ocr"; text: string } | { kind: "read"; read: PageRead } | { kind: "failed"; reason: string };

/**
 * Every page of the document, in order, each under "===== Page N =====". Resolves only once every
 * page was read. A page that cannot be read says so in the file. The page text used for search
 * is not touched: pages are read again here, and rotated text is added at the end of its page.
 */
export async function buildFullText(input: FullTextInput): Promise<FullTextResult> {
  const { pageCount, indexedPages, read, onProgress, ocr } = input;
  // Either signal cancels: the export's own, or the one the OCR handle was made with.
  const aborted = () => Boolean(input.signal?.aborted || ocr?.signal?.aborted);
  const slots: Slot[] = new Array(pageCount);
  let done = 0;

  for (let start = 1; start <= pageCount; start += BATCH) {
    if (aborted()) throw abortError();
    const nums: number[] = [];
    for (let n = start; n < start + BATCH && n <= pageCount; n++) nums.push(n);
    await Promise.all(
      nums.map(async (n) => {
        const cached = indexedPages[n - 1];
        if (cached && cached.page === n && cached.ocrExtracted) {
          slots[n - 1] = { kind: "ocr", text: cached.text };
        } else {
          try {
            slots[n - 1] = { kind: "read", read: await read(n) };
          } catch (err) {
            const reason = err instanceof Error && err.message ? err.message : "unknown error";
            slots[n - 1] = { kind: "failed", reason };
          }
        }
        done++;
        onProgress?.(done, pageCount, "text");
      })
    );
  }

  if (aborted()) throw abortError();

  const ocrText: string[] = new Array(pageCount).fill("");
  const ocrFailedPages: number[] = [];
  const ocrFailed = new Set<number>();
  let ocrUnavailable = false;
  // "Scanned" is judged from the lines just read from the PDF, never from the index, which may
  // still hold empty placeholders when the export starts.
  const scanned: boolean[] = slots.map(
    (slot, i) =>
      slot.kind === "read" &&
      isLikelyScannedPage({
        page: i + 1,
        text: [...slot.read.lines, ...slot.read.rotated].join(" "),
        ocrExtracted: false,
      } as IndexedPage)
  );
  if (ocr) {
    let ocrDone = 0;
    for (let n = 1; n <= pageCount; n++) {
      if (aborted()) throw abortError();
      const slot = slots[n - 1];
      if (!ocrUnavailable && slot.kind === "read") {
        try {
          if (scanned[n - 1]) ocrText[n - 1] = await ocr.readScanned(n);
          else {
            const pageText = [...slot.read.lines, ...slot.read.rotated].join(" ");
            ocrText[n - 1] = (await ocr.readImages(n, pageText)).trim();
          }
        } catch (err) {
          if (aborted()) throw abortError();
          if (err instanceof OcrUnavailableError) ocrUnavailable = true;
          else {
            ocrFailedPages.push(n);
            ocrFailed.add(n);
          }
        }
        if (aborted()) throw abortError();
      }
      onProgress?.(++ocrDone, pageCount, "ocr");
    }
  }

  const known = new Set<string>();
  for (const slot of slots) if (slot.kind === "read") collectHyphenated(slot.read.lines, known);

  const failedPages: number[] = [];
  const blocks: string[] = [];
  slots.forEach((slot, i) => {
    const n = i + 1;
    let body = "";
    if (slot.kind === "ocr") body = slot.text;
    else if (slot.kind === "failed") {
      failedPages.push(n);
      body = `[Page ${n} could not be read: ${slot.reason}]`;
    } else if (ocrText[i] && scanned[i]) {
      body = ocrText[i];
    } else {
      body = joinPageLines(slot.read.lines, known);
      if (slot.read.rotated.length > 0) {
        body += `${body ? "\n\n" : ""}[Rotated text]\n${slot.read.rotated.join("\n")}`;
      }
      if (ocrText[i] && slot.kind === "read") {
        body += `${body ? "\n\n" : ""}${IMAGE_TEXT_LABEL}\n${ocrText[i]}`;
      }
    }
    if (!body.trim()) {
      // A scan whose OCR failed (or never ran) is not a blank page: say which.
      body =
        scanned[i] && ocrFailed.has(n)
          ? "[OCR failed on this page; its text could not be read]"
          : scanned[i] && ocr && ocrUnavailable
            ? "[Scanned page not read: OCR could not run]"
            : "[No text found on this page]";
    }
    blocks.push(`===== Page ${n} =====\n${body}`);
  });

  return { text: blocks.join("\n\n") + "\n", failedPages, ocrFailedPages, ocrUnavailable };
}

function abortError(): Error {
  const err = new Error("Export cancelled");
  err.name = "AbortError";
  return err;
}
