import type { IndexedPage } from "../types";

export const SEARCH_INDEX_SCHEMA_VERSION = 2;
export const DEFAULT_SEARCH_INDEX_MAX_BYTES = 50 * 1024 * 1024; // 50 MB soft LRU cap

export type LibrarySearchFilter = "all" | "tables" | "equations";

/** Per-page bitflags inside `PersistedSearchIndex.pageFlags`. */
export const PAGE_FLAG_TABLE = 1;
export const PAGE_FLAG_EQUATION = 2;
export const PAGE_FLAG_CAPTION = 4;

const NON_ASCII_RE = /[^\x00-\x7f]/;
const ASCII_SPLIT_RE = /[^a-z0-9]+/;
const UNICODE_SPLIT_RE = /[^a-z0-9\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/u;

const PURE_SHORT_NUM_RE = /^\d{1,3}$/;

const EQ_LABEL_RE = /\b(?:eq(?:uation|\.)?|eqn\.?)\s*\(?(\d{1,3}[a-z]?)\)?/gi;
const TAB_LABEL_RE = /\b(?:table|tab\.|bang)\s*(\d{1,3}[a-z]?)\b/gi;
const MATH_TOKEN_RE =
  /\b(?:softmax|argmax|argmin|sigmoid|tanh|relu|gelu|swish|silu|rmsnorm|layernorm|cross-entropy|perplexity|kl|mle|map|svd|pca|sin|cos|log|exp|sqrt|norm|gradient|jacobian|hessian|eigenvalue|eigenvector|derivative|integral|theorem|lemma|corollary|proof)\b/gi;

const STOP_WORDS = new Set([
  // 2-letter English & Vietnamese function words
  "an", "as", "at", "be", "by", "do", "go", "he", "if", "in", "is", "it", "me", "my",
  "no", "of", "on", "or", "so", "to", "up", "us", "we",
  "la", "va", "co", "de", "ma", "ra", "se", "ta", "tu", "vi", "da", "di", "em",
  // Common 3+ letter English & Vietnamese function words
  "the", "and", "for", "that", "this", "with", "from", "are", "was", "were", "have", "has",
  "had", "not", "but", "can", "will", "would", "could", "should", "may", "might", "must",
  "into", "onto", "over", "under", "about", "been", "being", "their", "there", "these",
  "those", "then", "than", "them", "they", "which", "when", "where", "what", "who", "how",
  "why", "also", "only", "such", "some", "more", "most", "very", "just", "cua", "trong",
  "cho", "nhung", "nhu", "khi", "thi", "den", "mot", "cac", "vao", "nay", "voi", "khong",
  "duoc", "nhieu", "hon", "theo",
]);

/** Fast accent-folding normalizer kept local so this module stays tiny and worker-safe. */
export function foldIndexTerm(str: string): string {
  if (!NON_ASCII_RE.test(str)) return str.toLowerCase();
  return str
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase();
}

/**
 * Compact per-book BM25 + positional + structure-aware index persisted in IndexedDB (`search_index_v1`).
 * - `postings`: term -> interleaved `[pageNumber, tf, ...]`
 * - `positions`: selective rare/medium term -> delta-encoded `[pageNumber, count, p0, d1, d2, ...]`
 *   for exact phrase & arbitrary-gap proximity scoring without storing raw PDF text.
 * - `pageFlags`: bitmask per 1-based page (`PAGE_FLAG_TABLE | PAGE_FLAG_EQUATION | PAGE_FLAG_CAPTION`)
 * - `tableCounts` / `eqScores`: per-page structure counts for filtering & ranking boosts.
 */
export interface PersistedSearchIndex {
  id: string;
  schemaVersion: number;
  fileName: string;
  pageCount: number;
  avgDocLen: number;
  /** Token length per 1-based page (`pageLens[page - 1]`). */
  pageLens: number[];
  /** Folded term -> interleaved `[pageNumber, tf, ...]`. */
  postings: Record<string, number[]>;
  /** Selective delta-encoded positions: term -> `[page, count, p0, d1, ...]`. */
  positions?: Record<string, number[]>;
  /** Bitmask per 1-based page (`PAGE_FLAG_*`). */
  pageFlags?: number[];
  /** Extracted/detected table count per 1-based page. */
  tableCounts?: number[];
  /** Equation density score per 1-based page. */
  eqScores?: number[];
  /** Short clean snippet per 1-based page for library-wide results without reading PDF bytes. */
  snippets: string[];
  /** Approximate retained byte size used for LRU eviction. */
  byteSize: number;
  lastAccessedAt: number;
  updatedAt: number;
}

export interface LibraryPageHit {
  page: number;
  score: number;
  snippet: string;
  matchedTerms: number;
  hasTable: boolean;
  hasEquation: boolean;
  tableCount: number;
  eqScore: number;
  phraseMatch: boolean;
}

export interface LibraryBookSearchResult {
  id: string;
  fileName: string;
  pageCount: number;
  totalHits: number;
  topScore: number;
  hits: LibraryPageHit[];
}

export function tokenizeForSearchIndex(text: string): string[] {
  if (!text) return [];
  const folded = foldIndexTerm(text);
  const raw = folded.split(NON_ASCII_RE.test(folded) ? UNICODE_SPLIT_RE : ASCII_SPLIT_RE);
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const w = raw[i];
    if (!w) continue;
    // Keep CJK single chars and meaningful >= 2-char tokens; skip pure 1-3 digit noise
    if (w.length < 2 && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(w)) {
      continue;
    }
    if (w.length > 40 || PURE_SHORT_NUM_RE.test(w) || STOP_WORDS.has(w)) continue;
    out.push(w);
  }
  return out;
}

function makePageSnippet(page: IndexedPage, maxLen = 220): string {
  const heading = page.headings?.[0]?.trim();
  const body = (page.text || "").replace(/\s+/g, " ").trim();
  const combined = heading && body && !body.startsWith(heading) ? `${heading} — ${body}` : body || heading || "";
  if (combined.length <= maxLen) return combined;
  return combined.slice(0, maxLen - 1).trimEnd() + "…";
}

function extractStructureTokens(page: IndexedPage): {
  headerTokens: string[];
  cellTokens: string[];
  specialTokens: string[];
  tableCount: number;
  eqScore: number;
  flags: number;
} {
  const headerTokens: string[] = [];
  const cellTokens: string[] = [];
  const specialTokens: string[] = [];

  const tables = page.tables || [];
  if (tables.length > 0) {
    for (let t = 0; t < tables.length; t++) {
      const tbl = tables[t];
      if (tbl.headers?.length) {
        const toks = tokenizeForSearchIndex(tbl.headers.join(" "));
        for (let k = 0; k < toks.length; k++) headerTokens.push(toks[k]);
      }
      if (tbl.rows?.length) {
        // Cap cells indexed per table so massive 50-row tables stay compact & fast
        const rowLimit = Math.min(tbl.rows.length, 32);
        for (let r = 0; r < rowLimit; r++) {
          const row = tbl.rows[r];
          if (!row?.length) continue;
          const toks = tokenizeForSearchIndex(row.join(" "));
          for (let k = 0; k < toks.length; k++) cellTokens.push(toks[k]);
        }
      }
      if (tbl.caption) {
        const toks = tokenizeForSearchIndex(tbl.caption);
        for (let k = 0; k < toks.length; k++) headerTokens.push(toks[k]);
      }
    }
  }

  const text = page.text || "";
  let m: RegExpExecArray | null;
  EQ_LABEL_RE.lastIndex = 0;
  let eqLabelCount = 0;
  while ((m = EQ_LABEL_RE.exec(text)) !== null) {
    specialTokens.push(`eq${m[1].toLowerCase()}`);
    eqLabelCount++;
  }
  TAB_LABEL_RE.lastIndex = 0;
  while ((m = TAB_LABEL_RE.exec(text)) !== null) {
    specialTokens.push(`table${m[1].toLowerCase()}`);
  }
  MATH_TOKEN_RE.lastIndex = 0;
  let mathHitCount = 0;
  while ((m = MATH_TOKEN_RE.exec(text)) !== null) {
    const tok = m[0].toLowerCase().replace(/[^a-z0-9]/g, "");
    if (tok.length >= 2) {
      specialTokens.push(tok);
      mathHitCount++;
    }
  }

  const tableCount = Math.max(tables.length, page.signals?.tableCount ?? 0);
  const eqScore = Math.max(
    page.signals?.equationScore ?? 0,
    eqLabelCount > 0 ? eqLabelCount * 2 : 0,
    mathHitCount >= 3 ? mathHitCount : 0
  );
  let flags = 0;
  if (tableCount > 0) flags |= PAGE_FLAG_TABLE;
  if (eqScore >= 2) flags |= PAGE_FLAG_EQUATION;
  if ((page.captions?.length ?? 0) > 0) flags |= PAGE_FLAG_CAPTION;

  return { headerTokens, cellTokens, specialTokens, tableCount, eqScore, flags };
}

/**
 * Calibrated estimate of IndexedDB / JSON footprint (~1x real serialized size measured on
 * 15–154 page arXiv PDFs).
 */
export function estimateSearchIndexBytes(
  index: Pick<
    PersistedSearchIndex,
    "postings" | "positions" | "snippets" | "pageLens" | "fileName" | "pageFlags" | "tableCounts" | "eqScores"
  >
): number {
  let bytes =
    112 +
    index.fileName.length +
    index.pageLens.length * 4 +
    (index.pageFlags?.length ?? 0) * 2 +
    (index.tableCounts?.length ?? 0) * 2 +
    (index.eqScores?.length ?? 0) * 2.5;
  for (const [term, list] of Object.entries(index.postings)) {
    bytes += term.length + list.length * 2.6 + 7;
  }
  if (index.positions) {
    for (const [term, list] of Object.entries(index.positions)) {
      bytes += term.length + list.length * 2.6 + 7;
    }
  }
  for (let i = 0; i < index.snippets.length; i++) {
    bytes += (index.snippets[i]?.length ?? 0) + 4;
  }
  return Math.round(bytes);
}

const MAX_POSTING_TERMS = 45_000;
const MAX_POS_PER_TERM_PAGE = 5;
const MAX_POSITION_TERMS = 20_000;

/**
 * Builds a compact, serializable BM25 + positional + table/equation index from `IndexedPage[]`.
 * Works identically inside a Web Worker or on the main thread.
 */
export function buildPersistedSearchIndex(
  id: string,
  fileName: string,
  pages: IndexedPage[],
  now: number = Date.now()
): PersistedSearchIndex {
  const pageCount = pages.length;
  const pageLens = new Array<number>(pageCount).fill(0);
  const pageFlags = new Array<number>(pageCount).fill(0);
  const tableCounts = new Array<number>(pageCount).fill(0);
  const eqScores = new Array<number>(pageCount).fill(0);
  const snippets = new Array<string>(pageCount).fill("");
  const postingMap = new Map<string, number[]>();
  const rawPositions = new Map<string, number[]>();
  let totalTokens = 0;

  for (let i = 0; i < pageCount; i++) {
    const p = pages[i];
    if (!p) continue;
    const pageNum = p.page || i + 1;
    snippets[i] = makePageSnippet(p);

    const headingText = (p.headings || []).join(" ");
    const captionText = (p.captions || []).join(" ");
    const tokens = tokenizeForSearchIndex(p.text || "");
    const headingTokens = tokenizeForSearchIndex(headingText);
    const captionTokens = tokenizeForSearchIndex(captionText);
    const struct = extractStructureTokens(p);

    pageFlags[i] = struct.flags;
    tableCounts[i] = struct.tableCount;
    eqScores[i] = struct.eqScore;

    const counts = new Map<string, number>();
    const pagePos = new Map<string, number[]>();

    for (let t = 0; t < tokens.length; t++) {
      const w = tokens[t];
      counts.set(w, (counts.get(w) || 0) + 1);
      let posArr = pagePos.get(w);
      if (!posArr) {
        posArr = [t];
        pagePos.set(w, posArr);
      } else if (posArr.length < MAX_POS_PER_TERM_PAGE) {
        posArr.push(t);
      }
    }
    // Strong BM25 boosts baked into integer tf for headings, table headers, captions & equations
    for (let t = 0; t < headingTokens.length; t++) {
      const w = headingTokens[t];
      counts.set(w, (counts.get(w) || 0) + 2);
    }
    for (let t = 0; t < struct.headerTokens.length; t++) {
      const w = struct.headerTokens[t];
      counts.set(w, (counts.get(w) || 0) + 3);
    }
    for (let t = 0; t < captionTokens.length; t++) {
      const w = captionTokens[t];
      counts.set(w, (counts.get(w) || 0) + 1);
    }
    for (let t = 0; t < struct.cellTokens.length; t++) {
      const w = struct.cellTokens[t];
      counts.set(w, (counts.get(w) || 0) + 1);
    }
    for (let t = 0; t < struct.specialTokens.length; t++) {
      const w = struct.specialTokens[t];
      counts.set(w, (counts.get(w) || 0) + 1);
    }

    const docLen =
      tokens.length +
      headingTokens.length +
      captionTokens.length +
      struct.headerTokens.length;
    pageLens[i] = docLen;
    totalTokens += docLen;

    for (const [term, tf] of counts) {
      let arr = postingMap.get(term);
      if (!arr) {
        if (postingMap.size >= MAX_POSTING_TERMS) continue;
        arr = [];
        postingMap.set(term, arr);
      }
      arr.push(pageNum, tf);
    }

    for (const [term, posList] of pagePos) {
      let arr = rawPositions.get(term);
      if (!arr) {
        if (rawPositions.size >= MAX_POSITION_TERMS) continue;
        arr = [];
        rawPositions.set(term, arr);
      }
      // Delta-encode positions per page: [pageNum, count, p0, p1-p0, p2-p1, ...]
      arr.push(pageNum, posList.length, posList[0]);
      for (let k = 1; k < posList.length; k++) {
        arr.push(posList[k] - posList[k - 1]);
      }
    }
  }

  const postings: Record<string, number[]> = Object.create(null) as Record<string, number[]>;
  for (const [term, arr] of postingMap) {
    postings[term] = arr;
  }

  // Keep positions only for selective terms (df <= 45% of pages) to preserve ultra-compact size
  // while enabling exact phrase & proximity ranking on distinctive query terms.
  const maxPosDf = Math.max(4, Math.ceil(pageCount * 0.45));
  const positions: Record<string, number[]> = Object.create(null) as Record<string, number[]>;
  for (const [term, posArr] of rawPositions) {
    const pArr = postingMap.get(term);
    const df = pArr ? pArr.length / 2 : 0;
    if (df >= 1 && df <= maxPosDf) {
      positions[term] = posArr;
    }
  }

  const avgDocLen = pageCount > 0 ? Math.max(1, totalTokens / pageCount) : 1;
  const draft: PersistedSearchIndex = {
    id,
    schemaVersion: SEARCH_INDEX_SCHEMA_VERSION,
    fileName,
    pageCount,
    avgDocLen,
    pageLens,
    postings,
    positions,
    pageFlags,
    tableCounts,
    eqScores,
    snippets,
    byteSize: 0,
    lastAccessedAt: now,
    updatedAt: now,
  };
  draft.byteSize = estimateSearchIndexBytes(draft);
  return draft;
}

/** Decodes delta-encoded positions for a term into `Map<pageNum, number[]>`. */
function decodePositionsForPages(
  encoded: number[] | undefined,
  allowedPages: Set<number>
): Map<number, number[]> | null {
  if (!encoded || encoded.length === 0) return null;
  const out = new Map<number, number[]>();
  let idx = 0;
  while (idx + 1 < encoded.length) {
    const pageNum = encoded[idx++];
    const count = encoded[idx++];
    if (idx + count > encoded.length) break;
    if (allowedPages.has(pageNum)) {
      const list = new Array<number>(count);
      let acc = 0;
      for (let k = 0; k < count; k++) {
        acc += encoded[idx + k];
        list[k] = acc;
      }
      out.set(pageNum, list);
    }
    idx += count;
  }
  return out.size > 0 ? out : null;
}

/** Computes phrase / proximity boost for consecutive query terms on a single page. */
function computeProximityBoost(
  querySeq: string[],
  pageNum: number,
  decodedByTerm: Map<string, Map<number, number[]>>
): { boost: number; isExactPhrase: boolean } {
  if (querySeq.length < 2) return { boost: 0, isExactPhrase: false };

  let exactPairs = 0;
  let nearPairs = 0;
  let orderedPairs = 0;
  let checkedPairs = 0;

  for (let i = 0; i < querySeq.length - 1; i++) {
    const mapA = decodedByTerm.get(querySeq[i]);
    const mapB = decodedByTerm.get(querySeq[i + 1]);
    if (!mapA || !mapB) continue;
    const posA = mapA.get(pageNum);
    const posB = mapB.get(pageNum);
    if (!posA || !posB) continue;
    checkedPairs++;

    let bestGap = Infinity;
    let bestSigned = Infinity;
    for (let a = 0; a < posA.length; a++) {
      for (let b = 0; b < posB.length; b++) {
        const diff = posB[b] - posA[a];
        const gap = Math.abs(diff);
        if (gap > 0 && gap < bestGap) {
          bestGap = gap;
          bestSigned = diff;
        }
      }
    }
    if (bestSigned === 1) exactPairs++;
    else if (bestSigned === 2 || bestSigned === 3) {
      orderedPairs++;
      nearPairs++;
    } else if (bestGap <= 6) {
      nearPairs++;
    }
  }

  if (checkedPairs === 0) return { boost: 0, isExactPhrase: false };
  const isExactPhrase = exactPairs > 0 && exactPairs === checkedPairs;
  const boost =
    exactPairs * 0.42 +
    orderedPairs * 0.16 +
    Math.max(0, nearPairs - orderedPairs) * 0.08 +
    (isExactPhrase && querySeq.length >= 2 ? 0.35 : 0);
  return { boost, isExactPhrase };
}

/**
 * Scores a single persisted index using BM25 (k1 = 1.2, b = 0.75) + phrase/proximity boost +
 * optional table/equation structural filtering without hydrating PDF bytes.
 */
export function scorePersistedSearchIndex(
  index: PersistedSearchIndex,
  query: string,
  maxHitsPerBook = 5,
  filter: LibrarySearchFilter = "all"
): LibraryBookSearchResult | null {
  const querySeq = tokenizeForSearchIndex(query);
  const uniqueTerms = Array.from(new Set(querySeq));
  if (uniqueTerms.length === 0 || index.pageCount === 0) return null;

  // Also honor quoted exact phrase check against cached snippets as a backup for high-DF terms
  const quoteMatch = query.match(/["“”]([^"“”]{2,80})["“”]/);
  const quotedFold = quoteMatch ? foldIndexTerm(quoteMatch[1]).replace(/\s+/g, " ").trim() : "";

  const k1 = 1.2;
  const b = 0.75;
  const N = index.pageCount;
  const avgdl = Math.max(1, index.avgDocLen);
  const qFold = foldIndexTerm(query);
  const wantsTable = filter === "tables" || /\b(?:table|tab\.?|benchmark|comparison|bang)\b/.test(qFold);
  const wantsEquation =
    filter === "equations" || /\b(?:equation|formula|derivation|proof|theorem|cong thuc|phuong trinh)\b/.test(qFold);

  const pageScores = new Map<number, number>();
  const pageMatches = new Map<number, number>();

  for (let i = 0; i < uniqueTerms.length; i++) {
    const term = uniqueTerms[i];
    const list = index.postings[term];
    if (!list || list.length === 0) continue;

    const df = list.length / 2;
    const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));

    for (let j = 0; j < list.length; j += 2) {
      const pageNum = list[j];
      const flags = index.pageFlags?.[pageNum - 1] ?? 0;
      if (filter === "tables" && (flags & PAGE_FLAG_TABLE) === 0) continue;
      if (filter === "equations" && (flags & PAGE_FLAG_EQUATION) === 0) continue;

      const tf = list[j + 1];
      const dl = index.pageLens[pageNum - 1] || avgdl;
      const denom = tf + k1 * (1 - b + b * (dl / avgdl));
      const gain = idf * ((tf * (k1 + 1)) / Math.max(0.001, denom));
      pageScores.set(pageNum, (pageScores.get(pageNum) || 0) + gain);
      pageMatches.set(pageNum, (pageMatches.get(pageNum) || 0) + 1);
    }
  }

  if (pageScores.size === 0) return null;

  // Decode positions only for multi-term queries and only for matched candidate pages
  const decodedByTerm = new Map<string, Map<number, number[]>>();
  if (querySeq.length >= 2 && index.positions) {
    const candidatePages = new Set<number>();
    for (const [p, cnt] of pageMatches) {
      if (cnt >= 2) candidatePages.add(p);
    }
    if (candidatePages.size > 0) {
      for (let i = 0; i < uniqueTerms.length; i++) {
        const t = uniqueTerms[i];
        const decoded = decodePositionsForPages(index.positions[t], candidatePages);
        if (decoded) decodedByTerm.set(t, decoded);
      }
    }
  }

  const ranked: LibraryPageHit[] = [];
  for (const [page, baseScore] of pageScores) {
    const idx = page - 1;
    const matchedTerms = pageMatches.get(page) || 1;
    const flags = index.pageFlags?.[idx] ?? 0;
    const tableCount = index.tableCounts?.[idx] ?? 0;
    const eqScore = index.eqScores?.[idx] ?? 0;
    const hasTable = (flags & PAGE_FLAG_TABLE) !== 0;
    const hasEquation = (flags & PAGE_FLAG_EQUATION) !== 0;
    const snippet = index.snippets[idx] || "";

    const coverageBoost = 1 + (matchedTerms / uniqueTerms.length) * 0.45;
    let proxBoost = 0;
    let isExactPhrase = false;
    if (matchedTerms >= 2 && decodedByTerm.size >= 2) {
      const prox = computeProximityBoost(querySeq, page, decodedByTerm);
      proxBoost = prox.boost;
      isExactPhrase = prox.isExactPhrase;
    }

    let quoteBoost = 0;
    if (quotedFold && snippet && foldIndexTerm(snippet).includes(quotedFold)) {
      quoteBoost = 0.6;
      isExactPhrase = true;
    }

    let structBoost = 0;
    if (wantsTable && hasTable) structBoost += Math.min(0.35, 0.14 + tableCount * 0.06);
    if (wantsEquation && hasEquation) structBoost += Math.min(0.35, 0.14 + Math.min(eqScore, 20) * 0.01);

    const totalScore = baseScore * coverageBoost * (1 + proxBoost + quoteBoost + structBoost);
    ranked.push({
      page,
      score: Math.round(totalScore * 1000) / 1000,
      snippet,
      matchedTerms,
      hasTable,
      hasEquation,
      tableCount,
      eqScore,
      phraseMatch: isExactPhrase,
    });
  }

  ranked.sort((a, b) => b.score - a.score || a.page - b.page);
  return {
    id: index.id,
    fileName: index.fileName,
    pageCount: index.pageCount,
    totalHits: ranked.length,
    topScore: ranked[0]?.score ?? 0,
    hits: ranked.slice(0, maxHitsPerBook),
  };
}

/**
 * Searches across all persisted book indexes and returns books ranked by strongest match,
 * optionally applying phrase/proximity boosts, cross-lingual expansion terms, and table/equation filters.
 */
export function searchAcrossLibraryIndexes(
  indexes: PersistedSearchIndex[],
  query: string,
  options?: {
    maxBooks?: number;
    maxHitsPerBook?: number;
    filter?: LibrarySearchFilter;
    extraTerms?: string[];
  }
): LibraryBookSearchResult[] {
  const maxBooks = options?.maxBooks ?? 20;
  const maxHitsPerBook = options?.maxHitsPerBook ?? 4;
  const filter = options?.filter ?? "all";
  const effectiveQuery =
    options?.extraTerms && options.extraTerms.length > 0
      ? `${query} ${options.extraTerms.slice(0, 6).join(" ")}`
      : query;
  const results: LibraryBookSearchResult[] = [];

  for (let i = 0; i < indexes.length; i++) {
    const res = scorePersistedSearchIndex(indexes[i], effectiveQuery, maxHitsPerBook, filter);
    if (res) results.push(res);
  }

  results.sort((a, b) => b.topScore - a.topScore || b.totalHits - a.totalHits);
  return results.slice(0, maxBooks);
}

/**
 * Extracts lightweight BM25 lookup score map for a single opened book from its persisted index.
 * Gives instant 0 ms ranking on reopen before `page_index_v2` finishes tokenizing.
 */
export function rankPagesFromPersistedIndex(
  index: PersistedSearchIndex,
  query: string,
  filter: LibrarySearchFilter = "all"
): Array<{ page: number; score: number }> {
  const res = scorePersistedSearchIndex(index, query, index.pageCount, filter);
  if (!res) return [];
  return res.hits.map((h) => ({ page: h.page, score: h.score }));
}
