import type { PDFDocumentProxy } from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { IndexedPage, OutlineItem, PageSignals } from "../types";
import { pdfDocumentParams } from "./pdfAssets";
import { indexPagesProgressively } from "./pageIndexer";
import { joinPageLines } from "./pageText";
import { openWithPassword, type AskPdfPassword, type PasswordTask } from "./pdfPassword";
import { foldText } from "./documentCorpus";
import { extractTablesFromSpans, type RawSpanGeometry } from "./tableExtractor";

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

interface RawTextItem {
  str?: string;
  hasEOL?: boolean;
  transform?: number[];
  fontName?: string;
  width?: number;
}

interface ReconstructedLine {
  text: string;
  fontSize: number;
  y: number;
}

function normalizeAscii(s: string): string {
  return foldText(s);
}

function computePageSignals(
  headings: string[],
  captions: string[],
  text: string
): PageSignals {
  const hNorm = headings.map(normalizeAscii).join(" \n ");
  const textNorm = normalizeAscii(text);

  const testHeadingOrStart = (re: RegExp) =>
    re.test(hNorm) || re.test(textNorm.slice(0, 650));

  const tableMatches = textNorm.match(/\b(?:table|tab\.|bang)\s*\d+/gi) || [];
  const figMatches = textNorm.match(/\b(?:figure|fig\.|hinh|diagram)\s*\d+/gi) || [];
  const captionTables = captions.filter((c) => /^(?:table|tab\.|bang)\b/i.test(normalizeAscii(c))).length;
  const captionFigs = captions.filter((c) => /^(?:figure|fig\.|hinh)\b/i.test(normalizeAscii(c))).length;

  const mathSymbols =
    (text.match(/[=∑∏∫√≈≠≤≥∈∀∃∞αβγδεθλμσπτφω]|softmax|argmax|argmin|\(\d{1,2}\)\s*$/gm) || [])
      .length;
  const citationMatches = text.match(/\[\d+(?:\s*,\s*\d+)*\]/g) || [];

  return {
    hasAbstract: testHeadingOrStart(/\b(?:abstract|tom tat)\b/),
    hasIntro: testHeadingOrStart(
      /(?:^|\b)(?:1\.?\s+)?(?:introduction|overview|mo dau|gioi thieu)\b/
    ),
    hasMethod: testHeadingOrStart(
      /\b(?:method|methodology|model architecture|architecture|approach|proposed|algorithm|framework|phuong phap|kien truc|mo hinh)\b/
    ),
    hasExperiments: testHeadingOrStart(
      /\b(?:experiment|experiments|results|evaluation|training|benchmark|ablation|thuc nghiem|ket qua|danh gia)\b/
    ),
    hasConclusion:
      /\b(?:conclusion|conclusions|concluding|final remarks|summary and conclusion|ket luan|tong ket)\b/.test(
        hNorm
      ) ||
      /(?:^|\n)\s*(?:\d+\.?\s+)?(?:conclusion|conclusions|concluding remarks|ket luan|tong ket)\b/.test(
        textNorm
      ),
    hasLimitations: testHeadingOrStart(
      /\b(?:limitation|limitations|future work|discussion|weakness|broader impact|han che|thao luan)\b/
    ),
    hasRelatedWork: testHeadingOrStart(
      /\b(?:related work|background|prior work|literature review|previous work|nghien cuu lien quan)\b/
    ),
    hasReferences:
      /\b(?:references|bibliography|works cited|tai lieu tham khao)\b/.test(hNorm) ||
      /(?:^|\n)\s*(?:\d+\.?\s+)?(?:references|bibliography|tai lieu tham khao)\b/.test(textNorm),
    hasAppendix: testHeadingOrStart(/\b(?:appendix|appendices|supplementary|phu luc)\b/),
    tableCount: Math.max(captionTables, new Set(tableMatches.map((m) => m.toLowerCase())).size),
    figureCount: Math.max(captionFigs, new Set(figMatches.map((m) => m.toLowerCase())).size),
    equationScore: mathSymbols,
    citationCount: citationMatches.length,
  };
}

export async function extractIndexedPage(
  pdf: PDFDocumentProxy,
  pageNumber: number
): Promise<IndexedPage> {
  const page = await pdf.getPage(pageNumber);
  const content = await page.getTextContent();
  const items = content.items as RawTextItem[];

  const lines: ReconstructedLine[] = [];
  const fontSizes: number[] = [];
  const rawSpans: RawSpanGeometry[] = [];

  let currentText = "";
  let currentY: number | null = null;
  let currentMaxFont = 0;
  // Where the previous piece of horizontal text ended, to tell a word split across two pieces
  // (a font change mid-word) from two words. pdf.js already emits a " " item for a real gap.
  let prevEndX: number | null = null;

  const flushLine = () => {
    const clean = currentText.replace(/[ \t]{2,}/g, " ").trim();
    if (clean) {
      lines.push({
        text: clean,
        fontSize: currentMaxFont || 10,
        y: currentY ?? 0,
      });
    }
    currentText = "";
    currentMaxFont = 0;
  };

  for (const item of items) {
    if (typeof item.str !== "string") continue;
    const tr = Array.isArray(item.transform) ? item.transform : null;
    const fontSize = tr ? Math.hypot(tr[0] || 0, tr[1] || 0) || Math.abs(tr[3] || 0) : 10;
    const y = tr ? Math.round(tr[5] || 0) : null;

    if (item.str.trim().length > 0 && fontSize > 3) {
      fontSizes.push(Math.round(fontSize * 10) / 10);
    }

    if (currentY !== null && y !== null && Math.abs(y - currentY) > 4) {
      flushLine();
      prevEndX = null;
    }

    const horizontal = tr !== null && Math.abs(tr[1] || 0) < 1e-6 && Math.abs(tr[2] || 0) < 1e-6;
    const x = horizontal ? tr![4] || 0 : null;
    if (horizontal && x !== null && y !== null && item.str.trim().length > 0) {
      rawSpans.push({
        str: item.str,
        x,
        y: tr![5] || y,
        width: typeof item.width === "number" ? item.width : 0,
        height: fontSize,
        fontSize,
      });
    }
    const touchesPrevious =
      x !== null && prevEndX !== null && Math.abs(x - prevEndX) <= Math.max(0.5, fontSize * 0.12);

    if (
      currentText &&
      item.str &&
      !currentText.endsWith(" ") &&
      !item.str.startsWith(" ") &&
      !touchesPrevious
    ) {
      currentText += " " + item.str;
    } else {
      currentText += item.str;
    }
    prevEndX = x !== null && typeof item.width === "number" && item.width > 0 ? x + item.width : null;
    if (fontSize > currentMaxFont && item.str.trim()) {
      currentMaxFont = fontSize;
    }

    if (item.hasEOL) {
      flushLine();
      prevEndX = null;
      currentY = null;
    } else if (y !== null) {
      currentY = y;
    }
  }
  flushLine();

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
  priorityPage?: number
): Promise<IndexedPage[]> {
  return indexPagesProgressively(
    pdf.numPages,
    existingPages,
    (n) => extractIndexedPage(pdf, n),
    onProgress,
    signal,
    onCheckpoint,
    priorityPage
  );
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
