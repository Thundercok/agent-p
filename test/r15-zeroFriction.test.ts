import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { resolveDocumentReference } from "../src/lib/microBrain";
import { buildExtractiveAnswer } from "../src/lib/extractiveAnswer";
import type { ExtractedPdfTable, IndexedPage, OutlineItem, PageMatch } from "../src/types";

function makePage(
  page: number,
  text: string,
  opts?: {
    headings?: string[];
    captions?: string[];
    tables?: ExtractedPdfTable[];
    equationScore?: number;
  }
): IndexedPage {
  return {
    page,
    text,
    headings: opts?.headings ?? [],
    captions: opts?.captions ?? [],
    tables: opts?.tables,
    signals: {
      hasAbstract: /\babstract\b/i.test(text),
      hasIntro: /\bintroduction\b/i.test(text),
      hasMethod: /\bmethod\b/i.test(text),
      hasExperiments: /\bexperiment\b/i.test(text),
      hasConclusion: /\bconclusion\b/i.test(text),
      hasLimitations: /\blimitation\b/i.test(text),
      hasRelatedWork: /\brelated work\b/i.test(text),
      hasReferences: /\breferences\b/i.test(text),
      hasAppendix: /\bappendix\b/i.test(text),
      tableCount: opts?.tables?.length ?? 0,
      figureCount: /\bfigure\s*\d+/i.test(text) ? 1 : 0,
      equationScore: opts?.equationScore ?? 0,
      citationCount: 0,
    },
  };
}

const SAMPLE_TABLE_1: ExtractedPdfTable = {
  id: "p2-t1",
  page: 2,
  caption: "Table 1: Compression accuracy and latency across quantization levels",
  headers: ["Method", "Accuracy", "Latency"],
  rows: [
    ["FP16 Baseline", "92.4%", "18.2 ms"],
    ["INT8 Static", "91.8%", "7.4 ms"],
    ["INT4 Group", "90.6%", "4.1 ms"],
  ],
  bbox: { x: 48, y: 260, width: 420, height: 110 },
  confidence: 0.92,
  numericCellCount: 6,
};

const SAMPLE_TABLE_2: ExtractedPdfTable = {
  id: "p3-t1",
  page: 3,
  caption: "Table 2: Memory footprint on mobile browsers",
  headers: ["Engine", "RAM", "Load"],
  rows: [
    ["Static 2M", "4.2 MB", "45 ms"],
    ["Neural 135M", "168 MB", "1420 ms"],
  ],
  bbox: { x: 48, y: 280, width: 420, height: 90 },
  confidence: 0.9,
  numericCellCount: 4,
};

const DOC_PAGES: IndexedPage[] = [
  makePage(
    1,
    "1 Introduction. Local-first document intelligence removes server latency and preserves privacy.",
    { headings: ["1 Introduction"] }
  ),
  makePage(
    2,
    "2 Method and Experiment 1. The attention score is computed via E(q, k) = (q · k) / sqrt(d) for each token pair. Experiment 1 evaluates quantization accuracy on three benchmarks. Method Accuracy Latency FP16 Baseline 92.4% 18.2 ms INT8 Static 91.8% 7.4 ms INT4 Group 90.6% 4.1 ms. Table 1: Compression accuracy and latency across quantization levels. INT8 Static preserves 91.8% accuracy while cutting latency more than in half.",
    {
      headings: ["2 Method and Experiment 1"],
      captions: [
        "Table 1: Compression accuracy and latency across quantization levels",
        "Figure 1: Pipeline overview of deterministic retrieval",
      ],
      tables: [SAMPLE_TABLE_1],
      equationScore: 3,
    }
  ),
  makePage(
    3,
    "3 Experiment 2: Browser Memory Evaluation. Experiment 2 measures peak memory across Safari, Firefox, and Chromium under 500-page textbooks. Table 2: Memory footprint on mobile browsers. Static embeddings use only 4.2 MB of RAM.",
    {
      headings: ["3 Experiment 2: Browser Memory Evaluation"],
      captions: [
        "Table 2: Memory footprint on mobile browsers",
        "Figure 2: Memory usage over 200 queries",
      ],
      tables: [SAMPLE_TABLE_2],
    }
  ),
  makePage(
    4,
    "4 Conclusion. Combining deterministic structure with compact static embeddings delivers near-instant answers on ordinary web browsers.",
    { headings: ["4 Conclusion"] }
  ),
];

const DOC_OUTLINE: OutlineItem[] = [
  { title: "1 Introduction", page: 1, level: 0 },
  { title: "2 Method and Experiment 1", page: 2, level: 0 },
  { title: "3 Experiment 2: Browser Memory Evaluation", page: 3, level: 0 },
  { title: "4 Conclusion", page: 4, level: 0 },
];

test("resolveDocumentReference resolves relative 'the previous equation' from page 4 back to page 2", () => {
  const brief = resolveDocumentReference(
    "Explain the previous equation",
    DOC_PAGES[3],
    DOC_PAGES,
    DOC_OUTLINE
  );
  assert.ok(brief, "should resolve the previous equation");
  assert.equal(brief.scope, "crossref");
  assert.equal(brief.bullets[0].page, 2);
  assert.match(brief.bullets[0].sentence, /E\(q, k\)/);
});

test("resolveDocumentReference resolves ordinal 'the second experiment' to page 3", () => {
  const brief = resolveDocumentReference(
    "What did the second experiment measure?",
    DOC_PAGES[0],
    DOC_PAGES,
    DOC_OUTLINE
  );
  assert.ok(brief, "should resolve the second experiment");
  assert.equal(brief.bullets[0].page, 3);
  assert.match(brief.bullets[0].sentence, /Experiment 2/);
});

test("resolveDocumentReference resolves 'this table' on page 2 and 'the last section' to page 4", () => {
  const thisTable = resolveDocumentReference(
    "What does this table show?",
    DOC_PAGES[1],
    DOC_PAGES,
    DOC_OUTLINE
  );
  assert.ok(thisTable);
  assert.equal(thisTable.tables?.[0]?.id, "p2-t1");
  assert.equal(thisTable.tables?.[0]?.page, 2);

  const lastSection = resolveDocumentReference(
    "Summarize the last section",
    DOC_PAGES[0],
    DOC_PAGES,
    DOC_OUTLINE
  );
  assert.ok(lastSection);
  assert.equal(lastSection.bullets[0].page, 4);
  assert.match(lastSection.referencedLabel || "", /Conclusion/);
});

test("resolveDocumentReference resolves 'the next figure' forward from page 2 to Figure 2 on page 3", () => {
  const nextFig = resolveDocumentReference(
    "Jump to the next figure",
    DOC_PAGES[1],
    DOC_PAGES,
    DOC_OUTLINE
  );
  assert.ok(nextFig);
  assert.equal(nextFig.bullets[0].page, 3);
  assert.match(nextFig.referencedLabel || "", /Figure 2/);
});

test("buildExtractiveAnswer attaches structured tables and strips flattened table-row duplication", () => {
  const matches: PageMatch[] = [
    {
      page: 2,
      score: 12,
      reason: "Compression accuracy",
      highlight: "INT8 Static",
      role: "table",
    },
  ];
  const answer = buildExtractiveAnswer(
    "INT8 Static latency compression accuracy",
    matches,
    DOC_PAGES,
    DOC_OUTLINE
  );
  assert.ok(answer, "should build extractive answer");
  assert.ok(answer.tables && answer.tables.length > 0, "should attach structured ExtractedPdfTable");
  assert.equal(answer.tables![0].id, "p2-t1");
  for (const cite of answer.citations) {
    assert.ok(
      !cite.sentence.includes("Method Accuracy Latency FP16 Baseline"),
      `flattened table cells should not pollute citation sentence: ${cite.sentence}`
    );
  }
});

test("GitHub Pages service worker handles bare subpath navigation without trailing slash and ships .nojekyll", () => {
  const swPath = path.resolve(process.cwd(), "public/sw.js");
  const swCode = fs.readFileSync(swPath, "utf8");
  const ctx: Record<string, unknown> = { URL };
  vm.runInNewContext(swCode, ctx);
  const strategyFor = ctx.strategyFor as (
    pathname: string,
    scopePath: string,
    isNavigate: boolean
  ) => string;

  assert.equal(strategyFor("/agent-p", "/agent-p/", true), "page");
  assert.equal(strategyFor("/agent-p/", "/agent-p/", true), "page");
  assert.equal(strategyFor("/agent-p/index.html", "/agent-p/", true), "page");
  assert.equal(strategyFor("/agent-p/mcs.pdf", "/agent-p/", true), "none");
  assert.equal(strategyFor("/other", "/agent-p/", true), "none");

  const nojekyllPath = path.resolve(process.cwd(), "public/.nojekyll");
  assert.ok(fs.existsSync(nojekyllPath), "public/.nojekyll must exist for GitHub Pages");
});
