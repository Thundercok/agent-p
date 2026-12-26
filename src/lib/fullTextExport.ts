import type { IndexedPage } from "../types";
import { collectHyphenated, joinPageLines } from "./pageText";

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
  onProgress?: (done: number, total: number) => void;
}

export interface FullTextResult {
  text: string;
  failedPages: number[];
}

const BATCH = 8;

type Slot = { kind: "ocr"; text: string } | { kind: "read"; read: PageRead } | { kind: "failed"; reason: string };

/**
 * Every page of the document, in order, each under "===== Page N =====". Resolves only once every
 * page was read. A page that cannot be read says so in the file. The page text used for search
 * is not touched: pages are read again here, and rotated text is added at the end of its page.
 */
export async function buildFullText(input: FullTextInput): Promise<FullTextResult> {
  const { pageCount, indexedPages, read, onProgress } = input;
  const slots: Slot[] = new Array(pageCount);
  let done = 0;

  for (let start = 1; start <= pageCount; start += BATCH) {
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
        onProgress?.(done, pageCount);
      })
    );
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
    } else {
      body = joinPageLines(slot.read.lines, known);
      if (slot.read.rotated.length > 0) {
        body += `${body ? "\n\n" : ""}[Rotated text]\n${slot.read.rotated.join("\n")}`;
      }
    }
    if (!body.trim()) body = "[No text found on this page]";
    blocks.push(`===== Page ${n} =====\n${body}`);
  });

  return { text: blocks.join("\n\n") + "\n", failedPages };
}
