import { test } from "node:test";
import assert from "node:assert/strict";
import { locatePagesLocally } from "../src/lib/localPageLocator";
import {
  buildExtractiveAnswer,
  classifyQueryIntent,
  parseComparisonQuery,
} from "../src/lib/extractiveAnswer";
import {
  buildSmartSuggestions,
  extractDocumentMap,
  findRelatedPages,
} from "../src/lib/documentInsights";
import { TinyLmClient } from "../src/lib/tinyLmClient";
import { fakeStaticModel } from "./support/fakeStaticModel";
import { page, signals } from "./helpers";
import type { IndexedPage, OutlineItem } from "../src/types";

function makeTextbook(): { pages: IndexedPage[]; outline: OutlineItem[] } {
  const outline: OutlineItem[] = [
    { title: "1. Proof Techniques", page: 1, level: 0 },
    { title: "1.1 Strong Induction", page: 2, level: 1 },
    { title: "2. Sorting and Asymptotics", page: 4, level: 0 },
    { title: "3. Graph Traversal", page: 7, level: 0 },
    { title: "4. Conclusion", page: 11, level: 0 },
  ];

  const pages: IndexedPage[] = [
    page(
      1,
      "Chapter 1. Proof Techniques.\nWe introduce formal proof strategies used throughout discrete mathematics.\nWeak induction proves a base case P(0) and shows P(n) implies P(n+1).",
      ["1. Proof Techniques"]
    ),
    page(
      2,
      "1.1 Strong Induction.\nDefinition 1.2: Strong induction is a proof technique where the inductive hypothesis assumes P(k) holds for all values k <= n before proving P(n+1).\nTheorem 1.3: Every integer greater than 1 can be factored into primes.\nProof. Assume the claim holds for all smaller integers; if n is composite, write n = a*b and apply the inductive hypothesis.\nExample 1.1: Proving the postage stamp theorem with 3-cent and 5-cent stamps.",
      ["1.1 Strong Induction"]
    ),
    page(
      3,
      "More on induction and well-ordering.\nThe well-ordering principle states that every nonempty set of nonnegative integers has a least element.\nContradiction proofs assume the negation of the statement and derive an impossibility.",
      ["Well-Ordering Principle"]
    ),
    page(
      4,
      "Chapter 2. Sorting and Asymptotics.\nMergeSort divides an array in half recursively and merges sorted halves.\nIts asymptotic runtime complexity is O(n log n) in both average and worst cases, with O(n) auxiliary memory overhead.",
      ["2. Sorting and Asymptotics"]
    ),
    page(
      5,
      "QuickSort and Partitioning.\nQuickSort selects a pivot element and performs Lomuto partitioning to reorder elements around the pivot.\nChoosing a median-of-three pivot avoids quadratic degradation on already sorted inputs.",
      ["QuickSort and Partitioning"]
    ),
    page(
      6,
      "Comparison of Sorting Algorithms.\nTable 2.1: Runtime and space comparison of MergeSort and QuickSort.\nMergeSort guarantees O(n log n) worst-case runtime, whereas QuickSort runs in-place with superior cache locality.",
      ["Comparison of Sorting Algorithms"],
      ["Table 2.1: Runtime and space comparison of MergeSort and QuickSort."]
    ),
    page(
      7,
      "Chapter 3. Graph Traversal.\nDefinition 3.1: Breadth-first search (BFS) explores a graph level by level using a FIFO queue, finding shortest paths in unweighted graphs.\nFigure 3.1: Level-order frontier expansion in BFS.",
      ["3. Graph Traversal"],
      ["Figure 3.1: Level-order frontier expansion in BFS."]
    ),
    page(
      8,
      "Depth-First Search.\nDefinition 3.2: Depth-first search (DFS) explores as far as possible along each branch using recursion or a stack before backtracking.\nDFS is ideal for topological sorting and detecting cycles in directed graphs.",
      ["Depth-First Search"]
    ),
    page(
      9,
      "Partitioning Mechanics in Selection Algorithms.\nQuickselect reuses Lomuto partitioning and median-of-three pivot selection to find the k-th smallest element in linear expected time.\nCareful pivot selection prevents worst-case quadratic behavior during partitioning.",
      ["Partitioning Mechanics"]
    ),
    page(
      10,
      "Graph Applications in Prime Factorization Trees.\nStrong induction also proves structural invariants on directed acyclic graphs and spanning trees.\nWell-ordering guarantees termination of recursive traversals on finite trees.",
      ["Graph Applications"]
    ),
    {
      ...page(
        11,
        "Chapter 4. Conclusion.\nIn conclusion, strong induction, asymptotic analysis, and graph traversal form the core toolkit for reasoning about algorithms.\nFuture work extends these methods to randomized and parallel algorithms.",
        ["4. Conclusion"]
      ),
      signals: signals({ hasConclusion: true }),
    },
  ];

  return { pages, outline };
}

test("conceptual synonym expansion finds runtime complexity for 'how fast is mergesort'", () => {
  const { pages, outline } = makeTextbook();
  const matches = locatePagesLocally("how fast is mergesort", pages, outline, pages.length);
  assert.ok(matches.length > 0, "should match MergeSort pages");
  assert.ok(
    matches[0].page === 4 || matches[0].page === 6,
    `expected page 4 or 6 for mergesort speed, got p.${matches[0].page}`
  );
});

test("comparison queries parse EN and VI forms and build side-by-side cards across separate pages", () => {
  assert.deepEqual(parseComparisonQuery("BFS vs DFS"), { sideA: "BFS", sideB: "DFS" });
  assert.deepEqual(parseComparisonQuery("compare mergesort and quicksort"), {
    sideA: "mergesort",
    sideB: "quicksort",
  });
  assert.deepEqual(parseComparisonQuery("so sánh BFS và DFS"), { sideA: "BFS", sideB: "DFS" });
  assert.equal(classifyQueryIntent("BFS vs DFS"), "comparison");

  const { pages, outline } = makeTextbook();
  const matches = locatePagesLocally("BFS vs DFS", pages, outline, pages.length);
  assert.ok(
    matches[0].page === 7 || matches[0].page === 8,
    `BFS vs DFS must flip to a BFS/DFS page (7 or 8), never an unrelated comparison table, got p.${matches[0].page}`
  );
  const answer = buildExtractiveAnswer("BFS vs DFS", matches, pages, outline);
  assert.ok(answer?.comparison, "should construct a side-by-side comparison");
  assert.equal(answer.comparison.sideA.page, 7, "BFS is defined on page 7");
  assert.equal(answer.comparison.sideB.page, 8, "DFS is defined on page 8");
  assert.match(answer.comparison.sideA.sentence, /^Definition 3\.1:/);
  assert.match(answer.comparison.sideA.sentence, /FIFO queue/i);
  assert.match(answer.comparison.sideB.sentence, /backtracking|stack/i);
});

test("comparison queries detect joint comparison pages when both topics appear together", () => {
  const { pages, outline } = makeTextbook();
  const matches = locatePagesLocally("mergesort vs quicksort", pages, outline, pages.length);
  assert.equal(matches[0].page, 6, "joint comparison page 6 should rank first");

  const answer = buildExtractiveAnswer("mergesort vs quicksort", matches, pages, outline);
  assert.ok(answer?.comparison, "should include comparison structure");
  assert.equal(answer.comparison.jointPage, 6, "should identify joint comparison page 6");
});

test("pseudo-relevance feedback discovers related pages sharing author vocabulary without exact query word", () => {
  const { pages, outline } = makeTextbook();
  // Page 5 mentions "QuickSort", "Lomuto partitioning", "pivot".
  // Page 9 NEVER contains the word "QuickSort", only "Lomuto partitioning" and "pivot selection".
  assert.equal(/quicksort/i.test(pages[8].text), false, "precondition: p.9 has no 'quicksort'");
  const matches = locatePagesLocally("quicksort", pages, outline, pages.length);
  assert.equal(matches[0].page, 5, "direct QuickSort page should rank first");
  assert.ok(
    matches.some((m) => m.page === 9),
    `PRF should surface p.9 via shared partitioning/pivot vocabulary, got [${matches.map((m) => m.page).join(",")}]`
  );
});

test("term-proximity window ranks sentences with adjacent query terms above distant mentions", () => {
  const scattered =
    "Graph theory appears in many domains. " +
    "Lorem ipsum dolor sit amet consectetur adipiscing elit. ".repeat(12) +
    "Coloring books are unrelated to this paragraph.";
  const tight =
    "Proper graph coloring assigns distinct colors to adjacent vertices in a graph.";
  const pages = [
    page(1, scattered, ["Misc"]),
    page(2, tight, ["Graph Coloring"]),
  ];
  const matches = locatePagesLocally("graph coloring", pages, [], 2);
  assert.equal(matches[0].page, 2, "tight co-occurrence page should beat scattered mentions");
});

test("instant extractive answer extracts grounded definition sentences with citations and roles", () => {
  const { pages, outline } = makeTextbook();
  const matches = locatePagesLocally("what is strong induction?", pages, outline, pages.length);
  assert.equal(matches[0].page, 2);
  assert.equal(matches[0].role, "definition");
  assert.equal(matches[0].section, "1.1 Strong Induction");

  const answer = buildExtractiveAnswer("what is strong induction?", matches, pages, outline);
  assert.ok(answer, "should produce an extractive answer");
  assert.equal(answer.intent, "definition");
  assert.ok(answer.citations.length >= 1);
  assert.equal(answer.citations[0].page, 2);
  assert.match(answer.citations[0].sentence, /^Definition 1\.2:/);
  assert.match(answer.citations[0].sentence, /inductive hypothesis/i);
});

test("semantic sentence pinpointing highlights the semantically closest sentence even with zero shared words", async () => {
  const model = fakeStaticModel({
    // Map "automobile" and "car" into the exact same semantic direction [1, 0, 0, 0]
    automobile: [1, 0, 0, 0],
    vehicle: [1, 0, 0, 0],
    car: [1, 0, 0, 0],
    sedan: [1, 0, 0, 0],
    // Map cooking words into an orthogonal direction [0, 1, 0, 0]
    pasta: [0, 1, 0, 0],
    kitchen: [0, 1, 0, 0],
    soup: [0, 1, 0, 0],
  });

  const pages = [
    page(
      1,
      "Boil pasta in the kitchen with fresh soup stock. The red sedan drives like a fast car down the coastal highway. Serve soup warm in bowls.",
      ["Mixed Notes"]
    ),
  ];

  const client = new TinyLmClient({}, { loadSearchModel: async () => model });
  const vectors = await client.embedDocument(
    pages,
    [],
    undefined,
    () => undefined,
    new AbortController().signal
  );
  const results = await client.searchHybrid("automobile vehicle", pages, [], 1, vectors);

  assert.equal(results.length, 1);
  assert.equal(results[0].role, "semantic");
  assert.match(
    results[0].highlight,
    /sedan|car/i,
    `expected semantic sentence anchor to pinpoint the car/sedan sentence, got "${results[0].highlight}"`
  );
  assert.doesNotMatch(
    results[0].highlight,
    /Boil pasta/i,
    "should NOT blindly fall back to sentence #0"
  );
});

test("findRelatedPages discovers non-adjacent cross-chapter pages with shared concepts", () => {
  const { pages, outline } = makeTextbook();
  // Page 2 (Strong Induction) and Page 10 (Graph Applications using Strong Induction & Well-Ordering)
  const related = findRelatedPages(2, pages, outline, []);
  assert.ok(related.length >= 1, "should find related pages for p.2");
  for (const r of related) {
    assert.ok(Math.abs(r.page - 2) > 1, `must exclude current and adjacent pages, got p.${r.page}`);
  }
  assert.ok(
    related.some((r) => r.page === 10),
    `expected p.10 to link back to p.2 (strong induction), got [${related.map((r) => r.page).join(",")}]`
  );
});

test("extractDocumentMap extracts key concepts and filterable landmarks, and buildSmartSuggestions tailors prompts", () => {
  const { pages, outline } = makeTextbook();
  const map = extractDocumentMap(pages, outline);

  assert.ok(map.concepts.length >= 3, "should extract recurring key concepts");
  assert.ok(
    map.landmarks.some((l) => l.kind === "definition" && l.page === 2),
    "should detect Definition 1.2 on p.2"
  );
  assert.ok(
    map.landmarks.some((l) => l.kind === "theorem" && l.page === 2),
    "should detect Theorem 1.3 on p.2"
  );
  assert.ok(
    map.landmarks.some((l) => l.kind === "example" && l.page === 2),
    "should detect Example 1.1 on p.2"
  );
  assert.ok(
    map.landmarks.some((l) => l.kind === "visual" && l.page === 6),
    "should detect Table 2.1 on p.6"
  );

  const enSuggestions = buildSmartSuggestions(pages, map, "en");
  assert.ok(enSuggestions.length >= 3 && enSuggestions.length <= 4);
  assert.ok(enSuggestions.some((s) => s.kind === "conclusion"));
  assert.ok(enSuggestions.some((s) => s.kind === "definition"));
  assert.ok(enSuggestions.some((s) => s.kind === "comparison"));

  const viSuggestions = buildSmartSuggestions(pages, map, "vi");
  assert.ok(viSuggestions.length >= 3);
  assert.ok(viSuggestions.some((s) => /so sánh/i.test(s.query)));
});
