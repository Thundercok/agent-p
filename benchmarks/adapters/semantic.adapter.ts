import { readFileSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import type { IndexedPage, OutlineItem, PageVectorEntry } from "../../src/types";
import {
  embedStatic,
  parseStaticModel,
  prepareSemanticQuery,
  scorePreparedMaxSim,
  toInt8,
  type StaticModel,
} from "../../src/lib/staticEmbedder";
import { buildPageChunks } from "../../src/lib/chunker";
import { POTION_MODEL_DIR } from "../config/benchmark.config";
import type { RankedPageHit } from "./lexical.adapter";

export interface LoadedPotionModel {
  model: StaticModel;
  coldLoadMs: number;
  modelBytes: number;
  vocabBytes: number;
}

export interface DocumentVectorPack {
  entries: PageVectorEntry[];
  flatVecs: Int8Array;
  chunkPages: Int32Array;
  dim: number;
  embedMs: number;
  chunkCount: number;
  vectorBytes: number;
}

let cachedModel: LoadedPotionModel | null = null;

/**
 * Same bi-encoder score as production stage 1 (`TinyLmClient.searchHybrid`, tinyLmClient.ts):
 * an fp32 query vector against an int8 passage vector, scaled by 1/127, with no per-passage
 * renormalisation. (Before 2026-12-28 this quantised the query to int8 and divided by both
 * norms, which changed the top-1 page on 4 of the 144 benchmark questions.)
 */
function productionBiScore(query: Float32Array, passage: Int8Array): number {
  let dot = 0;
  for (let i = 0; i < passage.length; i++) dot += query[i] * passage[i];
  return dot / 127;
}

export function loadLocalPotionModel(forceReload = false): LoadedPotionModel {
  if (cachedModel && !forceReload) return cachedModel;
  const t0 = performance.now();
  const binBuf = readFileSync(path.join(POTION_MODEL_DIR, "model.bin"));
  const vocabText = readFileSync(path.join(POTION_MODEL_DIR, "vocab.txt"), "utf8");
  const ab = binBuf.buffer.slice(binBuf.byteOffset, binBuf.byteOffset + binBuf.byteLength);
  const model = parseStaticModel(ab, vocabText);
  const coldLoadMs = performance.now() - t0;
  cachedModel = {
    model,
    coldLoadMs,
    modelBytes: binBuf.length,
    vocabBytes: Buffer.byteLength(vocabText, "utf8"),
  };
  return cachedModel;
}

/**
 * Embeds a document using the exact production chunker (buildPageChunks) + Potion-base-2M
 * static embedder (embedStatic + toInt8) and packs contiguous Int8 vectors matching FlatVectorIndex.
 */
export function buildDocumentVectorPack(
  model: StaticModel,
  pages: IndexedPage[],
  outline: OutlineItem[]
): DocumentVectorPack {
  const t0 = performance.now();
  const chunks = buildPageChunks(pages, outline);
  const entries: PageVectorEntry[] = [];
  const dim = model.dim;
  const flatVecs = new Int8Array(chunks.length * dim);
  const chunkPages = new Int32Array(chunks.length);

  for (let i = 0; i < chunks.length; i++) {
    const ch = chunks[i];
    const f32 = embedStatic(model, ch.text);
    const q = toInt8(f32);
    flatVecs.set(q, i * dim);
    chunkPages[i] = ch.page;
    entries.push({
      page: ch.page,
      chunkIndex: ch.chunkIndex,
      heading: ch.heading,
      text: ch.text,
      vector: q,
    });
  }

  const embedMs = performance.now() - t0;
  return {
    entries,
    flatVecs,
    chunkPages,
    dim,
    embedMs,
    chunkCount: chunks.length,
    vectorBytes: flatVecs.byteLength + chunkPages.byteLength,
  };
}

/**
 * B1: Pure semantic-only retrieval using the production Potion-base-2M bi-encoder score over chunks,
 * aggregating per page by max chunk cosine (zero lexical or structural signals).
 */
export function runSemanticBiEncoderOnly(
  query: string,
  model: StaticModel,
  pack: DocumentVectorPack,
  topK = 10
): RankedPageHit[] {
  // Production embeds the trimmed query once (prepareSemanticQuery -> embedStatic) and keeps it fp32.
  const qVec = embedStatic(model, query.trim());
  const bestByPage = new Map<number, number>();
  const { flatVecs, chunkPages, dim } = pack;
  const n = chunkPages.length;

  for (let i = 0; i < n; i++) {
    const slice = flatVecs.subarray(i * dim, (i + 1) * dim);
    const sim = productionBiScore(qVec, slice);
    const page = chunkPages[i];
    const prev = bestByPage.get(page);
    if (prev === undefined || sim > prev) {
      bestByPage.set(page, sim);
    }
  }

  return Array.from(bestByPage.entries())
    .map(([page, score]) => ({ page, score, reason: "potion_biencoder" }))
    .sort((a, b) => b.score - a.score || a.page - b.page)
    .slice(0, topK);
}

/**
 * B2: Pure semantic-only retrieval using Potion-base-2M bi-encoder candidate pool (top 30 pages)
 * reranked by production specificity-weighted ColBERT MaxSim (scorePreparedMaxSim).
 * Still uses ZERO lexical BM25 or document structure signals.
 */
export function runSemanticMaxSimOnly(
  query: string,
  model: StaticModel,
  pack: DocumentVectorPack,
  pages: IndexedPage[],
  topK = 10
): RankedPageHit[] {
  const biCandidates = runSemanticBiEncoderOnly(query, model, pack, 30);
  if (biCandidates.length === 0) return [];
  const prepared = prepareSemanticQuery(model, query);
  const pageMap = new Map<number, IndexedPage>();
  for (const p of pages) pageMap.set(p.page, p);

  const reranked: RankedPageHit[] = biCandidates.map((cand) => {
    const p = pageMap.get(cand.page);
    const maxSim = p ? scorePreparedMaxSim(prepared, p.text.slice(0, 2200)) : 0;
    const score = 0.4 * Math.max(0, cand.score) + 0.6 * Math.max(0, maxSim);
    return {
      page: cand.page,
      score,
      reason: `potion_maxsim(bi=${cand.score.toFixed(3)},ms=${maxSim.toFixed(3)})`,
    };
  });

  reranked.sort((a, b) => b.score - a.score || a.page - b.page);
  return reranked.slice(0, topK);
}
