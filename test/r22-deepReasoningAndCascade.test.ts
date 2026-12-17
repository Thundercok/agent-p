import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import type { ExtractedPdfTable, IndexedPage, OutlineItem } from "../src/types";
import { buildIndexedPageFromRawText } from "../src/lib/pageSignals";
import {
  answerTableSuperlativeQuery,
  synthesizeTradeoffs,
  verifyClaimAgainstPdf,
} from "../src/lib/deepReasoning";
import { buildExtractiveAnswer } from "../src/lib/extractiveAnswer";
import { locatePagesLocally } from "../src/lib/localPageLocator";
import { answerQuestionInstantly } from "../src/lib/microBrain";
import { findAllHighlightSpans, normalizeForMatch } from "../src/lib/spanMatch";

function mkPage(
  page: number,
  text: string,
  tables?: ExtractedPdfTable[]
): IndexedPage {
  const base = buildIndexedPageFromRawText(page, text);
  return tables ? { ...base, tables } : base;
}

const BENCHMARK_TABLE: ExtractedPdfTable = {
  id: "tbl-8-0",
  page: 8,
  caption: "Table 2: Machine translation quality and training cost on WMT 2014.",
  headers: ["Model", "EN-DE BLEU", "EN-FR BLEU", "Training Cost (FLOPs)"],
  rows: [
    ["ByteNet", "23.75", "39.2", "1.0e20"],
    ["ConvS2S", "25.16", "40.46", "9.6e18"],
    ["Transformer (base)", "27.3", "38.1", "3.3e18"],
    ["Transformer (big)", "28.4", "41.8", "2.3e19"],
  ],
  confidence: 0.92,
  bbox: { x: 40, y: 120, width: 500, height: 190 },
  numericCellCount: 12,
};

const OUTLINE: OutlineItem[] = [
  { title: "1 Introduction", page: 1, level: 0 },
  { title: "2 Architecture", page: 2, level: 0 },
  { title: "3 Results & Discussion", page: 8, level: 0 },
];

const PAGES: IndexedPage[] = [
  mkPage(
    1,
    "1 Introduction\nWe propose a new simple network architecture, the Transformer, based solely on attention mechanisms, dispensing with recurrence and convolutions entirely. Self-attention enables significantly more parallelization during training than recurrent models."
  ),
  mkPage(
    2,
    "2 Architecture\nThe Transformer architecture uses stacked multi-head self-attention and point-wise feed-forward layers. Merge sort is a stable sorting algorithm with O(n log n) worst-case time complexity."
  ),
  mkPage(
    3,
    "Deadlock Conditions\nDeadlock cannot occur without circular wait, mutual exclusion, hold and wait, and no preemption all holding simultaneously. Quicksort achieves O(n log n) average time only if the pivot splits the input reasonably evenly."
  ),
  mkPage(
    4,
    "Self-Attention Trade-offs\nA key advantage of self-attention is constant O(1) sequential path length between distant tokens, which makes it much faster to train in parallel on GPUs."
  ),
  mkPage(
    5,
    "Memory Bottlenecks\nHowever, a major limitation of self-attention is its quadratic O(n^2) memory overhead with respect to sequence length, making very long sequences expensive."
  ),
  mkPage(
    8,
    "3 Results & Discussion\nTable 2: Machine translation quality and training cost on WMT 2014. On WMT 2014 English-to-German, the big Transformer model outperforms all previously reported models.",
    [BENCHMARK_TABLE]
  ),
];

test("Cross-table superlative QA answers highest score AND lowest cost with runner-up", () => {
  const maxHit = answerTableSuperlativeQuery(
    "Which model achieved the highest EN-DE BLEU?",
    PAGES,
    OUTLINE
  );
  assert.ok(maxHit, "Expected superlative max result");
  assert.equal(maxHit.fact.page, 8);
  assert.match(maxHit.fact.value ?? "", /Transformer \(big\).*28\.4/);
  assert.match(maxHit.fact.value ?? "", /Transformer \(base\)/);

  const minCostHit = answerTableSuperlativeQuery(
    "Which model has the best training cost?",
    PAGES,
    OUTLINE
  );
  assert.ok(minCostHit, "Expected polarity-aware lowest training cost winner");
  assert.equal(minCostHit.fact.page, 8);
  assert.match(minCostHit.fact.value ?? "", /Transformer \(base\).*3\.3e18/);
});

test("Grounded Yes/No claim verifier distinguishes supported, contradicted, double-negated, and conditional claims", () => {
  const negated = verifyClaimAgainstPdf(
    "Does the Transformer use recurrence?",
    PAGES,
    OUTLINE
  );
  assert.ok(negated);
  assert.equal(negated.kind, "verdict");
  assert.equal(negated.page, 1);
  assert.match(negated.value ?? "", /^No\b/i);

  const supported = verifyClaimAgainstPdf(
    "Is merge sort stable?",
    PAGES,
    OUTLINE
  );
  assert.ok(supported);
  assert.equal(supported.kind, "verdict");
  assert.equal(supported.page, 2);
  assert.match(supported.value ?? "", /^Yes\b/i);

  const doubleNeg = verifyClaimAgainstPdf(
    "Can deadlock occur without circular wait?",
    PAGES,
    OUTLINE
  );
  assert.ok(doubleNeg);
  assert.equal(doubleNeg.page, 3);
  assert.match(doubleNeg.value ?? "", /^No\b/i);

  const cond = verifyClaimAgainstPdf(
    "Does quicksort achieve average time?",
    PAGES,
    OUTLINE
  );
  assert.ok(cond);
  assert.equal(cond.page, 3);
  assert.match(cond.value ?? "", /^Conditional/i);
});

test("Pros & Cons trade-off synthesizer mines strengths and limitations across separate pages", () => {
  const tradeoffs = synthesizeTradeoffs(
    "What are the pros and cons of self-attention?",
    PAGES,
    OUTLINE
  );
  assert.ok(tradeoffs, "Expected two-sided trade-off synthesis");
  assert.equal(tradeoffs.sideA.page, 4);
  assert.match(tradeoffs.sideA.sentence, /advantage|faster|parallel/i);
  assert.equal(tradeoffs.sideB.page, 5);
  assert.match(tradeoffs.sideB.sentence, /limitation|quadratic|memory overhead/i);

  // Also wired into buildExtractiveAnswer
  const matches = locatePagesLocally("pros and cons of self-attention", PAGES, OUTLINE, 8);
  const answer = buildExtractiveAnswer("pros and cons of self-attention", matches, PAGES, OUTLINE);
  assert.ok(answer?.comparison);
  assert.equal(answer.comparison.sideA.page, 4);
  assert.equal(answer.comparison.sideB.page, 5);
});

test("Document-adaptive typo self-repair recovers misspelled technical queries against PDF vocabulary", () => {
  const matches = locatePagesLocally("tranformer architecure", PAGES, OUTLINE, 8);
  assert.ok(matches.length > 0, "Expected typo-repaired matches");
  assert.ok(
    matches[0].page === 1 || matches[0].page === 2,
    `Expected Transformer architecture page (1 or 2), got p. ${matches[0].page}`
  );

  // Follow-up QA also surfaces grounded verdicts & superlative winners
  const followUp = answerQuestionInstantly(
    "Which model has the highest EN-FR BLEU?",
    PAGES[0],
    PAGES,
    OUTLINE
  );
  assert.ok(followUp?.directFact);
  assert.match(followUp.directFact.value ?? "", /Transformer \(big\).*41\.8/);
});

test("findAllHighlightSpans returns all non-overlapping simultaneous matches in reading order", () => {
  const rawSpans = [
    "Self-attention",
    "connects",
    "all positions.",
    "Next paragraph",
    "explains",
    "self-attention",
    "scaling.",
    "Finally,",
    "self-attention",
    "layers stack.",
  ];
  const normSpans = rawSpans.map((s) => normalizeForMatch(s));

  const hits = findAllHighlightSpans(normSpans, "self-attention");
  assert.equal(hits.length, 3, "Expected all 3 occurrences of self-attention");
  assert.deepEqual(
    hits.map((h) => h.start),
    [0, 5, 8],
    "Expected simultaneous matches sorted in top-to-bottom reading order"
  );

  // Multi-word phrase repeated twice
  const multiSpans = [
    "The", "Transformer", "architecture", "uses", "attention.",
    "Later,", "the", "Transformer", "architecture", "scales", "well.",
  ].map((s) => normalizeForMatch(s));
  const multiHits = findAllHighlightSpans(multiSpans, "Transformer architecture");
  assert.equal(multiHits.length, 2, "Expected both occurrences of multi-word phrase");
  assert.ok(multiHits[0].end < multiHits[1].start, "Expected strictly non-overlapping ranges");
});

test("ContinuousPdfViewer and index.css wire cascading simultaneous highlight entrance cleanly", () => {
  const viewerSrc = fs.readFileSync(
    path.resolve("src/components/ContinuousPdfViewer.tsx"),
    "utf8"
  );
  const cssSrc = fs.readFileSync(path.resolve("src/index.css"), "utf8");

  assert.match(viewerSrc, /findAllHighlightSpans/);
  assert.match(viewerSrc, /pdf-match-cascade/);
  assert.match(viewerSrc, /--match-cascade-delay/);
  assert.match(viewerSrc, /pdf-match-span-secondary/);
  assert.match(viewerSrc, /computeCascadeDelayMs/);

  assert.match(cssSrc, /@keyframes pdfMatchCascade/);
  assert.match(cssSrc, /\.textLayer \.pdf-match-cascade/);
  assert.match(cssSrc, /\.textLayer \.pdf-match-span-secondary/);
  assert.match(cssSrc, /prefers-reduced-motion:\s*reduce[\s\S]*pdf-match-cascade/);
});
