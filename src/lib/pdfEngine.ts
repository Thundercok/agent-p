import * as pdfjsLib from "pdfjs-dist";
import type { PDFDocumentProxy } from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { IndexedPage, OutlineItem, PageSignals } from "../types";
import { pdfDocumentParams } from "./pdfAssets";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export async function openPdfDocument(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  const loadingTask = pdfjsLib.getDocument(pdfDocumentParams(bytes, import.meta.env.BASE_URL));
  return loadingTask.promise;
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

    const flat: OutlineItem[] = [];
    async function walk(nodes: RawOutlineNode[], level: number) {
      for (const node of nodes) {
        if (flat.length >= 2000) return;
        const title = (node.title || "").replace(/\s+/g, " ").trim();
        const page = await resolveDestPage(pdf, node.dest);
        if (title && page && page >= 1 && page <= pdf.numPages) {
          flat.push({ title, page, level });
        }
        if (Array.isArray(node.items) && node.items.length > 0 && level < 3) {
          await walk(node.items, level + 1);
        }
      }
    }
    await walk(raw, 0);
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
}

interface ReconstructedLine {
  text: string;
  fontSize: number;
  y: number;
}

function normalizeAscii(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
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

  const tableMatches = text.match(/\b(?:table|tab\.|bang)\s*\d+/gi) || [];
  const figMatches = text.match(/\b(?:figure|fig\.|hinh|diagram)\s*\d+/gi) || [];
  const captionTables = captions.filter((c) => /^(?:table|tab\.|bang)\b/i.test(c)).length;
  const captionFigs = captions.filter((c) => /^(?:figure|fig\.|hinh)\b/i.test(c)).length;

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

  let currentText = "";
  let currentY: number | null = null;
  let currentMaxFont = 0;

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
    }

    if (
      currentText &&
      item.str &&
      !currentText.endsWith(" ") &&
      !item.str.startsWith(" ")
    ) {
      currentText += " " + item.str;
    } else {
      currentText += item.str;
    }
    if (fontSize > currentMaxFont && item.str.trim()) {
      currentMaxFont = fontSize;
    }

    if (item.hasEOL) {
      flushLine();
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

  const numberedHeadingRe =
    /^(?:(?:chapter|chuong|part|section|appendix|phan|muc)\s+[\dA-Z]+(?:\.\d+)*|\d+(?:\.\d+){0,3}\.?\s+[A-ZÀ-Ỹ])/i;
  const standaloneHeadingRe =
    /^(?:abstract|introduction|background|related work|methodology|methods?|architecture|experiments?|results?|evaluation|discussion|limitations?|future work|conclusions?|acknowledg?ments?|references|bibliography|appendix|summary|ket luan|tong ket|mo dau|gioi thieu|phuong phap|ket qua|tai lieu tham khao|phu luc)\b/i;
  const captionRe = /^(?:table|tab\.|figure|fig\.|algorithm|listing|bang|hinh)\s*\d+[\.:—–\-\s]/i;

  for (const line of lines) {
    const t = line.text;
    if (captionRe.test(t) && t.length <= 260) {
      captions.push(t);
    }

    const isShort = t.length >= 3 && t.length <= 120;
    const isLargerFont = line.fontSize >= medianFont * 1.14;
    const looksNumbered = numberedHeadingRe.test(t) && t.length <= 105;
    const looksStandalone = standaloneHeadingRe.test(normalizeAscii(t)) && t.length <= 65;

    if (isShort && (isLargerFont || looksNumbered || looksStandalone)) {
      if (!/^\d+$/.test(t)) {
        headings.push(t);
      }
    }
  }

  const text = lines.map((l) => l.text).join("\n");
  const signals = computePageSignals(headings, captions, text);

  return {
    page: pageNumber,
    text,
    headings: headings.slice(0, 14),
    captions: captions.slice(0, 10),
    signals,
  };
}

export async function indexPdfProgressively(
  pdf: PDFDocumentProxy,
  existingPages: IndexedPage[] | undefined,
  onProgress: (indexedCount: number, total: number, pages: IndexedPage[]) => void,
  signal: AbortSignal,
  onCheckpoint?: (pages: IndexedPage[]) => void
): Promise<IndexedPage[]> {
  const total = pdf.numPages;

  const emptySignals: PageSignals = {
    hasAbstract: false,
    hasIntro: false,
    hasMethod: false,
    hasExperiments: false,
    hasConclusion: false,
    hasLimitations: false,
    hasRelatedWork: false,
    hasReferences: false,
    hasAppendix: false,
    tableCount: 0,
    figureCount: 0,
    equationScore: 0,
    citationCount: 0,
  };

  // Reuse any previously extracted pages (even partial checkpoints from an interrupted 1,000p book!)
  const pages: IndexedPage[] = Array.from({ length: total }, (_, i) => {
    const cached = existingPages?.[i];
    if (cached && cached.page === i + 1) return cached;
    return {
      page: i + 1,
      text: "",
      headings: [],
      captions: [],
      signals: emptySignals,
    };
  });

  const alreadyExtracted = (p: IndexedPage) =>
    p.text.length > 0 || p.headings.length > 0 || p.captions.length > 0;

  let doneCount = pages.reduce((acc, p) => acc + (alreadyExtracted(p) ? 1 : 0), 0);
  const missingPageNums: number[] = [];
  for (let p = 1; p <= total; p++) {
    if (!alreadyExtracted(pages[p - 1])) missingPageNums.push(p);
  }

  // If 95%+ already cached (some blank cover/separator pages genuinely have no text), treat as complete
  if (existingPages && existingPages.length === total && doneCount >= Math.floor(total * 0.95)) {
    onProgress(total, total, pages);
    return pages;
  }

  if (doneCount > 0) {
    onProgress(doneCount, total, pages);
  }

  const BATCH_SIZE = 12;
  let lastCheckpoint = doneCount;

  for (let idx = 0; idx < missingPageNums.length; idx += BATCH_SIZE) {
    if (signal.aborted) return pages;
    const slice = missingPageNums.slice(idx, idx + BATCH_SIZE);
    const batch: Promise<void>[] = slice.map((p) =>
      extractIndexedPage(pdf, p)
        .then((indexed) => {
          pages[p - 1] = indexed;
        })
        .catch(() => {
          // keep empty placeholder on broken page
        })
    );
    await Promise.all(batch);
    if (signal.aborted) return pages;
    doneCount = Math.min(total, doneCount + slice.length);
    onProgress(doneCount, total, pages);

    if (onCheckpoint && doneCount - lastCheckpoint >= 120) {
      lastCheckpoint = doneCount;
      onCheckpoint([...pages]);
    }

    await new Promise((r) => setTimeout(r, 0));
  }

  onProgress(total, total, pages);
  return pages;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
