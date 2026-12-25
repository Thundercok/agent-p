import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDocumentZoneGraph,
  classifyQueryZoneIntent,
  evaluatePageZoneCompatibility,
  fingerprintPage,
  getPriorityZoneRanges,
  probeZoneWithBinarySearch,
  selectZonesToProbe,
} from "../src/lib/documentZones";
import { locatePagesLocally } from "../src/lib/localPageLocator";
import {
  getUiScaleOption,
  nextUiScale,
  parseUiScale,
  UI_SCALE_OPTIONS,
} from "../src/lib/uiScale";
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

test("segments a multi-zone research handbook into front_matter, toc, body, references, appendix, glossary, and index", () => {
  const totalPages = 420;
  const outline: OutlineItem[] = [
    { title: "Preface", page: 3, level: 0 },
    { title: "Contents", page: 6, level: 0 },
    { title: "Chapter 1 Foundations", page: 15, level: 0 },
    { title: "Chapter 2 Linear Algebra", page: 90, level: 0 },
    { title: "References", page: 290, level: 0 },
    { title: "Appendix A Proof Sketches", page: 310, level: 0 },
    { title: "Appendix B Matrix Identities", page: 330, level: 0 },
    { title: "Appendix C Numerical Stability", page: 350, level: 0 },
    { title: "Glossary", page: 375, level: 0 },
    { title: "Index", page: 400, level: 0 },
  ];

  const graph = buildDocumentZoneGraph(outline, undefined, totalPages);
  assert.equal(graph.zoneAtPage(4)?.kind, "front_matter");
  assert.equal(graph.zoneAtPage(8)?.kind, "toc");
  assert.equal(graph.zoneAtPage(120)?.kind, "body");
  assert.equal(graph.zoneAtPage(295)?.kind, "references");
  assert.equal(graph.zoneAtPage(355)?.kind, "appendix");
  assert.equal(graph.zoneAtPage(382)?.kind, "glossary");
  assert.equal(graph.zoneAtPage(410)?.kind, "index");

  const priorityRanges = getPriorityZoneRanges(graph);
  assert.equal(priorityRanges.length, 2);
  assert.deepEqual(priorityRanges[0], { start: 310, end: 374 });
  assert.deepEqual(priorityRanges[1], { start: 375, end: 399 });
});

test("O(log N) binary-search prober finds Section 4.3 in a 150-page unindexed Answer Key in <= 14 page reads", async () => {
  // Build 150 monotonic answer-key pages spanning Chapters 1..10, Sections x.1..x.5 (3 pages per section)
  const startPage = 701;
  const endPage = 850;
  const virtualPages = new Map<number, IndexedPage>();
  let cursor = startPage;
  let targetPage = -1;

  for (let ch = 1; ch <= 10; ch++) {
    for (let sec = 1; sec <= 5; sec++) {
      for (let sub = 0; sub < 3; sub++) {
        if (cursor > endPage) break;
        const header = `Section ${ch}.${sec} (page ${ch * 50 + sec * 8})`;
        if (ch === 4 && sec === 3 && sub === 0) targetPage = cursor;
        virtualPages.set(
          cursor,
          makePage(
            cursor,
            `Answers to Odd-Numbered Exercises\n${header}\n1. x = ${ch + sec} 3. y = ${sub + 2} 5. z = 0`,
            [header]
          )
        );
        cursor++;
      }
    }
  }
  assert.ok(targetPage >= startPage && targetPage <= endPage);

  const zone = {
    kind: "answers" as const,
    startPage,
    endPage,
    ordering: "numeric_section" as const,
    labelPrefix: "A",
    confidence: 0.95,
  };
  const intent = classifyQueryZoneIntent("solution của 4.3");
  assert.equal(intent.primaryKinds[0], "answers");
  assert.equal(intent.locators[0]?.kind, "section");

  const extractedOrder: number[] = [];
  const res = await probeZoneWithBinarySearch({
    zone,
    locator: intent.locators[0],
    getPage: async (p) => {
      extractedOrder.push(p);
      return virtualPages.get(p) ?? null;
    },
    maxProbes: 10,
    windowRadius: 2,
  });

  assert.equal(res.converged, true);
  assert.ok(res.hitPage !== null);
  assert.ok(
    Math.abs(res.hitPage - targetPage) <= 2,
    `expected hit near ${targetPage}, got ${res.hitPage}`
  );
  // Logarithmic efficiency guarantee: <= 14 total reads across a 150-page zone (vs 150 linear!)
  assert.ok(
    res.extractedPages.length <= 14,
    `expected O(log N) <= 14 reads, extracted ${res.extractedPages.length}`
  );
});

test("O(log N) binary-search prober finds Appendix C.2 and alphabetical Glossary / Index entries", async () => {
  // 1. Appendix zone A.1 .. E.5 (50 pages)
  const appPages = new Map<number, IndexedPage>();
  const letters = ["A", "B", "C", "D", "E"];
  let p = 301;
  let c2Page = -1;
  for (const L of letters) {
    for (let minor = 1; minor <= 5; minor++) {
      for (let k = 0; k < 2; k++) {
        if (L === "C" && minor === 2 && k === 0) c2Page = p;
        const h = `Appendix ${L}.${minor} Technical Derivation`;
        appPages.set(p, makePage(p, `${h}\nDetailed proof steps for ${L}.${minor}.`, [h]));
        p++;
      }
    }
  }
  const appIntent = classifyQueryZoneIntent("Appendix C.2");
  assert.equal(appIntent.primaryKinds[0], "appendix");
  const appRes = await probeZoneWithBinarySearch({
    zone: {
      kind: "appendix",
      startPage: 301,
      endPage: 350,
      ordering: "alpha_section",
      labelPrefix: "C",
      confidence: 0.9,
    },
    locator: appIntent.locators[0],
    getPage: async (num) => appPages.get(num) ?? null,
    windowRadius: 2,
  });
  assert.equal(appRes.converged, true);
  assert.ok(appRes.hitPage !== null && Math.abs(appRes.hitPage - c2Page) <= 1);
  assert.ok(appRes.extractedPages.length <= 12);

  // 2. Alphabetical Glossary zone (26 pages, A..Z)
  const terms = [
    "abscissa", "basis", "cofactor", "determinant", "eigenvalue", "fourier",
    "gradient", "hessian", "isomorphism", "jacobian", "kernel", "laplacian",
    "manifold", "norm", "orthogonal", "projection", "quadratic", "rank",
    "singular", "transpose", "unitary", "vector", "wronskian", "xavier",
    "yield", "zeta",
  ];
  const glossPages = new Map<number, IndexedPage>();
  terms.forEach((term, idx) => {
    const pg = 401 + idx;
    const cap = term[0].toUpperCase() + term.slice(1);
    glossPages.set(
      pg,
      makePage(
        pg,
        `Glossary\n${cap}: A fundamental mathematical concept defined for ${term}.\n${cap} space: Associated structure.`,
        ["Glossary"]
      )
    );
  });

  const glossIntent = classifyQueryZoneIntent("glossary eigenvalue");
  assert.equal(glossIntent.primaryKinds[0], "glossary");
  assert.equal(glossIntent.locators[0]?.kind, "alpha");

  const glossRes = await probeZoneWithBinarySearch({
    zone: {
      kind: "glossary",
      startPage: 401,
      endPage: 426,
      ordering: "alphabetical",
      labelPrefix: "G",
      confidence: 0.95,
    },
    locator: glossIntent.locators[0],
    getPage: async (num) => glossPages.get(num) ?? null,
    windowRadius: 1,
  });
  assert.equal(glossRes.converged, true);
  assert.equal(glossRes.hitPage, 405); // "eigenvalue" is index 4 -> page 405
  assert.ok(glossRes.extractedPages.length <= 10);
});

test("generalized Zone-Intent Compatibility Matrix lands Appendix, Glossary, and Index queries accurately", () => {
  const outline: OutlineItem[] = [
    { title: "Chapter 1 Intro", page: 1, level: 0 },
    { title: "Appendix A Proofs", page: 20, level: 0 },
    { title: "Glossary", page: 30, level: 0 },
    { title: "Index", page: 36, level: 0 },
  ];
  const pages: IndexedPage[] = Array.from({ length: 40 }, (_, i) =>
    makePage(i + 1, `Body discussion mentioning eigenvalue and fourier transforms on page ${i + 1}.`)
  );
  pages[22] = makePage(
    23,
    "Appendix C.2 Conditioning of Linear Systems\nWe prove backward stability bounds for QR factorization.",
    ["Appendix C.2 Conditioning of Linear Systems"]
  );
  pages[31] = makePage(
    32,
    "Glossary\nEigenvalue: A scalar lambda satisfying Av = lambda v for a nonzero vector v.\nEigenvector: Nonzero direction preserved by A.",
    ["Glossary"]
  );
  pages[37] = makePage(
    38,
    "Index\nFourier series, 112, 145\nFourier transform, 150-164\nFrobenius norm, 88",
    ["Index"]
  );

  const appHits = locatePagesLocally("Appendix C.2", pages, outline, 40);
  assert.equal(appHits[0]?.page, 23);

  const glossHits = locatePagesLocally("glossary eigenvalue", pages, outline, 40);
  assert.equal(glossHits[0]?.page, 32);
  assert.equal(glossHits[0]?.role, "definition");

  const idxHits = locatePagesLocally("index Fourier", pages, outline, 40);
  assert.equal(idxHits[0]?.page, 38);

  const graph = buildDocumentZoneGraph(outline, undefined, 40, pages);
  const probeTargets = selectZonesToProbe(graph, classifyQueryZoneIntent("glossary eigenvalue"));
  assert.equal(probeTargets[0]?.zone.kind, "glossary");

  const fpIdx = fingerprintPage(pages[37]);
  assert.equal(fpIdx.inferredKind, "index");
  assert.ok(fpIdx.alphaHeadwords.some((w) => w.includes("fourier")));
});

test("UI typography scale helpers validate, cycle, and expose S/M/L/XL presets cleanly", () => {
  assert.deepEqual(
    UI_SCALE_OPTIONS.map((o) => o.id),
    ["sm", "md", "lg", "xl"]
  );
  assert.equal(parseUiScale("lg"), "lg");
  assert.equal(parseUiScale("invalid"), "md");
  assert.equal(parseUiScale(null), "md");
  assert.equal(nextUiScale("sm"), "md");
  assert.equal(nextUiScale("md"), "lg");
  assert.equal(nextUiScale("lg"), "xl");
  assert.equal(nextUiScale("xl"), "sm");
  assert.equal(getUiScaleOption("xl").shortLabel, "XL");
});

test("questions about a numbered section: odd ones mean the answer key, others the exercises", () => {
  const first = (q: string) => classifyQueryZoneIntent(q).primaryKinds[0];
  for (const q of ["odd number questions for 4.3", "odd-numbered exercises 4.3", "odd problems in section 4.3"]) {
    assert.equal(first(q), "answers", q);
  }
  for (const q of ["questions for 4.3", "even number questions for 4.3", "câu hỏi mục 4.3"]) {
    assert.equal(first(q), "exercises", q);
  }
  for (const q of ["odd functions 1.5", "questions about entropy", "integral of odd functions"]) {
    assert.equal(first(q), undefined, q);
  }
});

test("in an answer key, a section's exercises block beats its in-text practice block", () => {
  const pages = [
    makePage(1, "4.3 Logarithmic Functions\nThe inverse of an exponential function is a logarithm.", ["4.3 Logarithmic Functions"]),
    makePage(2, "Try It\n4.3 Logarithmic Functions\n1. Seven. 3. Four. 5. Two.\n1290 Answer Key", ["4.3 Logarithmic Functions", "1290 Answer Key"]),
    makePage(3, "4.3 Section Exercises\n1. A logarithm is an exponent. 3. Seven. 5. Ten.\n1296 Answer Key", ["4.3 Section Exercises", "1296 Answer Key"]),
  ];
  const outline: OutlineItem[] = [
    { title: "4.3 Logarithmic Functions", page: 1, level: 0 },
    { title: "Answer Key", page: 2, level: 0 },
  ];
  const graph = buildDocumentZoneGraph(outline, undefined, 3, pages);
  const intent = classifyQueryZoneIntent("odd number questions for 4.3");
  const [practice, exercises] = [pages[1], pages[2]].map((p) => evaluatePageZoneCompatibility(p, graph, intent));
  assert.ok(practice.matchedLocator && exercises.matchedLocator);
  assert.ok(exercises.additiveBonus > practice.additiveBonus);
  assert.equal(locatePagesLocally("odd number questions for 4.3", pages, outline, 3)[0]?.page, 3);
});
