import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import type { IndexedPage } from "../../src/types";
import { getIncrementalBm25 } from "../../src/lib/documentCorpus";
import { synthesizePageBrief } from "../../src/lib/microBrain";
import {
  BENCHMARK_DOCS,
  collectEnvironmentRecord,
  RESULTS_DIR,
} from "../config/benchmark.config";
import { BENCHMARK_LATENCY_WARM_ITERS, RETRIEVAL_TOP_K } from "../config/retrieval.config";
import { loadBenchmarkDocument } from "../adapters/document.adapter";
import { standardBm25Tokens } from "../adapters/lexical.adapter";
import { buildDocumentVectorPack, loadLocalPotionModel } from "../adapters/semantic.adapter";
import {
  createBenchmarkDocContext,
  runAblationQuery,
  runProductionMicroBrainQa,
} from "../adapters/hybrid.adapter";
import { summarizeLatencies } from "../metrics/latency";

const PROBE_DOCS = [
  { id: "vaswani_transformer", tier: "small_15p", queries: ["scaled dot-product attention", "how does the architecture know the order of words without recurrence", "Table 2 BLEU 28.4"] },
  { id: "un_udhr_policy", tier: "medium_72p", queries: ["torture cruel inhuman treatment", "free compulsory elementary education", "arbitrary interference privacy"] },
  { id: "rfc9110_http", tier: "large_194p", queries: ["Idempotent Methods HTTP", "which error code means server refuses access", "8.8.3 ETag validator"] },
];

async function main() {
  mkdirSync(RESULTS_DIR, { recursive: true });
  const env = collectEnvironmentRecord();

  // 1. Potion-base-2M cold load (5 independent parses)
  const coldParseSamples: number[] = [];
  let loadedPotion = loadLocalPotionModel(true);
  coldParseSamples.push(loadedPotion.coldLoadMs);
  for (let i = 0; i < 4; i++) {
    loadedPotion = loadLocalPotionModel(true);
    coldParseSamples.push(loadedPotion.coldLoadMs);
  }

  const byTier: Record<string, unknown> = {};

  for (const target of PROBE_DOCS) {
    const spec = BENCHMARK_DOCS.find((d) => d.id === target.id)!;
    // Force real PDF parse to measure genuine ingestion latency
    const doc = await loadBenchmarkDocument(spec, { useCache: false, forceReextract: true });

    // Corpus BM25 index build cold time (fresh cloned page objects trigger fresh bucket build)
    const freshPages = doc.pages.map((p) => ({ ...p }));
    const tBm25Idx0 = performance.now();
    getIncrementalBm25(freshPages, standardBm25Tokens);
    const bm25IndexBuildMs = performance.now() - tBm25Idx0;

    // Document vector embedding time
    const vecPack = buildDocumentVectorPack(loadedPotion.model, doc.pages, doc.outline);

    const ctx = await createBenchmarkDocContext(doc, loadedPotion.model);

    const coldSearch: Record<string, number[]> = {
      A0_bm25: [],
      A1_lexical_prod: [],
      B_semantic_potion: [],
      B2_semantic_maxsim: [],
      E_full_retrieval: [],
    };
    const warmSearch: Record<string, number[]> = {
      A0_bm25: [],
      A1_lexical_prod: [],
      B_semantic_potion: [],
      B2_semantic_maxsim: [],
      E_full_retrieval: [],
    };

    for (const q of target.queries) {
      for (const cfg of ["A0_bm25", "A1_lexical_prod", "B_semantic_potion", "B2_semantic_maxsim", "E_full_retrieval"] as const) {
        const tC0 = performance.now();
        await runAblationQuery(cfg, q, ctx, RETRIEVAL_TOP_K);
        coldSearch[cfg].push(performance.now() - tC0);

        for (let iter = 0; iter < BENCHMARK_LATENCY_WARM_ITERS; iter++) {
          const tW0 = performance.now();
          await runAblationQuery(cfg, q, ctx, RETRIEVAL_TOP_K);
          warmSearch[cfg].push(performance.now() - tW0);
        }
      }
    }

    // Micro-Brain page brief & QA latency
    const midPage = doc.pages[Math.floor(doc.pages.length / 2)];
    const scorer = ctx.client.getSemanticScorer();
    const briefSamples: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      synthesizePageBrief(midPage, doc.pages, doc.outline, scorer);
      briefSamples.push(performance.now() - t0);
    }
    const qaSamples: number[] = [];
    for (const q of target.queries) {
      const t0 = performance.now();
      await runProductionMicroBrainQa(q, ctx, midPage.page);
      qaSamples.push(performance.now() - t0);
    }

    ctx.client.dispose();

    byTier[target.tier] = {
      docId: doc.spec.id,
      pageCount: doc.pageCount,
      pdfBytes: doc.pdfBytes,
      pdfParseMs: +doc.ingestMs.toFixed(2),
      pdfParseMsPerPage: +(doc.ingestMs / doc.pageCount).toFixed(2),
      bm25IndexBuildMs: +bm25IndexBuildMs.toFixed(2),
      potionEmbedMs: +vecPack.embedMs.toFixed(2),
      potionEmbedMsPerPage: +(vecPack.embedMs / doc.pageCount).toFixed(3),
      chunkCount: vecPack.chunkCount,
      vectorBytes: vecPack.vectorBytes,
      searchColdMs: Object.fromEntries(
        Object.entries(coldSearch).map(([k, v]) => [k, summarizeLatencies(v)])
      ),
      searchWarmMs: Object.fromEntries(
        Object.entries(warmSearch).map(([k, v]) => [k, summarizeLatencies(v)])
      ),
      microBrainBriefMs: summarizeLatencies(briefSamples),
      microBrainQaMs: summarizeLatencies(qaSamples),
    };
  }

  // Scaled 1,000-page real-text stress test (explicitly labeled as tiled from real RFC 9110 pages)
  const rfcSpec = BENCHMARK_DOCS.find((d) => d.id === "rfc9110_http")!;
  const rfcDoc = await loadBenchmarkDocument(rfcSpec, { useCache: true });
  const tiled1000: IndexedPage[] = [];
  for (let p = 1; p <= 1000; p++) {
    const src = rfcDoc.pages[(p - 1) % rfcDoc.pages.length];
    tiled1000.push({ ...src, page: p });
  }
  const t1kIdx0 = performance.now();
  getIncrementalBm25(tiled1000, standardBm25Tokens);
  const bm25Build1000Ms = performance.now() - t1kIdx0;
  const vec1000 = buildDocumentVectorPack(loadedPotion.model, tiled1000, []);
  const ctx1000 = await createBenchmarkDocContext(
    { ...rfcDoc, pages: tiled1000, pageCount: 1000, outline: [], pageLabels: [] },
    loadedPotion.model
  );
  const scaleWarm: Record<string, number[]> = { A0_bm25: [], A1_lexical_prod: [], B_semantic_potion: [], E_full_retrieval: [] };
  for (const cfg of ["A0_bm25", "A1_lexical_prod", "B_semantic_potion", "E_full_retrieval"] as const) {
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      await runAblationQuery(cfg, "Idempotent Methods HTTP PUT DELETE", ctx1000, 10);
      scaleWarm[cfg].push(performance.now() - t0);
    }
  }
  ctx1000.client.dispose();

  const report = {
    environment: env,
    potionColdLoadMs: summarizeLatencies(coldParseSamples),
    potionModelBytes: loadedPotion.modelBytes,
    potionVocabBytes: loadedPotion.vocabBytes,
    realDocuments: byTier,
    scaled1000PageStressTest: {
      note: "Real text pages tiled from RFC 9110 to 1,000 pages to benchmark chunker >250p cap and O(N) scan scaling.",
      pageCount: 1000,
      bm25IndexBuildMs: +bm25Build1000Ms.toFixed(2),
      potionEmbedMs: +vec1000.embedMs.toFixed(2),
      potionEmbedMsPerPage: +(vec1000.embedMs / 1000).toFixed(3),
      chunkCount: vec1000.chunkCount,
      vectorBytes: vec1000.vectorBytes,
      searchWarmMs: Object.fromEntries(
        Object.entries(scaleWarm).map(([k, v]) => [k, summarizeLatencies(v)])
      ),
    },
  };

  const outPath = path.join(RESULTS_DIR, "latency-summary.json");
  writeFileSync(outPath, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify(report, null, 2));
  console.log(`\nSaved: ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
