import test from "node:test";
import assert from "node:assert/strict";
import {
  alignQueryToDocumentVocabulary,
  buildQueryIntelligencePlan,
  decomposeHardQueryFacets,
  expandVagueConceptBridge,
  parseRelationalPrompt,
  stripConversationalNoise,
} from "../src/lib/queryIntelligence";
import { locatePagesLocally } from "../src/lib/localPageLocator";
import { answerQuestionInstantly } from "../src/lib/microBrain";
import type { IndexedPage, OutlineItem, PageSignals } from "../src/types";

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

function makePage(page: number, text: string, headings: string[] = []): IndexedPage {
  return {
    page,
    text,
    headings,
    captions: [],
    signals: { ...BASE_SIGNALS },
    extracted: true,
  };
}

test("vague everyday & metaphorical prompts bridge to exact academic pages (EN + VI)", () => {
  const outline: OutlineItem[] = [
    { title: "Chapter 1 Limits and Continuity", page: 1, level: 0 },
    { title: "Section 6.2 Volumes of Revolution", page: 10, level: 0 },
    { title: "Section 6.4 Arc Length of a Curve", page: 20, level: 0 },
    { title: "Section 6.5 Surface Area of Revolution", page: 30, level: 0 },
    { title: "Chapter 8 Concurrency and Deadlock", page: 40, level: 0 },
    { title: "Chapter 9 Overfitting and Generalization", page: 50, level: 0 },
  ];

  const pages: IndexedPage[] = Array.from({ length: 60 }, (_, i) =>
    makePage(i + 1, `General lecture material on page ${i + 1}.`)
  );
  pages[19] = makePage(
    20,
    "Section 6.4 Arc Length of a Curve\nThe arc length of a smooth curve y = f(x) over [a, b] is computed by integrating sqrt(1 + (f'(x))^2).",
    ["Section 6.4 Arc Length of a Curve"]
  );
  pages[29] = makePage(
    30,
    "Section 6.5 Surface Area of Revolution\nWhen a curve is revolved about an axis, the resulting surface area of revolution is 2*pi * integral of y ds.",
    ["Section 6.5 Surface Area of Revolution"]
  );
  pages[39] = makePage(
    40,
    "Chapter 8 Concurrency and Deadlock\nDeadlock occurs when processes wait indefinitely in a circular wait cycle while holding mutually exclusive locks.",
    ["Chapter 8 Concurrency and Deadlock"]
  );
  pages[49] = makePage(
    50,
    "Chapter 9 Overfitting and Generalization\nOverfitting happens when a neural network memorizes training noise and suffers poor generalization on unseen validation data. Regularization and dropout mitigate overfitting.",
    ["Chapter 9 Overfitting and Generalization"]
  );

  assert.equal(stripConversationalNoise("can you help me find how long is a curvy line?"), "how long is a curvy line");
  assert.ok(expandVagueConceptBridge("how much skin does a rotated shape have").includes("surface"));

  const surfaceHits = locatePagesLocally("how much skin does a rotated shape have", pages, outline, 60);
  assert.equal(surfaceHits[0]?.page, 30);

  const arcHits = locatePagesLocally("where do they explain how long a curvy line is?", pages, outline, 60);
  assert.equal(arcHits[0]?.page, 20);

  const deadlockHits = locatePagesLocally("why does the system freeze forever waiting on each other", pages, outline, 60);
  assert.equal(deadlockHits[0]?.page, 40);

  const viOverfitHits = locatePagesLocally("tại sao mô hình học thuộc lòng dữ liệu huấn luyện", pages, outline, 60);
  assert.equal(viOverfitHits[0]?.page, 50);

  // Vague prompt in follow-up QA rescues the grounded answer via everyday concept bridge
  const qa = answerQuestionInstantly(
    "why does this freeze forever waiting on each other?",
    pages[0],
    pages,
    outline
  );
  assert.ok(qa, "expected concept-bridged answer");
  assert.equal(qa.bullets[0]?.page, 40);
  assert.match(qa.bullets[0]?.sentence ?? "", /Deadlock/i);
});

test("domain-agnostic document-adaptive alignment works on an unseen legal/contract domain", () => {
  const outline: OutlineItem[] = [
    { title: "Article 1 Definitions", page: 1, level: 0 },
    { title: "Article 4 Indemnification and Liability Cap", page: 8, level: 0 },
    { title: "Article 7 Termination for Convenience", page: 15, level: 0 },
  ];
  const pages: IndexedPage[] = Array.from({ length: 20 }, (_, i) =>
    makePage(i + 1, `Standard agreement boilerplate on page ${i + 1}.`)
  );
  pages[7] = makePage(
    8,
    "Article 4 Indemnification and Liability Cap\nDefinition: Indemnification means reimbursing the counterparty for third-party legal claims up to the liability cap.",
    ["Article 4 Indemnification and Liability Cap"]
  );

  const aligned = alignQueryToDocumentVocabulary(
    "indemnify third party liability",
    [],
    outline,
    pages
  );
  assert.ok(aligned.includes("indemnification"), `expected document-aligned term 'indemnification', got ${aligned.join(", ")}`);
});

test("hard multi-constraint facet conjunction prefers pages satisfying ALL constraints simultaneously", () => {
  const outline: OutlineItem[] = [
    { title: "Section 6.1 Area Between Curves", page: 1, level: 0 },
    { title: "Section 6.2 Disk Method", page: 5, level: 0 },
    { title: "Section 6.3 Shell Method", page: 10, level: 0 },
  ];
  const pages: IndexedPage[] = Array.from({ length: 18 }, (_, i) =>
    makePage(i + 1, `Calculus notes on page ${i + 1}.`)
  );
  // Single-facet distractor: exercises only
  pages[3] = makePage(
    4,
    "Exercises 6.1\n1. Find the area between y = x and y = x^2.\n2. Compute the definite integral from 0 to 1.",
    ["Exercises 6.1"]
  );
  // Two-facet distractor: rotate + region, but about x-axis and theory only (not exercises)
  pages[6] = makePage(
    7,
    "Section 6.2 Disk Method\nWhen we rotate a region about the x-axis, each cross-section is a disk of radius R(x).",
    ["Section 6.2 Disk Method"]
  );
  // All-facet winner: exercises + rotate + region + y-axis
  pages[12] = makePage(
    13,
    "Exercises 6.3\n1. Use cylindrical shells to find the volume when you rotate the region bounded by y = x^2 and y = 0 about the y-axis.\n2. Rotate the shaded region about the y-axis.",
    ["Exercises 6.3"]
  );

  const facets = decomposeHardQueryFacets("exercises where you rotate a region about the y-axis");
  assert.ok(facets.length >= 3, `expected >= 3 facets, got ${facets.length}`);

  const hits = locatePagesLocally("exercises where you rotate a region about the y-axis", pages, outline, 18);
  assert.equal(hits[0]?.page, 13, `expected all-constraint page 13 first, got ${hits[0]?.page}`);
});

test("multi-hop relational & causal synthesis connects evidence across separate pages and refuses ungrounded pairs", () => {
  const outline: OutlineItem[] = [
    { title: "Section 3.1 Resource Allocation", page: 1, level: 0 },
    { title: "Section 3.2 Circular Wait Condition", page: 5, level: 0 },
    { title: "Section 3.3 Deadlock Recovery", page: 9, level: 0 },
  ];
  const pages: IndexedPage[] = Array.from({ length: 12 }, (_, i) =>
    makePage(i + 1, `Operating systems chapter discussion on page ${i + 1}.`)
  );
  pages[1] = makePage(
    2,
    "Deadlock is a permanent blocking state where every thread in a set waits for a resource held by another thread in the set.",
    ["Section 3.1 Resource Allocation"]
  );
  pages[4] = makePage(
    5,
    "Circular wait is defined as a closed chain of threads where each thread holds one resource needed by the next thread in the chain.",
    ["Section 3.2 Circular Wait Condition"]
  );
  pages[8] = makePage(
    9,
    "Deadlock occurs because circular wait prevents any thread in the cycle from releasing its lock without preemption.",
    ["Section 3.3 Deadlock Recovery"]
  );

  const rel = parseRelationalPrompt("how does deadlock relate to circular wait?");
  assert.ok(rel);
  assert.equal(rel.entityA, "deadlock");
  assert.equal(rel.entityB, "circular wait");

  const ans = answerQuestionInstantly(
    "how does deadlock relate to circular wait?",
    pages[0],
    pages,
    outline
  );
  assert.ok(ans, "expected grounded multi-hop relational answer");
  assert.equal(ans.scope, "book");
  assert.equal(ans.bullets[0]?.page, 9, "bridge sentence connecting both concepts should rank first");
  assert.ok(ans.bullets.length >= 2, "should include cross-page supporting citations");

  // Also test cross-page synthesis when NO single bridge sentence mentions both concepts
  const splitPages = pages.map((p) =>
    p.page === 9 ? makePage(9, "Recovery kills processes or rolls back checkpoints.", ["Section 3.3"]) : p
  );
  const splitAns = answerQuestionInstantly(
    "how does deadlock relate to circular wait?",
    splitPages[0],
    splitPages,
    outline
  );
  assert.ok(splitAns, "expected multi-hop synthesis across separate pages 2 and 5");
  const citedPages = new Set(splitAns.bullets.map((b) => b.page));
  assert.ok(citedPages.has(2) && citedPages.has(5), `expected citations on both p.2 and p.5, got ${[...citedPages].join(",")}`);

  // Honest refusal when one side of the relation does not exist anywhere in the PDF
  const ungrounded = answerQuestionInstantly(
    "how does deadlock relate to photosynthesis?",
    splitPages[0],
    splitPages,
    outline
  );
  assert.equal(ungrounded, null, "must refuse when a queried concept is absent from the PDF");

  // Verify buildQueryIntelligencePlan populates structured fields cleanly
  const plan = buildQueryIntelligencePlan("why does overfitting hurt generalization?", outline, pages);
  assert.equal(plan.relational?.relationKind, "causal");
  assert.equal(plan.relational?.entityA, "overfitting");
  assert.equal(plan.relational?.entityB, "generalization");
});
