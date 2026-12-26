import type { PDFDocumentProxy } from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { IndexedPage, OutlineItem } from "../types";
import { pdfDocumentParams } from "./pdfAssets";
import { indexPagesProgressively } from "./pageIndexer";
import { joinPageLines } from "./pageText";
import { openWithPassword, type AskPdfPassword, type PasswordTask } from "./pdfPassword";
import { foldText } from "./documentCorpus";
import { extractTablesFromSpans } from "./tableExtractor";
import { computePageSignals, buildIndexedPageFromRawText } from "./pageSignals";
import {
  reconstructLinesWithColumnOrder,
  type RawTextItem,
  type ReconstructedLine,
} from "./pdfColumnLayout";

export { buildIndexedPageFromRawText, reconstructLinesWithColumnOrder, type RawTextItem, type ReconstructedLine };

type PdfjsModule = typeof import("pdfjs-dist");
let pdfjsPromise: Promise<PdfjsModule> | null = null;

/** Loads pdf.js on first use, so the start screen does not download it. */
export function loadPdfjs(): Promise<PdfjsModule> {
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist").then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
      return lib;
    });
    pdfjsPromise.catch(() => {
      pdfjsPromise = null;
    });
  }
  return pdfjsPromise;
}

export async function openPdfDocument(bytes: Uint8Array, askPassword?: AskPdfPassword): Promise<PDFDocumentProxy> {
  const pdfjsLib = await loadPdfjs();
  const loadingTask = pdfjsLib.getDocument(pdfDocumentParams(bytes, import.meta.env.BASE_URL));
  return openWithPassword(loadingTask as unknown as PasswordTask<PDFDocumentProxy>, askPassword);
}

interface RawOutlineNode {
  title?: string;
  dest?: string | unknown[] | null;
  items?: RawOutlineNode[];
}

export async function resolveDestPage(
  pdf: PDFDocumentProxy,
  dest: string | unknown[] | null | undefined
): Promise<number | null> {
  if (!dest) return null;
  try {
    let explicit: unknown[] | null = null;
    if (typeof dest === "string") {
      explicit = (await pdf.getDestination(dest)) as unknown[] | null;
    } else if (Array.isArray(dest)) {
      explicit = dest;
    }
    if (!explicit || explicit.length === 0) return null;
    const ref = explicit[0];
    if (typeof ref === "number") {
      return ref + 1;
    }
    if (ref && typeof ref === "object") {
      const idx = await pdf.getPageIndex(
        ref as Parameters<PDFDocumentProxy["getPageIndex"]>[0]
      );
      return idx + 1;
    }
  } catch {
    return null;
  }
  return null;
}

export async function extractPdfOutline(pdf: PDFDocumentProxy): Promise<OutlineItem[]> {
  try {
    const raw = (await pdf.getOutline()) as RawOutlineNode[] | null;
    if (!raw || raw.length === 0) return [];

    // Flatten tree first, then resolve PDF destinations in parallel batches (10x+ faster on large books)
    const pending: { title: string; dest: RawOutlineNode["dest"]; level: number }[] = [];
    const walk = (nodes: RawOutlineNode[], level: number) => {
      for (const node of nodes) {
        if (pending.length >= 2000) return;
        const title = (node.title || "").replace(/\s+/g, " ").trim();
        if (title && node.dest) {
          pending.push({ title, dest: node.dest, level });
        }
        if (Array.isArray(node.items) && node.items.length > 0 && level < 3) {
          walk(node.items, level + 1);
        }
      }
    };
    walk(raw, 0);

    const flat: OutlineItem[] = [];
    const BATCH = 24;
    for (let i = 0; i < pending.length; i += BATCH) {
      const slice = pending.slice(i, i + BATCH);
      const resolved = await Promise.all(slice.map((item) => resolveDestPage(pdf, item.dest)));
      for (let j = 0; j < slice.length; j++) {
        const page = resolved[j];
        if (page && page >= 1 && page <= pdf.numPages) {
          flat.push({ title: slice[j].title, page, level: slice[j].level });
        }
      }
    }
    return flat;
  } catch {
    return [];
  }
}

export async function extractPdfPageLabels(pdf: PDFDocumentProxy): Promise<string[]> {
  try {
    const labels = await pdf.getPageLabels();
    if (!Array.isArray(labels) || labels.length !== pdf.numPages) return [];
    return labels.map((l, i) => (typeof l === "string" && l.trim() ? l.trim() : String(i + 1)));
  } catch {
    return [];
  }
}

// Line reconstruction & two-column reading order de-interleaving live in ./pdfColumnLayout.ts

function normalizeAscii(s: string): string {
  return foldText(s);
}

/** Lines and rotated text of one page, for the full-text export; the search index does not use it. */
export async function readPageForExport(
  pdf: PDFDocumentProxy,
  pageNumber: number
): Promise<{ lines: string[]; rotated: string[] }> {
  const page = await pdf.getPage(pageNumber);
  const content = await page.getTextContent();
  const { lines, rotatedLines } = reconstructLinesWithColumnOrder(content.items as RawTextItem[]);
  return { lines: lines.map((l) => l.text), rotated: rotatedLines };
}

export async function extractIndexedPage(
  pdf: PDFDocumentProxy,
  pageNumber: number
): Promise<IndexedPage> {
  const page = await pdf.getPage(pageNumber);
  const content = await page.getTextContent();
  const items = content.items as RawTextItem[];

  const { lines, rawSpans, fontSizes } = reconstructLinesWithColumnOrder(items);

  // Median body font size for accurate heading detection
  let medianFont = 10;
  if (fontSizes.length > 0) {
    const sorted = [...fontSizes].sort((a, b) => a - b);
    medianFont = sorted[Math.floor(sorted.length / 2)] || 10;
  }

  const headings: string[] = [];
  const captions: string[] = [];

  // "3 Results", "2.1 Setup", "Chapter 4", "Part II": the word after a number, and the label after
  // a keyword, must be capitalised; "2 the result was…" and "Part of the data…" are body text.
  const numberedHeadingRe = /^\d+(?:\.\d+){0,3}\.?\s+\p{Lu}/u;
  const keywordHeadingRe =
    /^(?:chapter|chuong|part|section|appendix|phan|muc)\s+(?:\d+(?:\.\d+)*|[A-Z]|[IVXLC]+)\.?(?:\s|:|$)/;
  const looksLikeNumberedHeading = (t: string) =>
    numberedHeadingRe.test(t) ||
    keywordHeadingRe.test(
      normalizeAscii(t.split(/\s+/)[0] || "") + t.slice((t.split(/\s+/)[0] || "").length)
    );
  const standaloneHeadingRe =
    /^(?:abstract|introduction|background|related work|methodology|methods?|architecture|experiments?|results?|evaluation|discussion|limitations?|future work|conclusions?|acknowledg?ments?|references|bibliography|appendix|summary|ket luan|tong ket|mo dau|gioi thieu|phuong phap|ket qua|tai lieu tham khao|phu luc)\b/i;
  const captionRe = /^(?:table|tab\.|figure|fig\.|algorithm|listing|bang|hinh)\s*\d+[\.:—–\-\s]/i;

  for (const line of lines) {
    const t = line.text;
    if (captionRe.test(normalizeAscii(t)) && t.length <= 260) {
      captions.push(t);
    }

    const isShort = t.length >= 3 && t.length <= 120;
    const isLargerFont = line.fontSize >= medianFont * 1.14;
    const looksNumbered = looksLikeNumberedHeading(t) && t.length <= 105;
    const looksStandalone = standaloneHeadingRe.test(normalizeAscii(t)) && t.length <= 65;

    if (isShort && (isLargerFont || looksNumbered || looksStandalone)) {
      if (!/^\d+$/.test(t)) {
        headings.push(t);
      }
    }
  }

  const text = joinPageLines(lines.map((l) => l.text));
  const tables = extractTablesFromSpans(rawSpans, pageNumber);
  const signals = computePageSignals(headings, captions, text);
  if (tables.length > signals.tableCount) {
    signals.tableCount = tables.length;
  }

  return {
    page: pageNumber,
    text,
    headings: headings.slice(0, 14),
    captions: captions.slice(0, 10),
    signals,
    ...(tables.length > 0 ? { tables } : {}),
  };
}



export async function indexPdfProgressively(
  pdf: PDFDocumentProxy,
  existingPages: IndexedPage[] | undefined,
  onProgress: (indexedCount: number, total: number, pages: IndexedPage[]) => void,
  signal: AbortSignal,
  onCheckpoint?: (pages: IndexedPage[]) => void,
  priorityPage?: number,
  extraPriorityRange?: { start: number; end: number } | Array<{ start: number; end: number }> | null
): Promise<IndexedPage[]> {
  return indexPagesProgressively(
    pdf.numPages,
    existingPages,
    (n) => extractIndexedPage(pdf, n),
    onProgress,
    signal,
    onCheckpoint,
    priorityPage,
    extraPriorityRange
  );
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
