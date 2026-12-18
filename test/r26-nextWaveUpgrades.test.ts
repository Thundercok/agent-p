import test from "node:test";
import assert from "node:assert/strict";
import { reconstructLinesWithColumnOrder, type RawTextItem } from "../src/lib/pdfColumnLayout";
import { buildPageChunks } from "../src/lib/chunker";
import { expandCrossLingualQuery } from "../src/lib/crossLingual";
import { locatePagesLocally } from "../src/lib/localPageLocator";
import { answerQuestionInstantly, bandForConfidence } from "../src/lib/microBrain";
import { buildExtractiveAnswer } from "../src/lib/extractiveAnswer";
import { MULTILINGUAL_SEARCH_MODEL_MAX_BYTES } from "../src/lib/modelConsent";
import type { IndexedPage, PageSignals } from "../src/types";

function rawItem(str: string, x: number, y: number, width: number, fontSize = 10): RawTextItem {
  return { str, transform: [fontSize, 0, 0, fontSize, x, y], width };
}

function emptySignals(overrides: Partial<PageSignals> = {}): PageSignals {
  return {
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
    ...overrides,
  };
}

function makePage(
  page: number,
  text: string,
  headings: string[] = [],
  signals: Partial<PageSignals> = {}
): IndexedPage {
  return {
    page,
    text,
    headings,
    captions: [],
    signals: emptySignals(signals),
  };
}

test("P6b: two-column academic layout de-interleaves left column before right column while keeping full-width title", () => {
  // Simulate a 612pt wide US Letter two-column paper:
  // Full-width title at y=740, then 7 rows of two-column text (left x=60..280, right x=330..550)
  const items: RawTextItem[] = [
    rawItem("BERT: Pre-training of Deep Bidirectional Transformers", 100, 740, 410, 16),
    rawItem("Left col line 1 starts the introduction.", 60, 680, 220, 10),
    rawItem("Right col line 1 discusses experiments.", 330, 680, 220, 10),
    rawItem("Left col line 2 continues seamlessly.", 60, 666, 220, 10),
    rawItem("Right col line 2 reports GLUE scores.", 330, 666, 220, 10),
    rawItem("Left col line 3 defines masked LM.", 60, 652, 220, 10),
    rawItem("Right col line 3 reports SQuAD F1.", 330, 652, 220, 10),
    rawItem("Left col line 4 explains 15% masking.", 60, 638, 220, 10),
    rawItem("Right col line 4 compares with GPT.", 330, 638, 220, 10),
    rawItem("Left col line 5 explains NSP task.", 60, 624, 220, 10),
    rawItem("Right col line 5 gives ablations.", 330, 624, 220, 10),
    rawItem("Left col line 6 concludes method.", 60, 610, 220, 10),
    rawItem("Right col line 6 concludes results.", 330, 610, 220, 10),
    rawItem("Left col line 7 adds fine-tuning.", 60, 596, 220, 10),
    rawItem("Right col line 7 adds future work.", 330, 596, 220, 10),
  ];

  const { lines, isTwoColumn } = reconstructLinesWithColumnOrder(items);
  assert.equal(isTwoColumn, true, "expected two-column detection");
  assert.equal(lines[0].text, "BERT: Pre-training of Deep Bidirectional Transformers");
  const texts = lines.map((l) => l.text);
  const lastLeftIdx = texts.indexOf("Left col line 7 adds fine-tuning.");
  const firstRightIdx = texts.indexOf("Right col line 1 discusses experiments.");
  assert.ok(lastLeftIdx > 0, "expected left column lines to be present");
  assert.ok(
    firstRightIdx > lastLeftIdx,
    `expected all left-column lines before right-column lines, got left=${lastLeftIdx}, right=${firstRightIdx}`
  );
});

test("P6b: single-column text preserves natural top-to-bottom line order", () => {
  const items: RawTextItem[] = [
    rawItem("Chapter 1 Introduction", 72, 720, 300, 14),
    rawItem("This is a standard single-column textbook paragraph.", 72, 690, 450, 10),
    rawItem("Second line of the single-column paragraph.", 72, 676, 430, 10),
  ];
  const { lines, isTwoColumn } = reconstructLinesWithColumnOrder(items);
  assert.equal(isTwoColumn, false);
  assert.equal(lines.length, 3);
  assert.equal(lines[1].text, "This is a standard single-column textbook paragraph.");
});

test("P7: long-book chunking (251-1000p) preserves start, middle, and tail windows on dense pages", () => {
  const longPages: IndexedPage[] = [];
  const startPart = "START_MARKER ".repeat(70);
  const middlePart = "MIDDLE_CONCEPT_MARKER ".repeat(70);
  const tailPart = "TAIL_CONCLUSION_MARKER ".repeat(70);
  for (let i = 1; i <= 320; i++) {
    longPages.push(
      makePage(i, i === 50 ? `${startPart} ${middlePart} ${tailPart}` : `Page ${i} brief text.`)
    );
  }
  const chunks = buildPageChunks(longPages, []);
  const p50Chunks = chunks.filter((c) => c.page === 50);
  assert.equal(p50Chunks.length, 3, `expected 3 balanced windows for 320p book, got ${p50Chunks.length}`);
  const combined = p50Chunks.map((c) => c.text).join(" ");
  assert.ok(combined.includes("START_MARKER"), "missing start window");
  assert.ok(combined.includes("MIDDLE_CONCEPT_MARKER"), "missing middle window on long book");
  assert.ok(combined.includes("TAIL_CONCLUSION_MARKER"), "missing tail window");
});

test("EN<->VI cross-lingual bridge locates English pages for Vietnamese queries and Vietnamese pages for English queries", () => {
  const viToEn = expandCrossLingualQuery("quyền tự do ngôn luận và báo chí", false);
  assert.equal(viToEn.isCrossLingual, true);
  assert.ok(viToEn.terms.includes("freedom"));
  assert.ok(viToEn.terms.includes("expression") || viToEn.terms.includes("opinion"));

  const enToVi = expandCrossLingualQuery("database normalization primary key", true);
  assert.equal(enToVi.isCrossLingual, true);
  assert.ok(enToVi.terms.includes("chuan") || enToVi.phrases.some((p) => p.includes("chuan hoa")));

  const viDoc: IndexedPage[] = [
    makePage(1, "Trang bìa giáo trình Cơ sở dữ liệu.", ["Giáo trình Cơ sở dữ liệu"]),
    makePage(
      2,
      "Chuẩn hóa cơ sở dữ liệu giúp giảm dư thừa dữ liệu. Khóa chính xác định duy nhất mỗi bản ghi trong bảng quan hệ.",
      ["Chương 4: Chuẩn hóa và Khóa chính"]
    ),
    makePage(3, "Lập chỉ mục B-Tree giúp tăng tốc độ truy vấn.", ["Chương 5: Chỉ mục"]),
  ];
  const hits = locatePagesLocally("database normalization primary key", viDoc, [], viDoc.length);
  assert.ok(hits.length > 0, "expected cross-lingual match on Vietnamese doc");
  assert.equal(hits[0].page, 2, `expected p.2 to rank #1, got p.${hits[0].page}`);
});

test("False-premise co-occurrence & References-only abstention rejects unsupported numeric/entity traps", () => {
  const pages: IndexedPage[] = [
    makePage(
      1,
      "BERT pre-training uses masked language modeling where 15% of all WordPiece tokens are masked at random.",
      ["1 Introduction"],
      { hasIntro: true, hasAbstract: true }
    ),
    makePage(
      2,
      "For Next Sentence Prediction (NSP), 50% of the time sentence B is the actual next sentence that follows A, and 50% of the time it is a random sentence.",
      ["3.1 Pre-training BERT"],
      { hasMethod: true }
    ),
    makePage(
      3,
      "We evaluate BERT on GLUE, SQuAD v1.1, and SWAG benchmarks with strong improvements.",
      ["4 Experiments"],
      { hasExperiments: true }
    ),
    makePage(
      4,
      "Yang et al. 2018. HotpotQA: A dataset for diverse, explainable multi-hop question answering. In EMNLP.",
      ["References"],
      { hasReferences: true }
    ),
  ];

  // False premise: "50%" exists on p.2 (for NSP), NOT with "mask" -> must abstain!
  const mask50 = answerQuestionInstantly(
    "Why did BERT mask 50% of tokens instead of 15%?",
    pages[0],
    pages,
    []
  );
  assert.equal(mask50, null, "expected abstention on false-premise 50% masking question");

  // References-only entity: "HotpotQA" only appears in References on p.4 -> must abstain!
  const hotpot = answerQuestionInstantly(
    "What accuracy did BERT achieve on the HotpotQA benchmark?",
    pages[0],
    pages,
    []
  );
  assert.equal(hotpot, null, "expected abstention when benchmark entity only appears in References");

  // Genuine grounded question -> must answer with high confidence and full-sentence highlight!
  const genuine = answerQuestionInstantly(
    "What percentage of WordPiece tokens does BERT mask during pre-training?",
    pages[0],
    pages,
    []
  );
  assert.ok(genuine, "expected grounded answer for real 15% masking question");
  assert.equal(genuine.bullets[0].page, 1);
  assert.ok(typeof genuine.confidence === "number" && genuine.confidence >= 0.65);
  assert.ok(genuine.confidenceBand === "high" || genuine.confidenceBand === "medium");
  assert.ok(
    genuine.bullets[0].highlight.split(/\s+/).length >= 8,
    "expected exact full-sentence highlight anchor (>7 words)"
  );
});

test("Tighter citations and calibrated confidence bands on extractive answers", () => {
  const pages: IndexedPage[] = [
    makePage(
      1,
      "LoRA freezes the pre-trained model weights and injects trainable rank decomposition matrices into each layer of the Transformer architecture.",
      ["1 Introduction"],
      { hasAbstract: true }
    ),
    makePage(
      2,
      "A brief note mentions Transformer architectures in passing without explaining LoRA weights.",
      ["2 Background"]
    ),
  ];

  const ans = buildExtractiveAnswer(
    "How does LoRA modify Transformer layers?",
    [
      { page: 1, score: 85, reason: "LoRA freezes...", highlight: "LoRA freezes" },
      { page: 2, score: 18, reason: "Transformer architectures", highlight: "Transformer" },
    ],
    pages,
    []
  );
  assert.ok(ans);
  assert.ok(typeof ans.confidence === "number" && ans.confidence > 0 && ans.confidence <= 1);
  assert.equal(ans.confidenceBand, bandForConfidence(ans.confidence));
  assert.ok(
    ans.citations.every((c) => c.page === 1),
    `expected tight citation on p.1 only, got pages ${ans.citations.map((c) => c.page).join(",")}`
  );
  assert.ok(MULTILINGUAL_SEARCH_MODEL_MAX_BYTES < 10_000_000);
});
