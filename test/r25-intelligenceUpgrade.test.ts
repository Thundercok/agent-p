import test from "node:test";
import assert from "node:assert/strict";
import type { IndexedPage, OutlineItem, PageVectorEntry } from "../src/types";
import { getIncrementalBm25 } from "../src/lib/documentCorpus";
import { extractTablesFromSpans, type RawSpanGeometry } from "../src/lib/tableExtractor";
import { locatePagesLocally } from "../src/lib/localPageLocator";
import { TinyLmClient, queryHasVietnamese } from "../src/lib/tinyLmClient";
import {
  answerQuestionInstantly,
  collectClosestCandidatePages,
} from "../src/lib/microBrain";
import { toInt8, type StaticModel } from "../src/lib/staticEmbedder";

const emptySignals = {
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

function makePage(page: number, text: string, headings: string[] = []): IndexedPage {
  return {
    page,
    text,
    headings,
    captions: [],
    signals: { ...emptySignals },
  };
}

function makeFakeModel(): StaticModel {
  const vocab = new Map<string, number>([
    ["attention", 0],
    ["transformer", 1],
    ["gradient", 2],
    ["optimizer", 3],
    ["ket", 4],
    ["luan", 5],
  ]);
  const dim = 4;
  const weights = new Float32Array([
    1, 0, 0, 0,
    0.9, 0.2, 0, 0,
    0, 1, 0, 0,
    0, 0.9, 0.2, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  ]);
  return {
    dim,
    vocab,
    weights,
    unkId: -1,
    maxTokenLen: 16,
  } as unknown as StaticModel;
}

test("r25: isolates incremental BM25 cache buckets by tokenizer reference", () => {
  const pages = [
    makePage(1, "Transformer attention layers scale quadratically."),
    makePage(2, "Gradient descent optimizes convex functions."),
  ];
  const tokA = (s: string) => s.toLowerCase().split(/\W+/).filter(Boolean);
  const tokB = (s: string) =>
    s
      .toLowerCase()
      .split(/\W+/)
      .filter(Boolean)
      .map((w) => w.slice(0, 4));

  const idxA = getIncrementalBm25(pages, tokA);
  const idxB = getIncrementalBm25(pages, tokB);

  assert.notEqual(idxA, idxB);
  assert.equal(idxA.df.has("transformer"), true);
  assert.equal(idxB.df.has("tran"), true);
  assert.equal(idxB.df.has("transformer"), false);
});

test("r25: rejects uncaptioned aligned math derivations while preserving real data tables", () => {
  const mathSpans: RawSpanGeometry[] = [
    { str: "∇f(x) = A^T (Ax - b)", x: 100, y: 700, width: 120, height: 11, fontSize: 10 },
    { str: "(3.1)", x: 460, y: 700, width: 25, height: 11, fontSize: 10 },
    { str: "f(x_k) ≤ f(x*) + ε", x: 100, y: 682, width: 110, height: 11, fontSize: 10 },
    { str: "(3.2)", x: 460, y: 682, width: 25, height: 11, fontSize: 10 },
    { str: "∑ α_i g_i = 0", x: 100, y: 664, width: 90, height: 11, fontSize: 10 },
    { str: "(3.3)", x: 460, y: 664, width: 25, height: 11, fontSize: 10 },
  ];
  assert.equal(extractTablesFromSpans(mathSpans, 12).length, 0);

  const dataSpans: RawSpanGeometry[] = [
    { str: "Model", x: 60, y: 700, width: 45, height: 10, fontSize: 10 },
    { str: "BLEU", x: 200, y: 700, width: 35, height: 10, fontSize: 10 },
    { str: "FLOPs", x: 310, y: 700, width: 40, height: 10, fontSize: 10 },

    { str: "Transformer (base)", x: 60, y: 684, width: 95, height: 10, fontSize: 10 },
    { str: "27.3 ± 0.2", x: 200, y: 684, width: 55, height: 10, fontSize: 10 },
    { str: "3.3 × 10^18", x: 310, y: 684, width: 65, height: 10, fontSize: 10 },

    { str: "Transformer (big)", x: 60, y: 668, width: 90, height: 10, fontSize: 10 },
    { str: "28.4 ± 0.1", x: 200, y: 668, width: 55, height: 10, fontSize: 10 },
    { str: "2.3 × 10^19", x: 310, y: 668, width: 65, height: 10, fontSize: 10 },
  ];
  const extracted = extractTablesFromSpans(dataSpans, 8);
  assert.equal(extracted.length, 1);
  assert.ok(extracted[0].rows[1][1].includes("28.4"));
});

test("r25: dampens ubiquitous-term outline bleed so actual BM25 target page wins", () => {
  const pages: IndexedPage[] = [];
  for (let p = 1; p <= 12; p++) {
    pages.push(
      makePage(
        p,
        p === 9
          ? "The Jacobian matrix derivative of the softmax vector uses Kronecker delta terms for elementwise matrix derivatives."
          : `This chapter introduces general matrix derivative notation and basic linear algebra rules on page ${p}.`
      )
    );
  }
  const outline: OutlineItem[] = [
    { title: "1. Matrix Derivatives", page: 2, level: 0 },
    { title: "2. Matrix Calculus Identities", page: 6, level: 0 },
  ];

  const hits = locatePagesLocally("matrix derivative softmax Kronecker", pages, outline, 12);
  assert.equal(hits[0]?.page, 9);
});

test("r25: searchHybrid honors limit and gates English Potion off for Vietnamese queries/docs", async () => {
  const model = makeFakeModel();
  const client = new TinyLmClient({}, { loadSearchModel: async () => model });
  await client.init();

  const enPages: IndexedPage[] = Array.from({ length: 10 }, (_, idx) =>
    makePage(
      idx + 1,
      `Page ${idx + 1} discusses attention mechanisms and transformer scaling factor ${idx + 1}.`
    )
  );
  const vecs: PageVectorEntry[] = enPages.map((p) => ({
    page: p.page,
    chunkIndex: 0,
    heading: "",
    text: p.text,
    vector: toInt8(new Float32Array([1, 0, 0, 0])),
  }));

  const top8 = await client.searchHybrid("attention transformer", enPages, [], 10, vecs, {
    limit: 8,
  });
  assert.ok(top8.length > 5 && top8.length <= 8, `expected 6..8 results, got ${top8.length}`);

  assert.equal(queryHasVietnamese("kết luận về giải thuật"), true);
  assert.equal(queryHasVietnamese("attention mechanism"), false);

  const viPages = [
    makePage(1, "Trang đầu giới thiệu tổng quan bài toán học máy và dữ liệu huấn luyện trong tài liệu này."),
    makePage(2, "Kết luận: giải thuật tối ưu hóa hội tụ nhanh và ổn định trên nhiều tập dữ liệu tiếng Việt."),
  ];
  const adversarialVecs: PageVectorEntry[] = [
    { page: 1, chunkIndex: 0, heading: "", text: viPages[0].text, vector: toInt8(new Float32Array([1, 1, 1, 1])) },
    { page: 2, chunkIndex: 0, heading: "", text: viPages[1].text, vector: toInt8(new Float32Array([0, 0, 0, 0])) },
  ];
  const viHits = await client.searchHybrid(
    "kết luận hội tụ ổn định",
    viPages,
    [],
    2,
    adversarialVecs
  );
  assert.equal(viHits[0]?.page, 2);
  assert.deepEqual(client.getTopSemanticPages("kết luận hội tụ", adversarialVecs, 5), []);
});

test("r25: abstains honestly on ungrounded entities, false percentages, and off-topic traps while exposing closest pages", () => {
  const pages = [
    makePage(
      1,
      "Abstract: We propose the Transformer, a network architecture based solely on attention mechanisms. We evaluate the Transformer on WMT 2014 English-to-German and English-to-French translation."
    ),
    makePage(
      2,
      "Pre-training details: During masked language modeling we randomly mask 15% of input tokens and predict them from bidirectional context."
    ),
    makePage(
      3,
      "Architecture: Each encoder layer has a multi-head self-attention sub-layer and a position-wise feed-forward network."
    ),
    makePage(
      4,
      "Experiments: On WMT 2014 English-to-German translation, the big Transformer model achieves 28.4 BLEU and outperforms all previously reported models."
    ),
  ];

  // 1. Answerable book-wide question asked while viewing Page 1 must NOT be hijacked by Page 1 abstract
  const grounded = answerQuestionInstantly(
    "What BLEU score did the big Transformer achieve on WMT 2014 English-to-German?",
    pages[0],
    pages,
    []
  );
  assert.ok(grounded, "expected grounded answer");
  assert.ok(
    grounded!.bullets.some((b) => b.page === 4) || grounded!.directFact?.page === 4,
    "expected page 4 citation rather than Page 1 abstract hijack"
  );

  // 2. Topical trap with ungrounded proper entity ("Chinese") -> MUST abstain
  assert.equal(
    answerQuestionInstantly(
      "What BLEU score did the Transformer achieve on WMT 2014 English-to-Chinese?",
      pages[0],
      pages,
      []
    ),
    null
  );

  // 3. Topical trap with ungrounded acronym ("CO2") -> MUST abstain
  assert.equal(
    answerQuestionInstantly(
      "What CO2 emissions did Transformer produce during training?",
      pages[0],
      pages,
      []
    ),
    null
  );

  // 4. False-premise percentage ("50%" when PDF only mentions 15%) -> MUST abstain
  assert.equal(
    answerQuestionInstantly(
      "Why did the model mask 50% of input tokens during pre-training?",
      pages[0],
      pages,
      []
    ),
    null
  );

  // 5. Completely off-topic query -> MUST abstain
  assert.equal(
    answerQuestionInstantly("What is the melting point of titanium?", pages[0], pages, []),
    null
  );

  // 6. Closest candidate pages helper surfaces nearest WMT 2014 BLEU page for inspection
  const closest = collectClosestCandidatePages(
    "What BLEU score did the Transformer achieve on WMT 2014 English-to-Chinese?",
    pages,
    [],
    [],
    undefined,
    3
  );
  assert.ok(closest.length > 0);
  assert.ok(closest.some((c) => c.page === 4 || c.page === 1));
});
