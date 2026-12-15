import { test } from "node:test";
import assert from "node:assert/strict";
import { installMemoryIndexedDb } from "./fakeIdb";
import type { IndexedPage, PageVectorEntry, StoredPdfMeta } from "../src/types";
import { page } from "./helpers";
import {
  MemoryPressureMonitor,
  evaluateMemoryPressure,
  type MemorySnapshot,
} from "../src/lib/memoryMonitor";
import {
  extractTablesFromSpans,
  formatTableAsMarkdown,
  type RawSpanGeometry,
} from "../src/lib/tableExtractor";
import { answerQuestionInstantly, synthesizePageBrief } from "../src/lib/microBrain";
import { TinyLmClient } from "../src/lib/tinyLmClient";

const { stores } = installMemoryIndexedDb();
const storage = await import("../src/lib/pdfStorage");

function makeMeta(id: string): StoredPdfMeta {
  return {
    id,
    fileName: `${id}.pdf`,
    fileSize: 1024,
    pageCount: 3,
    lastPage: 1,
    zoom: 1,
    pinnedPages: [],
    openedAt: Date.now(),
  };
}

function makeVectors(count: number, dim = 64, label = "passage"): PageVectorEntry[] {
  const out: PageVectorEntry[] = [];
  for (let i = 0; i < count; i++) {
    const vec = new Int8Array(dim);
    for (let d = 0; d < dim; d++) vec[d] = ((i + d) % 120) - 60;
    out.push({
      page: i + 1,
      chunkIndex: 0,
      heading: `Section ${i + 1}`,
      text: `${label} content for page ${i + 1} `.repeat(8),
      vector: vec,
    });
  }
  return out;
}

test("IndexedDB vector cache persists schema-versioned records and auto-invalidates schema/dim mismatches", async () => {
  await storage.saveStoredPdf(makeMeta("doc-schema"), new Uint8Array([1, 2, 3]));
  const vecs = makeVectors(3, 64, "quantized");
  const saved = await storage.saveStoredVectors("doc-schema", vecs, { now: 1000 });
  assert.equal(saved.saved, true);
  assert.ok(saved.byteSize > 0);

  const loaded = await storage.loadStoredVectors("doc-schema", { expectedDim: 64, now: 2000 });
  assert.equal(loaded?.length, 3);
  assert.equal(loaded?.[0].vector.length, 64);

  // Dimension mismatch must auto-invalidate and purge stale vectors
  const wrongDim = await storage.loadStoredVectors("doc-schema", { expectedDim: 128 });
  assert.equal(wrongDim, undefined);
  assert.equal(stores.get("page_vectors_v2")!.has("doc-schema"), false);

  // Outdated schemaVersion record must be discarded automatically on loadStoredPdf too
  stores.get("page_vectors_v2")!.set("doc-schema", {
    id: "doc-schema",
    schemaVersion: storage.VECTOR_SCHEMA_VERSION - 1,
    modelId: "old-model",
    dim: 64,
    byteSize: 500,
    lastAccessedAt: 100,
    updatedAt: 100,
    vectors: vecs,
  });
  const pdfRec = await storage.loadStoredPdf("doc-schema");
  assert.equal(pdfRec?.vectors, undefined);
  await storage.deleteStoredPdf("doc-schema");
});

test("IndexedDB vector cache transparently migrates legacy page_vectors_v1 entries into versioned v2", async () => {
  await storage.saveStoredPdf(makeMeta("doc-legacy"), new Uint8Array([7, 8, 9]));
  const legacyVecs = makeVectors(2, 64, "legacy");
  stores.get("page_vectors_v1")!.set("doc-legacy", legacyVecs);

  const loaded = await storage.loadStoredVectors("doc-legacy", { expectedDim: 64, now: 5000 });
  assert.equal(loaded?.length, 2);
  // Allow fire-and-forget migration microtasks to flush
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(stores.get("page_vectors_v2")!.has("doc-legacy"), true);
  assert.equal(stores.get("page_vectors_v1")!.has("doc-legacy"), false);
  await storage.deleteStoredPdf("doc-legacy");
});

test("IndexedDB vector cache enforces LRU eviction by document count and byte budget while protecting active doc", async () => {
  // Clean existing entries
  stores.get("page_vectors_v2")?.clear();
  stores.get("page_vectors_v1")?.clear();

  for (const id of ["lru-a", "lru-b", "lru-c", "lru-d"]) {
    await storage.saveStoredPdf(makeMeta(id), new Uint8Array([1, 2]));
  }

  const limits = { maxDocs: 2, maxBytes: 10 * 1024 * 1024 };
  await storage.saveStoredVectors("lru-a", makeVectors(2, 64, "docA"), { limits, now: 1000 });
  await storage.saveStoredVectors("lru-b", makeVectors(2, 64, "docB"), { limits, now: 2000 });

  // Touch lru-a so lru-b becomes least-recently-used!
  const touched = await storage.loadStoredVectors("lru-a", { expectedDim: 64, now: 3000 });
  assert.equal(touched?.length, 2);
  await new Promise((r) => setTimeout(r, 15));

  // Saving lru-c with maxDocs=2 must evict lru-b (oldest accessed), keeping lru-a and lru-c
  const resC = await storage.saveStoredVectors("lru-c", makeVectors(2, 64, "docC"), {
    limits,
    now: 4000,
  });
  assert.deepEqual(resC.evictedIds, ["lru-b"]);

  const stats = await storage.getVectorCacheStats();
  assert.equal(stats.docCount, 2);
  assert.deepEqual(
    stats.entries.map((e) => e.id).sort(),
    ["lru-a", "lru-c"]
  );

  // Byte budget eviction: force tiny byte limit so lru-d evicts older docs while protecting lru-d
  const resD = await storage.saveStoredVectors("lru-d", makeVectors(4, 64, "docD"), {
    limits: { maxDocs: 8, maxBytes: 500 },
    now: 5000,
  });
  assert.equal(resD.saved, true);
  assert.equal(resD.evictedIds.includes("lru-d"), false);
  assert.equal(stores.get("page_vectors_v2")!.has("lru-d"), true);
  assert.equal(stores.get("page_vectors_v2")!.size, 1);

  for (const id of ["lru-a", "lru-b", "lru-c", "lru-d"]) {
    await storage.deleteStoredPdf(id);
  }
});

test("MemoryPressureMonitor classifies heap/device/background pressure and triggers automatic worker & cache GC", () => {
  const normalSnap: MemorySnapshot = {
    usedHeapBytes: 120 * 1024 * 1024,
    heapLimitBytes: 1024 * 1024 * 1024,
    deviceMemoryGb: 8,
    vectorCacheBytes: 2 * 1024 * 1024,
    hidden: false,
  };
  assert.equal(evaluateMemoryPressure(normalSnap).level, "normal");

  const lowRamElevated: MemorySnapshot = {
    usedHeapBytes: 660 * 1024 * 1024,
    heapLimitBytes: 1024 * 1024 * 1024,
    deviceMemoryGb: 4,
    vectorCacheBytes: 2 * 1024 * 1024,
    hidden: false,
  };
  assert.equal(evaluateMemoryPressure(lowRamElevated).level, "elevated");

  const hiddenBudgetCritical: MemorySnapshot = {
    usedHeapBytes: null,
    heapLimitBytes: null,
    deviceMemoryGb: 8,
    vectorCacheBytes: 16 * 1024 * 1024,
    hidden: true,
  };
  const hiddenEv = evaluateMemoryPressure(hiddenBudgetCritical);
  assert.equal(hiddenEv.level, "critical");
  assert.equal(hiddenEv.reason, "background_budget");

  let currentSnap = normalSnap;
  let nowMs = 1000;
  const fired: string[] = [];
  const monitor = new MemoryPressureMonitor({
    getVectorCacheBytes: () => currentSnap.vectorCacheBytes,
    readSnapshot: () => currentSnap,
    now: () => nowMs,
    cooldownMs: 10_000,
    intervalMs: 0,
    onPressure: (ev) => fired.push(ev.level),
  });

  monitor.checkNow();
  assert.deepEqual(fired, []);

  // Elevated fires immediately
  currentSnap = lowRamElevated;
  monitor.checkNow();
  assert.deepEqual(fired, ["elevated"]);

  // Repeated elevated inside cooldown is suppressed
  nowMs += 2000;
  monitor.checkNow();
  assert.deepEqual(fired, ["elevated"]);

  // Escalation to critical fires immediately even within cooldown
  currentSnap = hiddenBudgetCritical;
  nowMs += 1000;
  monitor.checkNow();
  assert.deepEqual(fired, ["elevated", "critical"]);
  monitor.dispose();
});

test("TinyLmClient.reclaimMemory terminates idle Web Worker and releases cached flat vector index", () => {
  let terminated = false;
  let unloadedCallbackCount = 0;
  const client = new TinyLmClient({
    onGeneratorUnloaded: () => {
      unloadedCallbackCount++;
    },
  });

  // Inject a mock idle worker + cached flat index to test GC deterministically without browser Worker
  const fakeWorker = {
    terminate: () => {
      terminated = true;
    },
  } as unknown as Worker;
  (client as unknown as { worker: Worker | null }).worker = fakeWorker;
  (client as unknown as { flatIndex: unknown }).flatIndex = {
    data: new Int8Array(4096),
    pages: new Int32Array(64),
  };

  assert.equal(client.isWorkerAlive(), true);
  assert.ok(client.getEstimatedCacheBytes() >= 4096);

  const gc = client.reclaimMemory("critical");
  assert.equal(gc.workerTerminated, true);
  assert.equal(gc.cachesCleared, true);
  assert.equal(terminated, true);
  assert.equal(unloadedCallbackCount, 1);
  assert.equal(client.isWorkerAlive(), false);
  assert.equal(client.getEstimatedCacheBytes(), 0);
  client.dispose();
});

test("tableExtractor reconstructs borderless scientific tables, multi-level headers, and ignores 2-column prose", () => {
  // 1. Borderless scientific table with multi-level headers ("Latency (ms)" spanning Mean & P99)
  const spans: RawSpanGeometry[] = [
    { str: "Table 1: Benchmark results across quantization regimes.", x: 40, y: 740, width: 320, height: 10, fontSize: 10 },
    // Super-header row (y=712)
    { str: "Model", x: 40, y: 712, width: 42, height: 9, fontSize: 9 },
    { str: "Latency (ms)", x: 175, y: 712, width: 120, height: 9, fontSize: 9 },
    { str: "RAM", x: 340, y: 712, width: 32, height: 9, fontSize: 9 },
    // Leaf header row (y=698)
    { str: "Mean", x: 175, y: 698, width: 32, height: 9, fontSize: 9 },
    { str: "P99", x: 265, y: 698, width: 26, height: 9, fontSize: 9 },
    // Data row 1 (y=680)
    { str: "Potion-2M", x: 40, y: 680, width: 58, height: 9, fontSize: 9 },
    { str: "1.4 ± 0.1", x: 175, y: 680, width: 46, height: 9, fontSize: 9 },
    { str: "3.2 ms", x: 265, y: 680, width: 36, height: 9, fontSize: 9 },
    { str: "2.2 MB", x: 340, y: 680, width: 38, height: 9, fontSize: 9 },
    // Data row 2 (y=664)
    { str: "SmolLM2-135M", x: 40, y: 664, width: 72, height: 9, fontSize: 9 },
    { str: "48.2 ± 2.3", x: 175, y: 664, width: 52, height: 9, fontSize: 9 },
    { str: "91.0 ms", x: 265, y: 664, width: 40, height: 9, fontSize: 9 },
    { str: "147 MB", x: 340, y: 664, width: 38, height: 9, fontSize: 9 },
    // Wrapped continuation of row 2's first column (y=654)
    { str: "(4-bit quant)", x: 40, y: 654, width: 62, height: 8, fontSize: 8 },
  ];

  const tables = extractTablesFromSpans(spans, 4);
  assert.equal(tables.length, 1);
  const t1 = tables[0];
  assert.equal(t1.page, 4);
  assert.match(t1.caption || "", /^Table 1:/);
  assert.equal(t1.headers.length, 4);
  assert.equal(t1.headers[0], "Model");
  assert.equal(t1.headers[1], "Latency (ms) / Mean");
  assert.equal(t1.headers[2], "Latency (ms) / P99");
  assert.equal(t1.headers[3], "RAM");
  assert.equal(t1.rows.length, 2);
  assert.equal(t1.rows[0][1], "1.4 ± 0.1");
  assert.equal(t1.rows[1][0], "SmolLM2-135M (4-bit quant)");
  assert.ok(t1.confidence >= 0.85);
  assert.ok(t1.bbox.width > 200 && t1.bbox.height > 40);

  const md = formatTableAsMarkdown(t1);
  assert.match(md, /\| Model \| Latency \(ms\) \/ Mean \| Latency \(ms\) \/ P99 \| RAM \|/);

  // 2. Two-column prose must NOT be falsely classified as a table
  const twoColProse: RawSpanGeometry[] = [
    { str: "In this paper we introduce a new architecture for sequence modeling.", x: 40, y: 700, width: 220, height: 10, fontSize: 10 },
    { str: "Previous recurrent models processed tokens strictly sequentially.", x: 310, y: 700, width: 220, height: 10, fontSize: 10 },
    { str: "The attention mechanism allows direct interaction between positions.", x: 40, y: 686, width: 220, height: 10, fontSize: 10 },
    { str: "Consequently, training becomes substantially more parallelizable.", x: 310, y: 686, width: 220, height: 10, fontSize: 10 },
    { str: "We evaluate this design across multiple translation benchmarks.", x: 40, y: 672, width: 220, height: 10, fontSize: 10 },
    { str: "Our results demonstrate improved fluency with lower compute cost.", x: 310, y: 672, width: 220, height: 10, fontSize: 10 },
  ];
  assert.equal(extractTablesFromSpans(twoColProse, 1).length, 0);
});

test("microBrain resolves cross-page Table references, carries follow-up context, expands book scope, and refuses unsupported queries", () => {
  const table1 = {
    id: "p2-t1",
    page: 2,
    caption: "Table 1: Quantization accuracy and latency comparison.",
    headers: ["Method", "BLEU", "Latency"],
    rows: [
      ["FP16 Baseline", "28.4", "42.0 ms"],
      ["INT8 Static", "28.1", "11.5 ms"],
    ],
    bbox: { x: 40, y: 400, width: 360, height: 120 },
    confidence: 0.94,
    numericCellCount: 4,
  };

  const pages: IndexedPage[] = [
    page(
      1,
      "Speculative decoding accelerates autoregressive generation by using a fast draft model verified in parallel by the target model. It preserves the exact output distribution without quality loss.",
      ["1 Introduction"]
    ),
    {
      ...page(
        2,
        "Table 1: Quantization accuracy and latency comparison. INT8 Static reduces latency from 42.0 ms to 11.5 ms while keeping BLEU within 0.3 points of FP16 Baseline.",
        ["2 Experiments"],
        ["Table 1: Quantization accuracy and latency comparison."]
      ),
      tables: [table1],
    },
    page(
      3,
      "Memory bandwidth limits autoregressive token throughput on consumer laptops. Caching key-value states avoids redundant attention recomputation.",
      ["3 Hardware Constraints"]
    ),
    page(
      4,
      "Future work explores adaptive draft lengths and structured pruning for edge devices.",
      ["4 Conclusion"]
    ),
  ];

  // 1. Page brief on p. 2 surfaces the native structured table directly
  const brief2 = synthesizePageBrief(pages[1], pages, []);
  assert.equal(brief2?.tables?.length, 1);
  assert.equal(brief2?.tables?.[0].rows[1][2], "11.5 ms");

  // 2. While reading p. 4, asking "What does Table 1 show?" resolves p. 2 automatically!
  const crossRef = answerQuestionInstantly("What does Table 1 show?", pages[3], pages, []);
  assert.ok(crossRef);
  assert.equal(crossRef.scope, "crossref");
  assert.equal(crossRef.referencedLabel, "Table 1");
  assert.equal(crossRef.tables?.length, 1);
  assert.equal(crossRef.bullets[0].page, 2);

  // 3. Multi-turn pronoun follow-up carries topic ("speculative decoding") seamlessly
  const pronounFollowUp = answerQuestionInstantly(
    "Does it preserve output quality?",
    pages[0],
    pages,
    [],
    undefined,
    { previousQuestion: "How does speculative decoding work?" }
  );
  assert.ok(pronounFollowUp);
  assert.match(pronounFollowUp.bullets[0].sentence, /exact output distribution/i);

  // 4. Automatic whole-book scope expansion: while on p. 1, asking about "memory bandwidth" finds non-adjacent p. 3
  const expanded = answerQuestionInstantly(
    "What limits autoregressive token throughput?",
    pages[0],
    pages,
    []
  );
  assert.ok(expanded);
  assert.equal(expanded.scope, "book");
  assert.equal(expanded.bullets[0].page, 3);

  // 5. Honest abstention: off-topic query returns null (never hallucinates or forces unrelated quote)
  const unsupported = answerQuestionInstantly(
    "What is the surface temperature of Neptune in winter?",
    pages[3],
    pages,
    []
  );
  assert.equal(unsupported, null);
});
