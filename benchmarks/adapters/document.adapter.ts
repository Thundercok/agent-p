import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
// @ts-ignore pdfjs legacy node entry
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import type { IndexedPage, OutlineItem, PageSignals } from "../../src/types";
import {
  extractIndexedPage,
  extractPdfOutline,
  extractPdfPageLabels,
} from "../../src/lib/pdfEngine";
import {
  BENCHMARK_DOCS,
  CACHE_DIR,
  PDF_DIR,
  computeSourceTreeSha256,
  sha256File,
  type BenchmarkDocSpec,
} from "../config/benchmark.config";

export interface LoadedBenchmarkDocument {
  spec: BenchmarkDocSpec;
  pdfPath: string;
  pdfBytes: number;
  pdfSha256: string;
  pageCount: number;
  pages: IndexedPage[];
  outline: OutlineItem[];
  pageLabels: string[];
  ingestMs: number;
  fromCache: boolean;
  stats: {
    totalChars: number;
    avgCharsPerPage: number;
    headingCount: number;
    captionCount: number;
    tableCount: number;
    pagesWithTables: number;
    pagesWithEquations: number;
    emptyPages: number;
    outlineCount: number;
  };
}

const EMPTY_SIGNALS: PageSignals = {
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

/**
 * Produces a structure-stripped view of a document's IndexedPage[] for controlled ablation
 * (removing headings, captions, PageSignals, and extracted native tables while preserving
 * identical raw page text so lexical/semantic deltas isolate document structure strictly).
 */
export function stripDocumentStructure(pages: IndexedPage[]): IndexedPage[] {
  return pages.map((p) => ({
    page: p.page,
    text: p.text,
    headings: [],
    captions: [],
    signals: { ...EMPTY_SIGNALS },
    extracted: p.extracted,
  }));
}

function computeDocStats(pages: IndexedPage[], outline: OutlineItem[]) {
  let totalChars = 0;
  let headingCount = 0;
  let captionCount = 0;
  let tableCount = 0;
  let pagesWithTables = 0;
  let pagesWithEquations = 0;
  let emptyPages = 0;
  for (const p of pages) {
    const len = p.text.trim().length;
    totalChars += len;
    if (len < 30) emptyPages++;
    headingCount += p.headings.length;
    captionCount += p.captions.length;
    const tc = p.tables?.length ?? 0;
    tableCount += tc;
    if (tc > 0) pagesWithTables++;
    if (p.signals.equationScore >= 4) pagesWithEquations++;
  }
  return {
    totalChars,
    avgCharsPerPage: pages.length > 0 ? Math.round(totalChars / pages.length) : 0,
    headingCount,
    captionCount,
    tableCount,
    pagesWithTables,
    pagesWithEquations,
    emptyPages,
    outlineCount: outline.length,
  };
}

interface CachedExtraction {
  /** `computeSourceTreeSha256()` of the src/lib + src/workers tree that produced these pages. */
  extractorTreeSha256?: string;
  pages: IndexedPage[];
  outline: OutlineItem[];
  pageLabels: string[];
  ingestMs: number;
}

/**
 * A cached extraction is reused only when the extraction code that wrote it is the code
 * in this checkout; otherwise the benchmark would score an older pdfEngine's text.
 */
export function isCacheFromCurrentExtractor(
  cached: Pick<CachedExtraction, "extractorTreeSha256">,
  currentTreeSha256: string
): boolean {
  return cached.extractorTreeSha256 === currentTreeSha256;
}

let currentTreeSha: string | null = null;
function currentExtractorTreeSha256(): string {
  currentTreeSha ??= computeSourceTreeSha256();
  return currentTreeSha;
}

export async function loadBenchmarkDocument(
  spec: BenchmarkDocSpec,
  options: { useCache?: boolean; forceReextract?: boolean; cacheDir?: string } = {}
): Promise<LoadedBenchmarkDocument> {
  const useCache = options.useCache ?? true;
  const cacheDir = options.cacheDir ?? CACHE_DIR;
  const pdfPath = path.join(PDF_DIR, `${spec.id}.pdf`);
  if (!existsSync(pdfPath)) {
    throw new Error(`Missing benchmark PDF: ${pdfPath}`);
  }
  const pdfBuf = readFileSync(pdfPath);
  const pdfSha256 = sha256File(pdfPath);
  mkdirSync(cacheDir, { recursive: true });
  const cacheFile = path.join(cacheDir, `${spec.id}.${pdfSha256.slice(0, 12)}.json`);
  const extractorTreeSha256 = currentExtractorTreeSha256();

  const cached =
    useCache && !options.forceReextract && existsSync(cacheFile)
      ? (JSON.parse(readFileSync(cacheFile, "utf8")) as CachedExtraction)
      : null;
  if (cached && isCacheFromCurrentExtractor(cached, extractorTreeSha256)) {
    return {
      spec,
      pdfPath,
      pdfBytes: pdfBuf.length,
      pdfSha256,
      pageCount: cached.pages.length,
      pages: cached.pages,
      outline: cached.outline,
      pageLabels: cached.pageLabels,
      ingestMs: cached.ingestMs,
      fromCache: true,
      stats: computeDocStats(cached.pages, cached.outline),
    };
  }

  const t0 = performance.now();
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(pdfBuf),
    useSystemFonts: true,
    verbosity: 0,
  });
  const doc = await loadingTask.promise;
  const pages: IndexedPage[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const extracted = await extractIndexedPage(doc as never, p);
    pages.push({ ...extracted, extracted: true });
  }
  const outline = await extractPdfOutline(doc as never);
  const pageLabels = await extractPdfPageLabels(doc as never);
  const ingestMs = performance.now() - t0;
  await doc.destroy();

  if (useCache) {
    writeFileSync(
      cacheFile,
      JSON.stringify({ extractorTreeSha256, pages, outline, pageLabels, ingestMs }),
      "utf8"
    );
  }

  return {
    spec,
    pdfPath,
    pdfBytes: pdfBuf.length,
    pdfSha256,
    pageCount: pages.length,
    pages,
    outline,
    pageLabels,
    ingestMs,
    fromCache: false,
    stats: computeDocStats(pages, outline),
  };
}

export async function loadAllBenchmarkDocuments(
  docIds?: string[],
  options: { useCache?: boolean; forceReextract?: boolean; cacheDir?: string } = {}
): Promise<Map<string, LoadedBenchmarkDocument>> {
  const wanted = docIds ? new Set(docIds) : null;
  const map = new Map<string, LoadedBenchmarkDocument>();
  for (const spec of BENCHMARK_DOCS) {
    if (wanted && !wanted.has(spec.id)) continue;
    const loaded = await loadBenchmarkDocument(spec, options);
    map.set(spec.id, loaded);
  }
  return map;
}
