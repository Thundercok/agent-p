import type { IndexedPage, OutlineItem, PageMatch } from "../../src/types";
import { foldText } from "../../src/lib/documentCorpus";
import { contentTerms } from "../../src/lib/extractiveAnswer";
import { locatePagesLocally } from "../../src/lib/localPageLocator";
import { stripDocumentStructure } from "./document.adapter";

export interface RankedPageHit {
  page: number;
  score: number;
  reason?: string;
  highlight?: string;
  role?: PageMatch["role"];
}

/**
 * Shared token stemmer mirroring standard English/Unicode BM25 tokenization over production foldText().
 */
export function standardBm25Tokens(text: string): string[] {
  const folded = foldText(text);
  const raw = folded.match(/[\p{L}\p{N}]+/gu) ?? [];
  const out: string[] = [];
  for (const w of raw) {
    if (w.length < 2) continue;
    let s = w;
    if (s.length > 4 && s.endsWith("ies")) s = s.slice(0, -3) + "y";
    else if (s.length > 4 && s.endsWith("ing")) s = s.slice(0, -3);
    else if (s.length > 4 && s.endsWith("ed")) s = s.slice(0, -2);
    else if (s.length > 3 && s.endsWith("es")) s = s.slice(0, -2);
    else if (s.length > 3 && s.endsWith("s") && !s.endsWith("ss")) s = s.slice(0, -1);
    out.push(s);
  }
  return out;
}

interface IsolatedBm25Index {
  N: number;
  avgDocLen: number;
  df: Map<string, number>;
  pageStemFreqs: Map<number, Map<string, number>>;
  pageDocLens: Map<number, number>;
}

const isolatedBm25Cache = new WeakMap<IndexedPage[], IsolatedBm25Index>();

/**
 * Builds an isolated standard Okapi BM25 index (never sharing or polluting
 * production `src/lib/documentCorpus.ts :: bm25Buckets`, which caches by page identity
 * without keying on tokenizer function).
 */
export function buildIsolatedBm25Index(pages: IndexedPage[]): IsolatedBm25Index {
  const cached = isolatedBm25Cache.get(pages);
  if (cached) return cached;

  const df = new Map<string, number>();
  const pageStemFreqs = new Map<number, Map<string, number>>();
  const pageDocLens = new Map<number, number>();
  let totalLen = 0;
  let nonEmpty = 0;

  for (const p of pages) {
    if (!p || !p.text) continue;
    const toks = standardBm25Tokens(p.text);
    if (toks.length === 0) continue;
    nonEmpty++;
    totalLen += toks.length;
    pageDocLens.set(p.page, toks.length);
    const tf = new Map<string, number>();
    for (const t of toks) {
      tf.set(t, (tf.get(t) || 0) + 1);
    }
    pageStemFreqs.set(p.page, tf);
    for (const term of tf.keys()) {
      df.set(term, (df.get(term) || 0) + 1);
    }
  }

  const index: IsolatedBm25Index = {
    N: Math.max(1, nonEmpty),
    avgDocLen: nonEmpty > 0 ? totalLen / nonEmpty : 1,
    df,
    pageStemFreqs,
    pageDocLens,
  };
  isolatedBm25Cache.set(pages, index);
  return index;
}

/**
 * Standard Okapi BM25 reference baseline (A0) operating over identical IndexedPage[] text
 * with k1=1.4, b=0.72, WITHOUT any Agent-P intent rules, synonym/everyday bridges, typo repair,
 * document graph, outline/heading/caption/zone boosts, PRF, or passage reranking.
 */
export function runStandardBm25(
  query: string,
  pages: IndexedPage[],
  topK = 10
): RankedPageHit[] {
  const { N, avgDocLen, df, pageStemFreqs, pageDocLens } = buildIsolatedBm25Index(pages);
  if (N === 0 || avgDocLen <= 0) return [];

  const terms = contentTerms(query);
  const rawTokens =
    terms.length > 0 ? standardBm25Tokens(terms.join(" ")) : standardBm25Tokens(query);
  const stems = Array.from(new Set(rawTokens));
  if (stems.length === 0) return [];

  const k1 = 1.4;
  const b = 0.72;
  const scores: RankedPageHit[] = [];

  for (const p of pages) {
    if (!p || !p.text) continue;
    const tfMap = pageStemFreqs.get(p.page);
    const dl = pageDocLens.get(p.page) || 0;
    if (!tfMap || dl <= 0) continue;

    let score = 0;
    for (const s of stems) {
      const tf = tfMap.get(s);
      if (!tf) continue;
      const docFreq = df.get(s) || 0;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      const norm = tf + k1 * (1 - b + b * (dl / avgDocLen));
      score += idf * ((tf * (k1 + 1)) / norm);
    }
    if (score > 0) {
      scores.push({ page: p.page, score, reason: "bm25" });
    }
  }

  scores.sort((a, b2) => b2.score - a.score || a.page - b2.page);
  return scores.slice(0, topK);
}

/**
 * Production locatePagesLocally() wrapper.
 * Supports toggling structure-stripped pages + lightweight mode for clean ablation.
 */
export function runProductionLexical(
  query: string,
  pages: IndexedPage[],
  outline: OutlineItem[],
  pageLabels: string[],
  options: {
    stripStructure?: boolean;
    lightweight?: boolean;
    topK?: number;
    strippedPagesCache?: IndexedPage[];
  } = {}
): RankedPageHit[] {
  const topK = options.topK ?? 10;
  const effectivePages = options.stripStructure
    ? options.strippedPagesCache ?? stripDocumentStructure(pages)
    : pages;
  const effectiveOutline = options.stripStructure ? [] : outline;
  const matches = locatePagesLocally(
    query,
    effectivePages,
    effectiveOutline,
    effectivePages.length,
    options.stripStructure ? [] : pageLabels,
    {
      lightweight: options.lightweight ?? false,
      limit: topK,
    }
  );
  return matches.map((m) => ({
    page: m.page,
    score: m.score,
    reason: m.reason,
    highlight: m.highlight,
    role: m.role,
  }));
}
