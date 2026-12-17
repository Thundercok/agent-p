import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  LIGHTWEIGHT_MODULE_LIMIT_BYTES,
  OCR_ENGINE_BYTES,
  SEARCH_MODEL_BYTES,
} from "../src/lib/modelConsent";
import {
  isLikelyScannedPage,
  LocalOcrClient,
  prioritizeScannedPages,
} from "../src/lib/ocrEngine";
import { buildIndexedPageFromRawText } from "../src/lib/pageSignals";
import {
  buildSemanticQueryClusters,
  decomposeMultiIntentQuery,
  synthesizeMultiIntentCitations,
} from "../src/lib/semanticClusters";
import { locatePagesLocally } from "../src/lib/localPageLocator";
import type { IndexedPage, OcrState, OutlineItem, PageSignals } from "../src/types";

const BASE_SIGNALS: PageSignals = {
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

function makePage(page: number, text: string, headings: string[] = [], ocrExtracted = false): IndexedPage {
  return {
    page,
    text,
    headings,
    captions: [],
    signals: { ...BASE_SIGNALS },
    extracted: true,
    ...(ocrExtracted ? { ocrExtracted: true } : {}),
  };
}

test("lightweight preloaded modules (smart search + local OCR) stay well under the 30 MB budget", () => {
  assert.ok(SEARCH_MODEL_BYTES < LIGHTWEIGHT_MODULE_LIMIT_BYTES);
  assert.ok(OCR_ENGINE_BYTES < LIGHTWEIGHT_MODULE_LIMIT_BYTES);
  assert.ok(
    SEARCH_MODEL_BYTES + OCR_ENGINE_BYTES < LIGHTWEIGHT_MODULE_LIMIT_BYTES,
    "combined lightweight preload footprint must stay under 30 MB"
  );
});

test("scanned-page detection, outward priority ordering, and OCR text structuring work cleanly", () => {
  const pages: IndexedPage[] = [
    makePage(1, "Chapter 1 Introduction to Linear Algebra and vector spaces in Euclidean geometry."),
    makePage(2, "2"), // scanned page (only page number)
    makePage(3, ""), // scanned page
    makePage(4, "Section 1.2 Matrices and linear transformations across finite dimensional spaces."),
    makePage(5, "   "), // scanned page
    makePage(6, "Recovered via OCR", [], true), // already OCR'd -> skipped
  ];

  assert.equal(isLikelyScannedPage(pages[0]), false);
  assert.equal(isLikelyScannedPage(pages[1]), true);
  assert.equal(isLikelyScannedPage(pages[2]), true);
  assert.equal(isLikelyScannedPage(pages[5]), false);

  // Starting from page 4, page 3 and 5 are distance 1 (3 first), then page 2 is distance 2
  const queue = prioritizeScannedPages(pages, 4);
  assert.deepEqual(queue, [3, 5, 2]);

  // Raw OCR output gets headings, captions, and structural signals rebuilt automatically
  const rebuilt = buildIndexedPageFromRawText(
    3,
    "Chapter 2 Eigenvalues\nTable 1 Spectral radii across matrices\nConclusion\nAn eigenvalue satisfies Av = λv for a nonzero vector v."
  );
  assert.equal(rebuilt.ocrExtracted, true);
  assert.ok(rebuilt.headings.some((h) => h.includes("Chapter 2 Eigenvalues")));
  assert.ok(rebuilt.captions.some((c) => c.includes("Table 1")));
  assert.equal(rebuilt.signals.hasConclusion, true);
  assert.ok(rebuilt.signals.equationScore >= 1);
});

test("LocalOcrClient emits live preload progress and auto-unloads worker after idle timeout", async () => {
  const states: OcrState[] = [];
  let terminated = 0;

  const client = new LocalOcrClient({
    idleUnloadMs: 40,
    onStateChange: (st) => states.push(st),
    createWorkerFn: async (_lang, onProgress) => {
      onProgress(25);
      onProgress(70);
      return {
        recognize: async () => ({ data: { text: "Scanned theorem text" } }),
        terminate: async () => {
          terminated++;
        },
      };
    },
  });

  await client.preload("eng");
  assert.equal(client.isReady(), true);
  assert.ok(states.some((s) => s.phase === "preloading" && s.downloadPct === 25));
  assert.ok(states.some((s) => s.phase === "preloading" && s.downloadPct === 70));
  assert.ok(states.some((s) => s.phase === "ready" && s.downloadPct === 100));

  await new Promise((r) => setTimeout(r, 90));
  assert.equal(terminated, 1);
  assert.equal(client.isReady(), false);
  client.dispose();
});

test("semantic query clustering decomposes multi-intent prompts and discovers cross-chapter clusters", () => {
  // Atomic comparisons/phrases stay atomic
  const atomic = decomposeMultiIntentQuery("compare time and space complexity");
  assert.equal(atomic.length, 1);

  // Multi-intent prompt splits cleanly and carries topic context to trailing role clauses
  const parts = decomposeMultiIntentQuery("deadlock definition, proof, and exercises");
  assert.equal(parts.length, 3);
  assert.equal(parts[0].kind, "definition");
  assert.equal(parts[1].kind, "proof");
  assert.equal(parts[2].kind, "exercise");
  assert.ok(parts[1].cleaned.includes("deadlock"));
  assert.ok(parts[2].cleaned.includes("deadlock"));

  const outline: OutlineItem[] = [
    { title: "Chapter 2 Foundations of Concurrency", page: 1, level: 0 },
    { title: "Chapter 5 Formal Deadlock Proofs", page: 10, level: 0 },
    { title: "Chapter 8 Practice Exercises", page: 20, level: 0 },
  ];
  const pages: IndexedPage[] = Array.from({ length: 28 }, (_, i) =>
    makePage(i + 1, `General operating system concepts discussed on page ${i + 1}.`)
  );
  pages[2] = makePage(
    3,
    "Definition 2.1: Deadlock is defined as a permanent wait state where every process holds a resource requested by another process.",
    ["2.1 Deadlock Definition"]
  );
  pages[11] = makePage(
    12,
    "Theorem 5.2 (Deadlock Characterization). Proof: By induction on the resource allocation graph, a deadlock cycle requires circular wait.",
    ["5.2 Formal Proof of Deadlock"]
  );
  pages[21] = makePage(
    22,
    "Exercises 8.1\n1. Construct a deadlock scenario with three processes and two mutex locks.\n2. Show how lock ordering prevents deadlock.",
    ["Exercises 8.1"]
  );

  const baseMatches = locatePagesLocally("deadlock definition, proof, and exercises", pages, outline, 28);
  const clusters = buildSemanticQueryClusters(
    "deadlock definition, proof, and exercises",
    pages,
    outline,
    28,
    baseMatches
  );

  assert.ok(clusters.length >= 3, `expected >= 3 conceptual clusters, got ${clusters.length}`);
  const clusterPages = clusters.map((c) => c.items[0]?.page);
  assert.ok(clusterPages.includes(3), "should cluster definition on p. 3");
  assert.ok(clusterPages.includes(12), "should cluster proof on p. 12");
  assert.ok(clusterPages.includes(22), "should cluster exercises on p. 22");

  // Multi-intent citation synthesizer balances evidence across all 3 chapters
  const citations = synthesizeMultiIntentCitations(clusters);
  assert.equal(citations.length, 3);
  assert.deepEqual(
    new Set(citations.map((c) => c.page)),
    new Set([3, 12, 22])
  );
});

test("ReaderLens spring expansion classes and reduced-motion guard are wired cleanly", () => {
  const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
  const lens = readFileSync(new URL("../src/components/ReaderLens.tsx", import.meta.url), "utf8");
  assert.match(css, /\.lens-spring-shell\s*\{/);
  assert.match(css, /\.lens-spring-grid\s*\{/);
  assert.match(css, /@keyframes lensViewSpring/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.lens-spring-shell/);
  assert.match(lens, /lens-spring-shell/);
  assert.match(lens, /lens-spring-grid/);
  assert.match(lens, /data-lens-depth=/);
});
