import type {
  ConceptItem,
  DocumentLandmark,
  DocumentMap,
  IndexedPage,
  OutlineItem,
  PageVectorEntry,
  RelatedPageItem,
} from "../types";
import { sectionTitleForPage } from "./extractiveAnswer";
import { foldText, getPageProfile } from "./documentCorpus";

/**
 * Document-Level Intelligence Engine (100% local, zero API keys, <5ms incremental updates):
 *
 *  1. `extractDocumentMap`: Mines the whole book for recurring Key Concepts (multi-page high-IDF
 *     terms) and Structural Landmarks (Definitions, Theorems/Lemmas/Proofs, Worked Examples,
 *     Tables & Figures) using cached per-page profiles and incremental snapshot caching.
 *  2. `findRelatedPages`: Discovers non-adjacent pages across the entire book that are
 *     conceptually connected to the current page (blending page TF-IDF cosine + optional
 *     `potion-base-2M` embeddings), with cached page vector maps and LRU result caching.
 *  3. `buildSmartSuggestions`: Generates 4 tailored, non-Ctrl+F starter questions derived from
 *     THIS open PDF (conclusion, concept definitions, comparisons, theorems/visuals).
 */

function fold(str: string): string {
  return foldText(str);
}

const COMMON_WORDS = new Set([
  "the", "and", "for", "that", "this", "with", "from", "are", "was", "were", "have", "has",
  "had", "not", "but", "can", "will", "would", "could", "should", "may", "might", "must",
  "all", "any", "each", "some", "such", "than", "then", "them", "they", "their", "there",
  "these", "those", "into", "onto", "over", "under", "between", "through", "during", "before",
  "after", "above", "below", "about", "against", "within", "without", "because", "while",
  "where", "which", "when", "what", "who", "whom", "whose", "how", "why", "also", "only",
  "other", "more", "most", "much", "many", "very", "just", "even", "still", "both", "either",
  "neither", "first", "second", "third", "next", "last", "same", "different", "new", "one",
  "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "using", "used",
  "use", "uses", "make", "makes", "made", "show", "shows", "shown", "given", "give", "gives",
  "see", "seen", "note", "let", "thus", "hence", "therefore", "however", "since", "well",
  "part", "page", "section", "chapter", "figure", "table", "theorem", "lemma", "proof",
  "definition", "example", "problem", "exercise", "case", "form", "set", "value", "values",
  "number", "numbers", "result", "results", "following", "called", "known", "does", "done",
  "being", "been", "here", "every", "another", "consider", "suppose", "assume", "find",
  "true", "false", "equal", "equals", "left", "right",
  // Vietnamese common function words
  "cua", "trong", "cho", "nhung", "nhu", "khi", "thi", "den", "mot", "cac", "vao", "nay",
  "kia", "voi", "khong", "duoc", "nhieu", "hon", "cung", "nhau", "theo", "bang", "hinh",
  "trang", "chuong", "phan", "bai", "sach", "tai", "lieu", "tuy", "nhien", "neu",
]);

interface TfidfPageProfile {
  page: number;
  weights: Map<string, number>;
  norm: number;
}

interface TfidfBucket {
  slots: (IndexedPage | undefined)[];
  nonEmptyCount: number;
  df: Map<string, number>;
  rawFreqs: Map<number, Map<string, number>>;
  profiles: Map<number, TfidfPageProfile>;
  dirty: boolean;
}

const MAX_BOOK_BUCKETS = 4;
const tfidfBuckets: TfidfBucket[] = [];

function findMatchingBucket<T extends { slots: (IndexedPage | undefined)[] }>(
  buckets: T[],
  pages: IndexedPage[]
): T | null {
  const len = pages.length;
  if (len === 0) return null;
  let anchorIdx = -1;
  for (let i = 0; i < len; i++) {
    if (pages[i] && pages[i].text.length > 0) {
      anchorIdx = i;
      break;
    }
  }
  for (let b = 0; b < buckets.length; b++) {
    const cand = buckets[b];
    if (cand.slots.length !== len) continue;
    if (anchorIdx === -1) {
      if (cand.slots[0] === pages[0]) return cand;
    } else if (cand.slots[anchorIdx] === pages[anchorIdx]) {
      return cand;
    }
  }
  return null;
}

function touchBucket<T>(buckets: T[], bucket: T): void {
  const idx = buckets.indexOf(bucket);
  if (idx > 0) {
    buckets.splice(idx, 1);
    buckets.unshift(bucket);
  } else if (idx === -1) {
    buckets.unshift(bucket);
    if (buckets.length > MAX_BOOK_BUCKETS) buckets.pop();
  }
}

function getBookTfidf(pages: IndexedPage[]): TfidfBucket {
  let bucket = findMatchingBucket(tfidfBuckets, pages);
  if (!bucket) {
    bucket = {
      slots: new Array<IndexedPage | undefined>(pages.length),
      nonEmptyCount: 0,
      df: new Map(),
      rawFreqs: new Map(),
      profiles: new Map(),
      dirty: true,
    };
  }

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const prev = bucket.slots[i];
    if (p === prev) continue;
    bucket.dirty = true;

    if (prev && prev.text.length >= 30) {
      const oldFreq = bucket.rawFreqs.get(prev.page);
      if (oldFreq) {
        oldFreq.forEach((_cnt, term) => {
          const next = (bucket!.df.get(term) || 1) - 1;
          if (next <= 0) bucket!.df.delete(term);
          else bucket!.df.set(term, next);
        });
        bucket.rawFreqs.delete(prev.page);
      }
      if (prev.text.length > 0) bucket.nonEmptyCount = Math.max(0, bucket.nonEmptyCount - 1);
    }

    if (p && p.text.length > 0) {
      bucket.nonEmptyCount++;
      if (p.text.length >= 30) {
        const freq = getPageProfile(p).wordFreqs;
        bucket.rawFreqs.set(p.page, freq);
        freq.forEach((_cnt, term) => {
          bucket!.df.set(term, (bucket!.df.get(term) || 0) + 1);
        });
      }
    }

    bucket.slots[i] = p;
  }

  if (bucket.dirty) {
    const N = Math.max(1, bucket.rawFreqs.size);
    const profiles = new Map<number, TfidfPageProfile>();
    const df = bucket.df;

    bucket.rawFreqs.forEach((freq, pageNum) => {
      const scored: [string, number][] = [];
      freq.forEach((tf, term) => {
        const docFreq = df.get(term) || 1;
        if (N >= 8 && docFreq / N > 0.6) return;
        const idf = Math.log((N + 1) / (docFreq + 1)) + 1;
        scored.push([term, (1 + Math.log(tf)) * idf]);
      });
      scored.sort((a, b) => b[1] - a[1]);
      const topCount = Math.min(45, scored.length);
      const weights = new Map<string, number>();
      let sq = 0;
      for (let k = 0; k < topCount; k++) {
        const [term, w] = scored[k];
        weights.set(term, w);
        sq += w * w;
      }
      profiles.set(pageNum, { page: pageNum, weights, norm: Math.sqrt(sq) || 1 });
    });

    bucket.profiles = profiles;
    bucket.dirty = false;
  }

  touchBucket(tfidfBuckets, bucket);
  return bucket;
}

const pageVecMapCache = new WeakMap<PageVectorEntry[], Map<number, Int8Array>>();

function getPageVecMap(vectors: PageVectorEntry[]): Map<number, Int8Array> {
  let map = pageVecMapCache.get(vectors);
  if (!map) {
    map = new Map<number, Int8Array>();
    for (let i = 0; i < vectors.length; i++) {
      const v = vectors[i];
      if (!map.has(v.page)) map.set(v.page, v.vector);
    }
    pageVecMapCache.set(vectors, map);
  }
  return map;
}

const relatedPagesCache = new Map<string, RelatedPageItem[]>();
const MAX_RELATED_CACHE = 32;

/**
 * Finds the top 5 conceptually related non-adjacent pages elsewhere in the book,
 * blending TF-IDF concept overlap with `potion-base-2M` cosine similarity when available.
 */
export function findRelatedPages(
  sourcePage: number,
  pages: IndexedPage[],
  outline: OutlineItem[],
  vectors: PageVectorEntry[] = [],
  limit = 5
): RelatedPageItem[] {
  if (pages.length < 3) return [];
  const book = getBookTfidf(pages);
  const srcProfile = book.profiles.get(sourcePage);
  if (!srcProfile || srcProfile.weights.size === 0) return [];

  const firstHash = pages[0] ? getPageProfile(pages[0]).contentHash : "";
  const srcPageObj = pages[sourcePage - 1]?.page === sourcePage
    ? pages[sourcePage - 1]
    : pages.find((p) => p?.page === sourcePage);
  const srcHash = srcPageObj ? getPageProfile(srcPageObj).contentHash : "";
  const cacheKey = `${sourcePage}:${book.nonEmptyCount}:${vectors.length}:${limit}:${firstHash}:${srcHash}:${outline.length}`;
  const cached = relatedPagesCache.get(cacheKey);
  if (cached) {
    relatedPagesCache.delete(cacheKey);
    relatedPagesCache.set(cacheKey, cached);
    return cached;
  }

  let srcVec: Float32Array | null = null;
  let pageVecMap: Map<number, Int8Array> | null = null;
  if (vectors.length > 0) {
    pageVecMap = getPageVecMap(vectors);
    const dim = vectors[0].vector.length;
    const sum = new Float32Array(dim);
    let count = 0;
    for (let i = 0; i < vectors.length; i++) {
      const v = vectors[i];
      if (v.page === sourcePage) {
        for (let d = 0; d < dim; d++) sum[d] += v.vector[d] / 127;
        count++;
      }
    }
    if (count > 0) {
      let norm = 0;
      for (let d = 0; d < dim; d++) norm += sum[d] * sum[d];
      norm = Math.sqrt(norm);
      if (norm > 0) {
        for (let d = 0; d < dim; d++) sum[d] /= norm;
        srcVec = sum;
      }
    }
  }

  const pageByNum = new Map<number, IndexedPage>();
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    if (p) pageByNum.set(p.page, p);
  }

  const candidates: RelatedPageItem[] = [];

  book.profiles.forEach((cand, pageNum) => {
    if (Math.abs(pageNum - sourcePage) <= 1) return;
    const pObj = pageByNum.get(pageNum);
    if (!pObj || pObj.signals.hasReferences) return;

    let dot = 0;
    const shared: [string, number][] = [];
    srcProfile.weights.forEach((wA, term) => {
      const wB = cand.weights.get(term);
      if (wB !== undefined) {
        const contrib = wA * wB;
        dot += contrib;
        shared.push([term, contrib]);
      }
    });

    const tfidfCos = dot / (srcProfile.norm * cand.norm);

    let vecCos = 0;
    if (srcVec && pageVecMap) {
      const candVec = pageVecMap.get(pageNum);
      if (candVec && candVec.length === srcVec.length) {
        let vd = 0;
        for (let d = 0; d < srcVec.length; d++) vd += srcVec[d] * candVec[d];
        vecCos = Math.max(0, vd / 127);
      }
    }

    const combined = srcVec ? tfidfCos * 0.65 + vecCos * 0.35 : tfidfCos;
    if (combined < 0.08 && shared.length < 2) return;

    shared.sort((a, b) => b[1] - a[1]);
    const sharedTerms = shared.slice(0, 3).map(([term]) => term);
    const section = sectionTitleForPage(pageNum, outline, pObj);
    const previewRaw = pObj.headings[0] || pObj.text.replace(/\s+/g, " ").trim().slice(0, 90);
    const preview = previewRaw.length > 88 ? previewRaw.slice(0, 85) + "…" : previewRaw;

    candidates.push({
      page: pageNum,
      score: combined,
      section,
      sharedTerms,
      preview,
    });
  });

  candidates.sort((a, b) => b.score - a.score || a.page - b.page);

  const diverse: RelatedPageItem[] = [];
  for (let i = 0; i < candidates.length; i++) {
    if (diverse.length >= limit) break;
    const item = candidates[i];
    if (diverse.some((d) => Math.abs(d.page - item.page) <= 1 && d.section === item.section)) continue;
    diverse.push(item);
  }

  if (relatedPagesCache.size >= MAX_RELATED_CACHE) {
    const oldest = relatedPagesCache.keys().next().value;
    if (oldest !== undefined) relatedPagesCache.delete(oldest);
  }
  relatedPagesCache.set(cacheKey, diverse);
  return diverse;
}

interface DocMapBucket {
  slots: (IndexedPage | undefined)[];
  outlineLen: number;
  map: DocumentMap;
}

const docMapBuckets: DocMapBucket[] = [];

/**
 * Extracts a Whole-Book Concept & Landmark Map from already-indexed pages:
 * - Key Concepts (top recurring high-IDF concepts across the book, with page counts)
 * - Landmarks (Definitions, Theorems/Lemmas/Corollaries, Examples, Tables & Figures)
 *
 * Reuses cached `PageProfile.landmarks` & `PageProfile.wordFreqs` and caches the resulting
 * `DocumentMap` across `[...pages]` array spreads.
 */
export function extractDocumentMap(
  pages: IndexedPage[],
  outline: OutlineItem[]
): DocumentMap {
  const existing = findMatchingBucket(docMapBuckets, pages);
  if (existing && existing.outlineLen === outline.length) {
    let allSame = true;
    for (let i = 0; i < pages.length; i++) {
      if (existing.slots[i] !== pages[i]) {
        allSame = false;
        break;
      }
    }
    if (allSame) {
      touchBucket(docMapBuckets, existing);
      return existing.map;
    }
  }

  const validPages: IndexedPage[] = [];
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    if (p && p.text.length > 0) validPages.push(p);
  }
  if (validPages.length === 0) return { concepts: [], landmarks: [] };

  const landmarks: DocumentLandmark[] = [];
  const seenLandmark = new Set<string>();

  for (let i = 0; i < validPages.length && landmarks.length < 260; i++) {
    const p = validPages[i];
    const pageLandmarks = getPageProfile(p).landmarks;
    for (let j = 0; j < pageLandmarks.length && landmarks.length < 260; j++) {
      const lm = pageLandmarks[j];
      const key = `${lm.kind}:${lm.page}:${fold(lm.title).slice(0, 36)}`;
      if (seenLandmark.has(key)) continue;
      seenLandmark.add(key);
      landmarks.push(lm);
    }
  }

  const conceptStats = new Map<
    string,
    { display: string; pages: Set<number>; firstPage: number; boost: number }
  >();

  const registerTerm = (rawTerm: string, pageNum: number, boost: number) => {
    const key = fold(rawTerm).trim();
    if (key.length < 4 || /^\d+$/.test(key) || COMMON_WORDS.has(key)) return;
    let entry = conceptStats.get(key);
    if (!entry) {
      entry = { display: rawTerm.trim(), pages: new Set(), firstPage: pageNum, boost: 0 };
      conceptStats.set(key, entry);
    }
    entry.pages.add(pageNum);
    if (pageNum < entry.firstPage) entry.firstPage = pageNum;
    entry.boost += boost;
  };

  for (let i = 0; i < outline.length; i++) {
    const item = outline[i];
    const cleanTitle = item.title
      .replace(/^(?:chapter|section|part|appendix|chương|phần|mục)?\s*[\dIVX.]+\s*[:.—–\-]?\s*/i, "")
      .trim();
    const words = cleanTitle.split(/[^A-Za-zÀ-Ỹà-ỹ0-9-]+/).filter((w) => w.length >= 4);
    for (let w = 0; w < words.length; w++) registerTerm(words[w], item.page, 3.2);
  }

  for (let i = 0; i < validPages.length; i++) {
    const p = validPages[i];
    if (p.signals.hasReferences) continue;
    for (let h = 0; h < p.headings.length; h++) {
      const words = p.headings[h].split(/[^A-Za-zÀ-Ỹà-ỹ0-9-]+/).filter((w) => w.length >= 4);
      for (let w = 0; w < words.length; w++) registerTerm(words[w], p.page, 2.2);
    }
    const freq = getPageProfile(p).wordFreqs;
    freq.forEach((cnt, term) => {
      if (cnt >= 2) registerTerm(term, p.page, Math.min(2.5, 0.8 + cnt * 0.25));
    });
  }

  const N = validPages.length;
  const maxAllowedPages = Math.max(3, Math.ceil(N * 0.65));
  const minPages = N >= 6 ? 2 : 1;

  const concepts: ConceptItem[] = [];
  conceptStats.forEach((stat) => {
    const pageCount = stat.pages.size;
    if (pageCount < minPages || pageCount > maxAllowedPages) return;
    concepts.push({
      term: stat.display.charAt(0).toUpperCase() + stat.display.slice(1).toLowerCase(),
      pageCount,
      firstPage: stat.firstPage,
    });
  });

  concepts.sort((a, b) => {
    const sa = conceptStats.get(fold(a.term))?.boost ?? 0;
    const sb = conceptStats.get(fold(b.term))?.boost ?? 0;
    return sb - sa || b.pageCount - a.pageCount;
  });

  const built: DocumentMap = {
    concepts: concepts.slice(0, 18),
    landmarks,
  };

  const bucket: DocMapBucket = {
    slots: pages.slice(),
    outlineLen: outline.length,
    map: built,
  };
  touchBucket(docMapBuckets, bucket);
  return built;
}

export interface SmartPromptSuggestion {
  query: string;
  kind: "conclusion" | "definition" | "comparison" | "visual" | "theorem";
}

/**
 * Generates up to 4 book-specific non-Ctrl+F starter queries derived from THIS open PDF
 * so focusing the empty search bar immediately showcases conceptual Q&A, comparisons,
 * definitions, and structural discovery.
 */
export function buildSmartSuggestions(
  pages: IndexedPage[],
  map: DocumentMap,
  lang: "en" | "vi" = "en"
): SmartPromptSuggestion[] {
  const out: SmartPromptSuggestion[] = [];
  const hasConclusion = pages.some((p) => p?.signals.hasConclusion);
  const hasVisuals = map.landmarks.some((l) => l.kind === "visual");
  const hasTheorems = map.landmarks.some((l) => l.kind === "theorem");

  if (hasConclusion) {
    out.push({
      query: lang === "vi" ? "trang kết luận chính của tài liệu" : "what is the main conclusion?",
      kind: "conclusion",
    });
  }

  if (map.concepts.length >= 1) {
    const c1 = map.concepts[0].term.toLowerCase();
    out.push({
      query: lang === "vi" ? `định nghĩa ${c1} là gì?` : `what is ${c1}?`,
      kind: "definition",
    });
  }

  if (map.concepts.length >= 2) {
    const c1 = map.concepts[0].term.toLowerCase();
    const c2 = map.concepts[1].term.toLowerCase();
    out.push({
      query: lang === "vi" ? `so sánh ${c1} và ${c2}` : `compare ${c1} vs ${c2}`,
      kind: "comparison",
    });
  }

  if (hasTheorems && out.length < 4) {
    const firstThm = map.landmarks.find((l) => l.kind === "theorem");
    const topic = map.concepts[2]?.term.toLowerCase() || map.concepts[0]?.term.toLowerCase();
    if (topic) {
      out.push({
        query: lang === "vi" ? `chứng minh liên quan đến ${topic}` : `proof of ${topic}`,
        kind: "theorem",
      });
    } else if (firstThm) {
      out.push({
        query: lang === "vi" ? "các định lý và chứng minh chính" : "key theorems and proofs",
        kind: "theorem",
      });
    }
  }

  if (hasVisuals && out.length < 4) {
    out.push({
      query: lang === "vi" ? "bảng và sơ đồ so sánh kết quả" : "tables and diagrams comparing results",
      kind: "visual",
    });
  }

  return out.slice(0, 4);
}
