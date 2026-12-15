import { test } from "node:test";
import assert from "node:assert/strict";
import {
  fnv1aHash,
  foldText,
  getIncrementalBm25,
  getIncrementalDefinitions,
  getPageProfile,
  splitSmartSentences,
} from "../src/lib/documentCorpus";
import { extractDocumentMap, findRelatedPages } from "../src/lib/documentInsights";
import { answerQuestionInstantly, synthesizePageBrief } from "../src/lib/microBrain";
import {
  embedStatic,
  maxSimScore,
  prepareSemanticQuery,
  scorePreparedHybrid,
  scorePreparedMaxSim,
} from "../src/lib/staticEmbedder";
import { TinyLmClient } from "../src/lib/tinyLmClient";
import { fakeStaticModel } from "./support/fakeStaticModel";
import { page } from "./helpers";
import type { IndexedPage, OutlineItem } from "../src/types";

test("incremental BM25 and definition caches survive array spreads and only process delta pages", () => {
  const p1 = page(
    1,
    "Definition 1.1: Shannon entropy measures the expected uncertainty in bits of a random variable.",
    ["1. Entropy"]
  );
  const p2 = page(
    2,
    "Compression algorithms approach the entropy limit using prefix-free Huffman codes.",
    ["2. Compression"]
  );
  const p3 = page(
    3,
    "Definition 2.1: Deadlock occurs when two processes wait forever on circular locks.",
    ["3. Concurrency"]
  );

  let tokenizedCalls = 0;
  const countingTokenizer = (text: string) => {
    tokenizedCalls++;
    return text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  };

  const snap1: IndexedPage[] = [p1, p2, page(3, "")];
  const idx1 = getIncrementalBm25(snap1, countingTokenizer);
  assert.equal(tokenizedCalls, 2, "only non-empty pages p1 and p2 are tokenized");
  assert.equal(idx1.nonEmptyCount, 2);

  // Spreading `[...snap1]` must hit cache with 0 re-tokenization
  const idxSpread = getIncrementalBm25([...snap1], countingTokenizer);
  assert.equal(tokenizedCalls, 2, "array spread must NOT invalidate BM25 cache");
  assert.equal(idxSpread, idx1);

  // Filling slot 3 should tokenize ONLY page 3 (O(delta))
  const snap2: IndexedPage[] = [p1, p2, p3];
  const idx2 = getIncrementalBm25(snap2, countingTokenizer);
  assert.equal(tokenizedCalls, 3, "adding one extracted page must tokenize only that page");
  assert.equal(idx2.nonEmptyCount, 3);

  // Definition registry also updates incrementally across spreads
  const defs1 = getIncrementalDefinitions(snap1);
  assert.ok(defs1.some((d) => d.key.includes("entropy") && d.page === 1));
  assert.equal(defs1.some((d) => d.key === "deadlock"), false);

  const defs2 = getIncrementalDefinitions(snap2);
  assert.ok(defs2.some((d) => d.key === "deadlock" && d.page === 3));
});

test("math-preserving sentence splitter retains theorems with heavy symbolic notation", () => {
  const mathText =
    "Theorem 3.2: ∀ n ≥ 1, ∑_{i=1}^n i = n(n+1)/2 and by Cauchy-Schwarz |⟨u, v⟩|² ≤ ⟨u, u⟩⟨v, v⟩.\n" +
    "Proof. The base case n = 1 holds trivially since 1 = 1(2)/2.";
  const sents = splitSmartSentences(mathText, true);
  assert.ok(
    sents.some((s) => /Theorem 3\.2/.test(s) && /Cauchy-Schwarz/.test(s)),
    `expected math theorem sentence to survive splitting, got ${JSON.stringify(sents)}`
  );

  const mathPage = page(12, mathText, ["3.2 Summation Identities"]);
  const brief = synthesizePageBrief(mathPage, [mathPage], []);
  assert.ok(brief && brief.headline.length > 0, "math page must produce a summary brief");
  assert.ok(
    [brief.headline, ...brief.bullets.map((b) => b.sentence)].some((b) =>
      /Theorem 3\.2|Cauchy-Schwarz/.test(b)
    ),
    "summary should preserve Theorem 3.2 / Cauchy-Schwarz"
  );
});

test("Vietnamese multi-word prerequisite linking resolves full concepts instead of fragments", () => {
  const pages: IndexedPage[] = [
    page(
      15,
      "Định nghĩa 1.2: Quy nạp mạnh là kỹ thuật chứng minh giả thiết đúng với mọi số nhỏ hơn trước khi suy ra bước tiếp theo.",
      ["1.2 Quy nạp mạnh"]
    ),
    page(
      35,
      "Định nghĩa 3.1: Khóa chết là trạng thái các tiến trình chờ đợi tài nguyên của nhau theo một chu trình khép kín.",
      ["3.1 Khóa chết"]
    ),
    page(
      42,
      "Chương 4. Phân tích thuật toán đồng thời.\nTa áp dụng quy nạp mạnh để chứng minh hệ thống không rơi vào trạng thái khóa chết khi cấp phát tài nguyên theo thứ tự.",
      ["4. Thuật toán đồng thời"]
    ),
  ];

  const brief = synthesizePageBrief(pages[2], pages, []);
  assert.ok(brief, "Vietnamese page should produce an instant Micro-Brain brief");
  const terms = brief.prerequisites.map((p) => foldText(p.term));
  assert.ok(
    terms.some((t) => t.includes("quy nap manh")) && terms.some((t) => t.includes("khoa chet")),
    `expected full Vietnamese multi-word prerequisites, got ${JSON.stringify(brief.prerequisites)}`
  );
});

test("follow-up QA refuses irrelevant questions instead of fabricating a low-evidence answer", () => {
  const pages: IndexedPage[] = [
    page(
      10,
      "Chapter 2. Operating System Scheduling.\nRound-robin scheduling assigns each runnable process an equal CPU time quantum before preempting it.",
      ["2. Scheduling"]
    ),
  ];
  const answer = answerQuestionInstantly(
    "What temperature bakes sourdough bread best?",
    pages[0],
    pages,
    []
  );
  assert.equal(answer, null, "off-topic question with zero topic overlap should return null");
});

test("prepared semantic query matches maxSim semantics and caches hybrid search + respects AbortSignal", async () => {
  const model = fakeStaticModel({
    photosynthesis: [1, 0, 0, 0],
    sunlight: [0.95, 0.3, 0, 0],
    chloroplasts: [0.92, 0.35, 0, 0],
    plants: [0.9, 0.4, 0, 0],
    food: [0.85, 0.45, 0, 0],
    sorting: [0, 1, 0, 0],
    quicksort: [0, 0.98, 0.1, 0],
    pivot: [0, 0.95, 0.2, 0],
  });

  const prepared = prepareSemanticQuery(model, "how do plants make food from sunlight");
  const sBio = scorePreparedMaxSim(prepared, "Photosynthesis converts sunlight in chloroplasts.");
  const sSort = scorePreparedMaxSim(prepared, "QuickSort chooses a pivot for sorting.");
  assert.ok(sBio > sSort + 0.3, `biology passage (${sBio}) must far outscore sorting (${sSort})`);

  const hBio = scorePreparedHybrid(prepared, "Photosynthesis converts sunlight in chloroplasts.");
  const hSort = scorePreparedHybrid(prepared, "QuickSort chooses a pivot for sorting.");
  assert.ok(hBio > hSort + 0.3, `hybrid score (${hBio}) must beat unrelated (${hSort})`);

  // Verify maxSimScore produces consistent signal
  assert.ok(
    maxSimScore(model, "plants sunlight", "Photosynthesis converts sunlight in chloroplasts.") > 0.7
  );

  // Verify embedStatic stays deterministic and unit-normalized
  const v = embedStatic(model, "photosynthesis sunlight");
  let norm = 0;
  for (let i = 0; i < v.length; i++) norm += v[i] * v[i];
  assert.ok(Math.abs(Math.sqrt(norm) - 1) < 1e-4);

  // Verify TinyLmClient hybrid search caching & AbortSignal cancellation
  const pages: IndexedPage[] = [
    page(1, "QuickSort picks a pivot for fast sorting.", ["Sorting"]),
    page(2, "Photosynthesis uses sunlight inside chloroplasts.", ["Biology"]),
  ];
  const outline: OutlineItem[] = [];
  const client = new TinyLmClient({}, { loadSearchModel: async () => model });
  const vectors = await client.embedDocument(pages, outline);
  assert.equal(vectors.length, 2);

  // Pre-aborted signal returns empty immediately
  const abort = new AbortController();
  abort.abort();
  const cancelled = await client.searchHybrid("plants food sunlight", pages, outline, 2, vectors, {
    signal: abort.signal,
  });
  assert.deepEqual(cancelled, []);

  // Live hybrid query finds page 2 and caches repeat hits
  const hit1 = await client.searchHybrid("plants food sunlight", pages, outline, 2, vectors);
  assert.equal(hit1[0]?.page, 2);
  const hit2 = await client.searchHybrid("plants food sunlight", pages, outline, 2, vectors);
  assert.deepEqual(hit2, hit1);

  // Clearing caches doesn't break subsequent queries
  client.clearDocumentCaches();
  const hit3 = await client.searchHybrid("plants food sunlight", pages, outline, 2, vectors);
  assert.equal(hit3[0]?.page, 2);
  client.dispose();
});

test("FNV-1a fingerprints distinguish different pages with identical heads and documentMap survives array spreads", () => {
  const head = "Chapter 1. Introduction to Distributed Systems. ".repeat(10);
  const a = head + "Raft elects a single leader via randomized timeouts.";
  const b = head + "Paxos achieves consensus through prepare and accept phases.";
  assert.notEqual(fnv1aHash(a), fnv1aHash(b));

  const pages: IndexedPage[] = [
    page(1, "Definition 1.1: Raft consensus elects a leader.\n" + a, ["1. Raft"]),
    page(2, "Definition 1.2: Paxos consensus uses quorums.\n" + b, ["2. Paxos"]),
    page(3, "Theorem 1.3: Consensus requires a majority quorum of nodes.", ["3. Quorums"]),
    page(4, "Example 1.4: Leader election during network partition.", ["4. Partitions"]),
  ];
  const map1 = extractDocumentMap(pages, []);
  const map2 = extractDocumentMap([...pages], []);
  assert.deepEqual(map2, map1, "spread snapshot must reuse identical documentMap result");
  assert.ok(map1.landmarks.length >= 3);

  const rel1 = findRelatedPages(1, pages, []);
  const rel2 = findRelatedPages(1, [...pages], []);
  assert.deepEqual(rel2, rel1);
  assert.ok(getPageProfile(pages[0]).contentHash === fnv1aHash(pages[0].text));
});
