import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import v8 from "node:v8";
import { collectEnvironmentRecord, RESULTS_DIR } from "../config/benchmark.config";
import { loadAllBenchmarkDocuments } from "../adapters/document.adapter";
import { buildDocumentVectorPack, loadLocalPotionModel } from "../adapters/semantic.adapter";
import { createBenchmarkDocContext, runAblationQuery } from "../adapters/hybrid.adapter";

interface MemSample {
  stage: string;
  rssMB: number;
  heapUsedMB: number;
  heapTotalMB: number;
  externalMB: number;
  arrayBuffersMB: number;
}

function sampleMemory(stage: string): MemSample {
  if (typeof globalThis.gc === "function") {
    globalThis.gc();
  }
  const m = process.memoryUsage();
  return {
    stage,
    rssMB: +(m.rss / 1e6).toFixed(2),
    heapUsedMB: +(m.heapUsed / 1e6).toFixed(2),
    heapTotalMB: +(m.heapTotal / 1e6).toFixed(2),
    externalMB: +(m.external / 1e6).toFixed(2),
    arrayBuffersMB: +(m.arrayBuffers / 1e6).toFixed(2),
  };
}

async function main() {
  mkdirSync(RESULTS_DIR, { recursive: true });
  const env = collectEnvironmentRecord();
  const timeline: MemSample[] = [];

  timeline.push(sampleMemory("1_baseline_node_process"));

  // Load Potion-base-2M static model
  const potion = loadLocalPotionModel(true);
  timeline.push(sampleMemory("2_after_potion_base_2m_load"));

  // Load all 12 extracted documents (556 real pages)
  const docs = await loadAllBenchmarkDocuments(undefined, { useCache: true });
  timeline.push(sampleMemory("3_after_loading_12_docs_556_pages"));

  // Embed all 12 documents into Int8 vectors
  let totalChunks = 0;
  let totalVectorBytes = 0;
  let totalPages = 0;
  const perDocVectors: Array<{
    docId: string;
    pages: number;
    chunks: number;
    vectorBytes: number;
    bytesPerPage: number;
  }> = [];

  const contexts = [];
  for (const [docId, doc] of docs.entries()) {
    const pack = buildDocumentVectorPack(potion.model, doc.pages, doc.outline);
    totalChunks += pack.chunkCount;
    totalVectorBytes += pack.vectorBytes;
    totalPages += doc.pageCount;
    perDocVectors.push({
      docId,
      pages: doc.pageCount,
      chunks: pack.chunkCount,
      vectorBytes: pack.vectorBytes,
      bytesPerPage: Math.round(pack.vectorBytes / doc.pageCount),
    });
    const ctx = await createBenchmarkDocContext(doc, potion.model);
    contexts.push(ctx);
  }
  timeline.push(sampleMemory("4_after_embedding_all_556_pages"));

  // Execute hybrid retrieval workload across all 12 docs to measure active peak
  for (const ctx of contexts) {
    await runAblationQuery("E_full_retrieval", "definition overview method results", ctx, 10);
  }
  timeline.push(sampleMemory("5_after_hybrid_search_all_12_docs"));

  // Dispose contexts
  for (const ctx of contexts) ctx.client.dispose();
  timeline.push(sampleMemory("6_after_client_dispose"));

  const heapStats = v8.getHeapStatistics();
  const base = timeline[0];
  const afterModel = timeline[1];
  const peakHeapMB = Math.max(...timeline.map((s) => s.heapUsedMB));
  const peakRssMB = Math.max(...timeline.map((s) => s.rssMB));

  const report = {
    environment: env,
    gcExposed: typeof globalThis.gc === "function",
    v8HeapLimitMB: +(heapStats.heap_size_limit / 1e6).toFixed(2),
    summary: {
      potionOnDiskMB: +((potion.modelBytes + potion.vocabBytes) / 1e6).toFixed(3),
      potionHeapDeltaMB: +(afterModel.heapUsedMB - base.heapUsedMB).toFixed(2),
      potionRssDeltaMB: +(afterModel.rssMB - base.rssMB).toFixed(2),
      totalPagesEmbedded: totalPages,
      totalChunks,
      packedVectorBytes: totalVectorBytes,
      packedVectorMB: +(totalVectorBytes / 1e6).toFixed(3),
      avgVectorBytesPerPage: Math.round(totalVectorBytes / totalPages),
      peakHeapUsedMB: peakHeapMB,
      peakRssMB: peakRssMB,
      projected1000PageVectorMB: +((2 * 64 * 1000 + 4 * 2 * 1000) / 1e6).toFixed(3),
    },
    perDocVectors,
    timeline,
  };

  const outPath = path.join(RESULTS_DIR, "memory-summary.json");
  writeFileSync(outPath, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify(report, null, 2));
  console.log(`\nSaved: ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
