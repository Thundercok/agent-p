/**
 * Reproducible Performance & Answer-Quality Benchmark for Agent-P's Local Intelligence Stack.
 * Run with: npx tsx scripts/bench-intelligence.ts
 */
import { performance } from "node:perf_hooks";
import { readFileSync } from "node:fs";
import type { IndexedPage, OutlineItem, PageSignals, PageVectorEntry } from "../src/types";
import { embedStatic, maxSimScore, parseStaticModel } from "../src/lib/staticEmbedder";
import { locatePagesLocally } from "../src/lib/localPageLocator";
import { buildExtractiveAnswer } from "../src/lib/extractiveAnswer";
import {
  answerQuestionInstantly,
  explainSelectionInstantly,
  synthesizePageBrief,
} from "../src/lib/microBrain";
import { extractDocumentMap, findRelatedPages } from "../src/lib/documentInsights";
import { buildLiveSearchPreview } from "../src/lib/seamlessUx";
import { exactFind } from "../src/lib/exactFind";
import { TinyLmClient } from "../src/lib/tinyLmClient";
import { EXPLAIN_MODEL_BYTES, SEARCH_MODEL_BYTES } from "../src/lib/modelConsent";

function makeSignals(patch: Partial<PageSignals> = {}): PageSignals {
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
    ...patch,
  };
}

function mkPage(
  page: number,
  text: string,
  headings: string[] = [],
  captions: string[] = [],
  sig: Partial<PageSignals> = {}
): IndexedPage {
  return { page, text, headings, captions, signals: makeSignals(sig), extracted: true };
}

// 1. Small 12-page paper
function buildSmallPaper(): { pages: IndexedPage[]; outline: OutlineItem[] } {
  const outline: OutlineItem[] = [
    { title: "1. Introduction", page: 1, level: 0 },
    { title: "2. Attention Mechanism", page: 3, level: 0 },
    { title: "3. Experiments", page: 7, level: 0 },
    { title: "4. Conclusion", page: 11, level: 0 },
  ];
  const pages: IndexedPage[] = [
    mkPage(1, "Abstract. Sequence transduction models rely on recurrence or convolutions. We propose the Transformer architecture based solely on attention mechanisms.", ["Abstract", "1. Introduction"], [], { hasAbstract: true, hasIntro: true }),
    mkPage(2, "Background on recurrent neural networks and sequential computation bottlenecks. Recurrent models factor computation along symbol positions and preclude parallelization.", ["1.1 Background"], [], { hasRelatedWork: true }),
    mkPage(3, "Definition 2.1: Scaled dot-product attention is defined as computing the dot products of the query with all keys, dividing by square root of d_k, and applying a softmax function to obtain weights on the values.", ["2. Attention Mechanism"], [], { hasMethod: true, equationScore: 6 }),
    mkPage(4, "Multi-head attention allows the model to jointly attend to information from different representation subspaces at different positions. Figure 2.1: Multi-head attention consists of several attention layers running in parallel.", ["2.1 Multi-Head Attention"], ["Figure 2.1: Multi-head attention consists of several attention layers running in parallel."], { hasMethod: true, figureCount: 1 }),
    mkPage(5, "Positional encoding injects information about the relative or absolute position of tokens using sine and cosine functions of different frequencies.", ["2.2 Positional Encoding"], [], { hasMethod: true, equationScore: 5 }),
    mkPage(6, "Why self-attention? Self-attention connects all positions with a constant number of sequentially executed operations, whereas recurrent layers require O(n) sequential operations. Table 1: Maximum path lengths and per-layer complexity.", ["2.3 Why Self-Attention"], ["Table 1: Maximum path lengths and per-layer complexity."], { tableCount: 1 }),
    mkPage(7, "Experiments on WMT 2014 English-to-German translation. Our big Transformer achieves 28.4 BLEU, outperforming previous best models while training in a fraction of the time.", ["3. Experiments"], [], { hasExperiments: true }),
    mkPage(8, "Optimizer and regularization. We used the Adam optimizer with warmup steps and label smoothing of 0.1 to prevent overfitting.", ["3.1 Training Setup"], [], { hasExperiments: true }),
    mkPage(9, "Table 2: Translation quality and training cost comparison across architectures. Transformer achieves superior BLEU scores with lower FLOPs.", ["3.2 Results"], ["Table 2: Translation quality and training cost comparison across architectures."], { hasExperiments: true, tableCount: 1 }),
    mkPage(10, "Limitations and future work. Quadratic memory growth with sequence length remains a challenge for very long documents.", ["3.3 Limitations"], [], { hasLimitations: true }),
    mkPage(11, "4. Conclusion. In conclusion, we presented the Transformer, the first sequence transduction model based entirely on attention, replacing recurrent layers with multi-headed self-attention.", ["4. Conclusion"], [], { hasConclusion: true }),
    mkPage(12, "References. [1] Bahdanau et al. Neural machine translation. [2] Hochreiter and Schmidhuber. Long short-term memory.", ["References"], [], { hasReferences: true, citationCount: 14 }),
  ];
  return { pages, outline };
}

// 2. Large 1,048-page textbook (MIT-scale)
function buildLargeTextbook(totalPages = 1048): { pages: IndexedPage[]; outline: OutlineItem[] } {
  const topics = [
    ["Proofs and Logic", "propositions", "predicates", "quantifiers", "deduction", "soundness"],
    ["Induction", "base case", "inductive hypothesis", "strong induction", "well-ordering", "invariants"],
    ["Number Theory", "divisibility", "prime factorization", "modular arithmetic", "Euler totient", "RSA cryptography"],
    ["Graph Theory", "vertices", "edges", "chromatic number", "bipartite matching", "planar graphs", "spanning trees"],
    ["Asymptotics and Sorting", "recurrence relations", "Master theorem", "MergeSort", "QuickSort", "heap priority"],
    ["Counting and Combinatorics", "bijection", "pigeonhole principle", "binomial coefficients", "permutations", "generating functions"],
    ["Probability and Information", "sample space", "conditional probability", "Bayes rule", "Shannon entropy", "Markov chains"],
    ["Random Walks and Bounds", "expectation", "variance", "Chebyshev inequality", "Chernoff bound", "stationary distribution"],
  ];

  const outline: OutlineItem[] = [];
  const pages: IndexedPage[] = [];

  for (let p = 1; p <= totalPages; p++) {
    const chIdx = Math.min(topics.length - 1, Math.floor(((p - 1) / totalPages) * topics.length));
    const [chTitle, ...kws] = topics[chIdx];
    const isChapterStart = p === 1 || Math.floor(((p - 2) / totalPages) * topics.length) !== chIdx;
    const headings: string[] = [];
    const captions: string[] = [];
    const sig: Partial<PageSignals> = {};

    if (isChapterStart) {
      const h = `${chIdx + 1}. ${chTitle}`;
      outline.push({ title: h, page: p, level: 0 });
      headings.push(h);
    } else if (p % 15 === 0) {
      const h = `${chIdx + 1}.${Math.floor((p % 131) / 15) + 1} ${kws[p % kws.length]}`;
      outline.push({ title: h, page: p, level: 1 });
      headings.push(h);
    }

    // Plant realistic ground-truth anchor pages across the 1,048-page book
    if (p === 120) {
      pages.push(
        mkPage(
          p,
          "Definition 4.1: Shannon entropy measures the average uncertainty or surprise of a discrete random variable X, written H(X) = -sum p(x) log2 p(x). Higher entropy means more bits are needed on average to encode each outcome. Example 4.1: A fair coin flip produces exactly one bit of entropy.",
          ["4.1 Shannon Entropy"],
          [],
          { equationScore: 6 }
        )
      );
      continue;
    }
    if (p === 420) {
      pages.push(
        mkPage(
          p,
          "Definition 5.1: Breadth-first search (BFS) explores a graph level by level using a FIFO queue and guarantees shortest paths in unweighted graphs. Figure 5.2: Frontier layers expanding from source vertex s.",
          ["5.1 Breadth-First Search"],
          ["Figure 5.2: Frontier layers expanding from source vertex s."],
          { figureCount: 1 }
        )
      );
      continue;
    }
    if (p === 510) {
      pages.push(
        mkPage(
          p,
          "Definition 5.8: Depth-first search (DFS) explores as far as possible along each branch using a stack or recursion before backtracking. DFS computes topological orderings and detects directed cycles in O(V + E) time.",
          ["5.8 Depth-First Search"],
          [],
          { equationScore: 4 }
        )
      );
      continue;
    }
    if (p === 740) {
      pages.push(
        mkPage(
          p,
          "Photosynthesis converts light energy into chemical sugar inside plant leaves using chlorophyll pigments. Chloroplasts harvest solar photons to drive carbon fixation.",
          ["7.4 Biological Energy Conversion"],
          []
        )
      );
      continue;
    }
    if (p === 850) {
      pages.push(
        mkPage(
          p,
          "Theorem 8.3: Every finite irreducible and aperiodic Markov chain converges to a unique stationary distribution regardless of its initial state. The entropy rate governs long-run predictability of state transitions [12, 14]. Furthermore, breadth-first reachability verifies irreducibility of the transition graph. In conclusion, ergodicity connects entropy and mixing time.",
          ["8.3 Markov Chain Convergence"],
          [],
          { equationScore: 5, citationCount: 2 }
        )
      );
      continue;
    }
    if (p === 1030) {
      pages.push(
        mkPage(
          p,
          "Chapter 9. Conclusion. In conclusion, mathematical reasoning via induction, graph algorithms, probability bounds, and information entropy provides a unified foundation for computer science. Future directions extend these tools to distributed and quantum algorithms.",
          ["9. Conclusion"],
          [],
          { hasConclusion: true }
        )
      );
      continue;
    }

    const k1 = kws[p % kws.length];
    const k2 = kws[(p + 1) % kws.length];
    const k3 = kws[(p + 2) % kws.length];
    const body = [
      `Section notes for page ${p} on ${chTitle}.`,
      `We analyze ${k1} together with ${k2} in finite discrete structures [${(p % 25) + 1}, ${(p % 17) + 2}].`,
      p % 19 === 0
        ? `Theorem ${chIdx + 1}.${p % 30}: If a structure satisfies ${k1} and ${k2}, then ${k3} holds for all sufficiently large n >= 2.`
        : `Careful analysis of ${k2} reveals structural bounds linking ${k1} and ${k3} across recursive decompositions.`,
      p % 23 === 0
        ? `Table ${chIdx + 1}.${p % 12}: Empirical comparison of ${k1} and ${k2} across problem sizes.`
        : `Notice that standard properties of ${k3} preserve invariants under compositional transformations in ${chTitle}.`,
      `In practice, engineers combine ${k1} with ${k3} to avoid worst-case blowups during computation on large inputs.`,
      `Worked discussion ${p}: consider a concrete instance of ${k2} with n = ${(p % 9) + 3} elements and verify every step carefully.`,
    ].join("\n");

    if (p % 23 === 0) {
      captions.push(`Table ${chIdx + 1}.${p % 12}: Empirical comparison of ${k1} and ${k2} across problem sizes.`);
      sig.tableCount = 1;
    }
    if (p > 1036) {
      sig.hasReferences = true;
      sig.citationCount = 12;
    }

    pages.push(mkPage(p, body, headings, captions, sig));
  }

  return { pages, outline };
}

// 3. Vietnamese 60-page textbook
function buildVietnameseTextbook(): { pages: IndexedPage[]; outline: OutlineItem[] } {
  const outline: OutlineItem[] = [
    { title: "Chương 1: Cấu trúc dữ liệu", page: 1, level: 0 },
    { title: "Chương 2: Độ phức tạp và Quy nạp", page: 15, level: 0 },
    { title: "Chương 3: Hệ điều hành và Khóa chết", page: 35, level: 0 },
    { title: "Chương 4: Kết luận", page: 58, level: 0 },
  ];
  const pages: IndexedPage[] = [];
  for (let p = 1; p <= 60; p++) {
    if (p === 15) {
      pages.push(
        mkPage(
          p,
          "Chương 2: Độ phức tạp và Quy nạp.\nĐịnh nghĩa 2.1: Quy nạp mạnh là phương pháp chứng minh trong đó giả thiết quy nạp giả sử mệnh đề đúng với mọi k <= n trước khi chứng minh cho n+1.\nVí dụ 2.1: Chứng minh mọi số nguyên lớn hơn 1 đều phân tích được thành tích các số nguyên tố.",
          ["Chương 2: Độ phức tạp và Quy nạp"]
        )
      );
    } else if (p === 18) {
      pages.push(
        mkPage(
          p,
          "Định nghĩa 2.4: Quy nạp yếu chỉ giả sử mệnh đề đúng tại bước n để suy ra bước n+1, khác với quy nạp mạnh vốn dùng toàn bộ các bước trước đó.",
          ["2.2 Quy nạp yếu"]
        )
      );
    } else if (p === 35) {
      pages.push(
        mkPage(
          p,
          "Chương 3: Hệ điều hành và Khóa chết.\nĐịnh nghĩa 3.1: Khóa chết là trạng thái trong đó một tập tiến trình bị chặn vĩnh viễn vì mỗi tiến trình giữ tài nguyên mà tiến trình khác đang chờ.\nĐịnh lý 3.1: Khóa chết chỉ xảy ra khi cả bốn điều kiện Coffman cùng thỏa mãn đồng thời.",
          ["Chương 3: Hệ điều hành và Khóa chết"]
        )
      );
    } else if (p === 42) {
      pages.push(
        mkPage(
          p,
          "Phân tích phòng tránh khóa chết trong bộ lập lịch tiến trình. Khi hệ thống phát hiện chu trình chờ đợi, thuật toán thu hồi tài nguyên phá vỡ trạng thái khóa chết và áp dụng quy nạp mạnh để chứng minh tính an toàn.",
          ["3.3 Phòng tránh khóa chết"]
        )
      );
    } else if (p === 58) {
      pages.push(
        mkPage(
          p,
          "Chương 4: Kết luận.\nKết luận: Tài liệu đã trình bày các nền tảng về cấu trúc dữ liệu, độ phức tạp thuật toán, phương pháp quy nạp và xử lý khóa chết trong hệ điều hành.",
          ["Chương 4: Kết luận"],
          [],
          { hasConclusion: true }
        )
      );
    } else {
      pages.push(
        mkPage(
          p,
          `Nội dung trang ${p} trình bày kiến thức về cấu trúc dữ liệu, bộ nhớ ảo, phân trang và thuật toán sắp xếp trong khoa học máy tính hiện đại.`,
          p % 10 === 0 ? [`Mục ${p}: Phân tích hệ thống`] : []
        )
      );
    }
  }
  return { pages, outline };
}

// 4. Math-heavy 40-page document
function buildMathDocument(): { pages: IndexedPage[]; outline: OutlineItem[] } {
  const pages: IndexedPage[] = [];
  for (let p = 1; p <= 40; p++) {
    if (p === 12) {
      pages.push(
        mkPage(
          p,
          "Theorem 3.2: ∀ n ≥ 1, ∑_{i=1}^n i = n(n+1)/2 and ∑_{i=1}^n i^2 = n(n+1)(2n+1)/6.\nProof. By induction on n: base case n=1 gives 1 = 1(2)/2, and adding (n+1) yields (n+1)(n+2)/2.",
          ["3.2 Summation Identities"],
          [],
          { equationScore: 12 }
        )
      );
    } else if (p === 24) {
      pages.push(
        mkPage(
          p,
          "Theorem 6.1 (Cauchy-Schwarz): |⟨u, v⟩|^2 ≤ ⟨u, u⟩ · ⟨v, v⟩ for all u, v ∈ ℝ^d, with equality iff u and v are linearly dependent.",
          ["6.1 Inner Product Inequalities"],
          [],
          { equationScore: 10 }
        )
      );
    } else {
      pages.push(
        mkPage(
          p,
          `Section ${p}: Consider f(x) = ∫_0^x e^{-t^2} dt and let ε > 0 satisfy |f(x) - L| < ε for x ≥ N.`,
          [`Section ${p}`],
          [],
          { equationScore: 8 }
        )
      );
    }
  }
  return { pages, outline: [{ title: "3.2 Summation Identities", page: 12, level: 0 }, { title: "6.1 Inner Product Inequalities", page: 24, level: 0 }] };
}

// 5. Complex layout 30-page document (citations, tables, figures, mixed columns)
function buildComplexLayoutDoc(): { pages: IndexedPage[]; outline: OutlineItem[] } {
  const pages: IndexedPage[] = [];
  for (let p = 1; p <= 30; p++) {
    if (p === 14) {
      pages.push(
        mkPage(
          p,
          "3.4 Cache-Aware B-Trees [1, 4, 9].\nTable 3.2: Latency comparison (ns) across B-Tree, LSM-Tree, and Hash Index [12, 15].\nB-Trees minimize disk seeks by packing hundreds of keys per node [7], whereas LSM-Trees buffer writes sequentially in memory before compaction [8, 11].",
          ["3.4 Cache-Aware B-Trees"],
          ["Table 3.2: Latency comparison (ns) across B-Tree, LSM-Tree, and Hash Index [12, 15]."],
          { tableCount: 1, citationCount: 5 }
        )
      );
    } else {
      pages.push(
        mkPage(
          p,
          `Page ${p} storage engine notes [2, 3]. Write-ahead logging ensures durability during crash recovery [5]. Columnar compression reduces scan bandwidth [6].`,
          p % 5 === 0 ? [`Section ${p}: Storage Internals`] : [],
          [],
          { citationCount: 3 }
        )
      );
    }
  }
  return { pages, outline: [{ title: "3.4 Cache-Aware B-Trees", page: 14, level: 0 }] };
}

// 6. Scanned 40-page PDF (no selectable text)
function buildScannedDoc(): { pages: IndexedPage[]; outline: OutlineItem[] } {
  return {
    pages: Array.from({ length: 40 }, (_, i) => mkPage(i + 1, "")),
    outline: [],
  };
}

async function main() {
  const memStart = process.memoryUsage().heapUsed;

  // Model cold load
  const tModel0 = performance.now();
  const binBuf = readFileSync(new URL("../public/models/potion-base-2M/model.bin", import.meta.url));
  const vocabText = readFileSync(new URL("../public/models/potion-base-2M/vocab.txt", import.meta.url), "utf8");
  const model = parseStaticModel(
    binBuf.buffer.slice(binBuf.byteOffset, binBuf.byteOffset + binBuf.byteLength),
    vocabText
  );
  const modelLoadMs = performance.now() - tModel0;
  const memAfterModel = process.memoryUsage().heapUsed;

  const small = buildSmallPaper();
  const large = buildLargeTextbook(1048);
  const vi = buildVietnameseTextbook();
  const math = buildMathDocument();
  const complex = buildComplexLayoutDoc();
  const scanned = buildScannedDoc();

  const client = new TinyLmClient({}, { loadSearchModel: async () => model });
  await client.init();

  // 1. Embed 1,048-page textbook & measure per-page cost + checkpoints
  let checkpoints = 0;
  const tEmbed0 = performance.now();
  const largeVectors: PageVectorEntry[] = await client.embedDocument(
    large.pages,
    large.outline,
    undefined,
    () => undefined,
    new AbortController().signal,
    { onCheckpoint: () => { checkpoints++; } }
  );
  const embedTotalMs = performance.now() - tEmbed0;
  const embedPerPageMs = embedTotalMs / large.pages.length;

  // Cancellation responsiveness during embedding
  const cancelCtrl = new AbortController();
  let cancelLatencyMs = 0;
  let cancelAt = 0;
  const cancelPromise = client.embedDocument(
    large.pages,
    large.outline,
    undefined,
    (done) => {
      if (done >= 10 && !cancelCtrl.signal.aborted) {
        cancelAt = performance.now();
        cancelCtrl.abort();
      }
    },
    cancelCtrl.signal
  );
  await cancelPromise;
  cancelLatencyMs = cancelAt > 0 ? performance.now() - cancelAt : 0;

  // 2. Cold vs Warm search latency on 1,048-page textbook
  const tColdLex0 = performance.now();
  const lexRes1 = locatePagesLocally("what is shannon entropy?", large.pages, large.outline, large.pages.length);
  const coldLexMs = performance.now() - tColdLex0;

  const tWarmLex0 = performance.now();
  for (let i = 0; i < 10; i++) {
    locatePagesLocally("what is shannon entropy?", large.pages, large.outline, large.pages.length);
  }
  const warmLexMs = (performance.now() - tWarmLex0) / 10;

  // Simulate progressive indexing snapshot copy ([...pages]) + search (exposes WeakMap<IndexedPage[]> thrashing!)
  const tSnap0 = performance.now();
  for (let k = 0; k < 5; k++) {
    const snap = [...large.pages];
    locatePagesLocally("markov chain convergence", snap, large.outline, snap.length);
  }
  const progressiveSnapSearchMs = (performance.now() - tSnap0) / 5;

  // Hybrid search (cold & warm) on 1,048-page book
  const tHyb0 = performance.now();
  const hybRes1 = await client.searchHybrid(
    "how do plants make food from sunlight",
    large.pages,
    large.outline,
    large.pages.length,
    largeVectors
  );
  const coldHybridMs = performance.now() - tHyb0;

  const tHybWarm0 = performance.now();
  for (let i = 0; i < 5; i++) {
    await client.searchHybrid(
      "how do plants make food from sunlight",
      large.pages,
      large.outline,
      large.pages.length,
      largeVectors
    );
  }
  const warmHybridMs = (performance.now() - tHybWarm0) / 5;

  // Conceptual question (search + extractive answer)
  const scorer = client.getSemanticScorer();
  const tConcept0 = performance.now();
  const compMatches = await client.searchHybrid("BFS vs DFS", large.pages, large.outline, large.pages.length, largeVectors);
  const compAns = buildExtractiveAnswer(
    "BFS vs DFS",
    compMatches,
    large.pages,
    large.outline,
    scorer ? (s) => scorer("BFS vs DFS", s) : undefined
  );
  const conceptualCompMs = performance.now() - tConcept0;

  // Live search preview latency across 5 keystrokes on 1,048p book
  const tPreview0 = performance.now();
  for (const q of ["en", "ent", "entr", "entro", "entrop"]) {
    buildLiveSearchPreview(q, large.pages, large.outline, large.pages.length, [], 4);
  }
  const livePreviewMs = (performance.now() - tPreview0) / 5;

  // Explanation latency (page 850 of 1,048-page book — exercises findEarlierPrerequisites across 849 pages!)
  const tExpCold0 = performance.now();
  const briefCold = synthesizePageBrief(large.pages[849], large.pages, large.outline, scorer);
  const explainColdMs = performance.now() - tExpCold0;

  const tExpWarm0 = performance.now();
  for (let i = 0; i < 5; i++) {
    synthesizePageBrief(large.pages[849], large.pages, large.outline, scorer);
  }
  const explainWarmMs = (performance.now() - tExpWarm0) / 5;

  // Follow-up QA latency
  const tFu0 = performance.now();
  const fuRes = answerQuestionInstantly(
    "when does a markov chain converge?",
    large.pages[849],
    large.pages,
    large.outline,
    scorer
  );
  const followUpMs = performance.now() - tFu0;

  // Selection explain latency
  const tSel0 = performance.now();
  const selRes = explainSelectionInstantly(
    "entropy rate governs long-run predictability",
    large.pages[849],
    large.pages,
    large.outline,
    scorer
  );
  const selectionExplainMs = performance.now() - tSel0;

  // Document Map (cold + incremental snapshot) & Related Pages on 1,048-page book
  const tMap0 = performance.now();
  const docMap = extractDocumentMap(large.pages, large.outline);
  const docMapColdMs = performance.now() - tMap0;

  const tMapSnap0 = performance.now();
  const snap2 = [...large.pages];
  extractDocumentMap(snap2, large.outline);
  const docMapSnapMs = performance.now() - tMapSnap0;

  const tRel0 = performance.now();
  const relCold = findRelatedPages(850, large.pages, large.outline, largeVectors);
  const relatedColdMs = performance.now() - tRel0;

  const tRelWarm0 = performance.now();
  for (let i = 0; i < 5; i++) {
    findRelatedPages(850, large.pages, large.outline, largeVectors);
  }
  const relatedWarmMs = (performance.now() - tRelWarm0) / 5;

  // Exact find latency on 1,048p book
  const tExact0 = performance.now();
  const exactRes = exactFind(large.pages, "Shannon entropy", 1);
  const exactFindMs = performance.now() - tExact0;

  // Microbenchmark: 500 maxSimScore calls (simulating sentence ranking across a search)
  const tMaxSim0 = performance.now();
  for (let i = 0; i < 500; i++) {
    maxSimScore(model, "how do plants make food from sunlight", large.pages[i % 100].text.slice(0, 200));
  }
  const maxSim500Ms = performance.now() - tMaxSim0;

  // --- ANSWER QUALITY EVALUATION SUITE ---
  const smallVectors = await client.embedDocument(small.pages, small.outline, undefined, () => undefined, new AbortController().signal);
  const qualityChecks: { name: string; pass: boolean; detail: string }[] = [];

  // Q1: Retrieval recall (exact definition on 1048p book)
  qualityChecks.push({
    name: "1048p Definition retrieval (Shannon entropy)",
    pass: lexRes1[0]?.page === 120,
    detail: `top=p.${lexRes1[0]?.page ?? "none"} (expected p.120)`,
  });

  // Q2: Zero-lexical-overlap semantic retrieval on 1048p book
  qualityChecks.push({
    name: "1048p Zero-overlap semantic search (plants food sunlight -> Photosynthesis)",
    pass: hybRes1.slice(0, 3).some((m) => m.page === 740),
    detail: `top3=[${hybRes1.slice(0, 3).map((m) => m.page).join(",")}] (expected p.740)`,
  });

  // Q3: Cross-page comparison accuracy (BFS p.420 vs DFS p.510 in 1048p book)
  qualityChecks.push({
    name: "1048p Cross-page comparison (BFS vs DFS)",
    pass: compAns?.comparison?.sideA.page === 420 && compAns?.comparison?.sideB.page === 510,
    detail: `sideA=p.${compAns?.comparison?.sideA.page ?? "none"}, sideB=p.${compAns?.comparison?.sideB.page ?? "none"}`,
  });

  // Q4: Earlier-page prerequisite linking (p.850 -> entropy p.120)
  qualityChecks.push({
    name: "1048p Prerequisite link (p.850 -> entropy p.120)",
    pass: Boolean(briefCold?.prerequisites.some((pr) => pr.page === 120 && /entropy/i.test(pr.term))),
    detail: `prereqs=[${(briefCold?.prerequisites || []).map((pr) => `${pr.term}@p.${pr.page}`).join(", ")}]`,
  });

  // Q5: Follow-up QA accuracy on p.850
  qualityChecks.push({
    name: "1048p Follow-up QA (markov chain convergence)",
    pass: Boolean(fuRes?.bullets.some((b) => /stationary distribution/i.test(b.sentence))),
    detail: `headline="${(fuRes?.headline || "").slice(0, 70)}"`,
  });

  // Q6: Vietnamese definition, comparison, prerequisite & conclusion
  const viDef = locatePagesLocally("quy nạp mạnh là gì?", vi.pages, vi.outline, vi.pages.length);
  const viCompM = locatePagesLocally("so sánh quy nạp mạnh và quy nạp yếu", vi.pages, vi.outline, vi.pages.length);
  const viCompAns = buildExtractiveAnswer("so sánh quy nạp mạnh và quy nạp yếu", viCompM, vi.pages, vi.outline);
  const viConc = locatePagesLocally("trang kết luận của tài liệu", vi.pages, vi.outline, vi.pages.length);
  const viBrief42 = synthesizePageBrief(vi.pages[41], vi.pages, vi.outline);
  qualityChecks.push({
    name: "Vietnamese definition + comparison + conclusion",
    pass:
      viDef[0]?.page === 15 &&
      viCompAns?.comparison?.sideA.page === 15 &&
      viCompAns?.comparison?.sideB.page === 18 &&
      viConc[0]?.page === 58,
    detail: `def=p.${viDef[0]?.page}, comp=p.${viCompAns?.comparison?.sideA.page}/p.${viCompAns?.comparison?.sideB.page}, conc=p.${viConc[0]?.page}`,
  });
  qualityChecks.push({
    name: "Vietnamese multi-word prerequisite linking (p.42 -> khóa chết p.35 or quy nạp mạnh p.15)",
    pass: Boolean(viBrief42?.prerequisites.some((pr) => pr.page === 35 || pr.page === 15)),
    detail: `prereqs=[${(viBrief42?.prerequisites || []).map((pr) => `${pr.term}@p.${pr.page}`).join(", ")}]`,
  });

  // Q7: Math notation theorem preservation
  const mathBrief12 = synthesizePageBrief(math.pages[11], math.pages, math.outline);
  const mathBrief24 = synthesizePageBrief(math.pages[23], math.pages, math.outline);
  const mathSearch = locatePagesLocally("Cauchy-Schwarz inequality", math.pages, math.outline, math.pages.length);
  const mathAns = buildExtractiveAnswer("Cauchy-Schwarz inequality", mathSearch, math.pages, math.outline);
  qualityChecks.push({
    name: "Math theorem & formula preservation (Theorem 3.2 & Cauchy-Schwarz)",
    pass:
      Boolean(mathBrief12?.bullets.some((b) => /Theorem 3\.2/.test(b.sentence))) &&
      Boolean(mathBrief24?.bullets.some((b) => /Cauchy-Schwarz/.test(b.sentence))) &&
      Boolean(mathAns?.citations.some((c) => /Cauchy-Schwarz/.test(c.sentence))),
    detail: `p12=${mathBrief12?.bullets.length ?? 0} bullets, p24=${mathBrief24?.bullets.length ?? 0} bullets, cite=${mathAns?.citations.length ?? 0}`,
  });

  // Q8: Complex layout table/comparison + citation denoising
  const cpxMatches = locatePagesLocally("Table 3.2 B-Tree vs LSM-Tree", complex.pages, complex.outline, complex.pages.length);
  const cpxBrief = synthesizePageBrief(complex.pages[13], complex.pages, complex.outline);
  qualityChecks.push({
    name: "Complex layout Table 3.2 retrieval & citation denoising",
    pass: cpxMatches[0]?.page === 14 && Boolean(cpxBrief && !cpxBrief.headline.includes("[12, 15]")),
    detail: `top=p.${cpxMatches[0]?.page}, denoised=${Boolean(cpxBrief && !cpxBrief.headline.includes("[12, 15]"))}`,
  });

  // Q9: Small paper multi-signal retrieval + conclusion + insufficient evidence refusal
  const smConc = await client.searchHybrid("where does the paper conclude", small.pages, small.outline, small.pages.length, smallVectors);
  const smMissing = answerQuestionInstantly("what is the recipe for chocolate cake?", small.pages[2], small.pages, small.outline, scorer);
  qualityChecks.push({
    name: "Small paper conclusion retrieval (p.11)",
    pass: smConc[0]?.page === 11,
    detail: `top=p.${smConc[0]?.page}`,
  });
  qualityChecks.push({
    name: "Insufficient evidence refusal (irrelevant question returns null)",
    pass: smMissing === null,
    detail: `result=${smMissing ? `HALLUCINATED/NOISE: "${smMissing.headline.slice(0, 50)}"` : "null (correct)"}`,
  });

  // Q10: Scanned PDF graceful empty handling
  const scanRes = locatePagesLocally("entropy", scanned.pages, scanned.outline, scanned.pages.length);
  const scanBrief = synthesizePageBrief(scanned.pages[0], scanned.pages, scanned.outline);
  qualityChecks.push({
    name: "Scanned PDF graceful empty handling",
    pass: scanRes.length === 0 && scanBrief === null,
    detail: `matches=${scanRes.length}, brief=${scanBrief}`,
  });

  const memPeak = process.memoryUsage().heapUsed;
  const passedCount = qualityChecks.filter((c) => c.pass).length;

  console.log(
    JSON.stringify(
      {
        sizes: {
          searchModelBytes: SEARCH_MODEL_BYTES,
          explainModelBytes: EXPLAIN_MODEL_BYTES,
          largeVectorEntries: largeVectors.length,
        },
        memoryMB: {
          modelLoadDelta: +((memAfterModel - memStart) / 1e6).toFixed(2),
          heapAfter1048p: +((memPeak - memStart) / 1e6).toFixed(2),
        },
        latencyMs: {
          modelColdParse: +modelLoadMs.toFixed(2),
          embed1048pTotal: +embedTotalMs.toFixed(2),
          embedPerPage: +embedPerPageMs.toFixed(3),
          embedCheckpoints: checkpoints,
          cancelMidEmbed: +cancelLatencyMs.toFixed(2),
          searchColdLex1048p: +coldLexMs.toFixed(2),
          searchWarmLex1048p: +warmLexMs.toFixed(2),
          searchProgressiveSnap1048p: +progressiveSnapSearchMs.toFixed(2),
          searchColdHybrid1048p: +coldHybridMs.toFixed(2),
          searchWarmHybrid1048p: +warmHybridMs.toFixed(2),
          conceptualComparison1048p: +conceptualCompMs.toFixed(2),
          livePreviewAvg1048p: +livePreviewMs.toFixed(2),
          explainPage850Cold: +explainColdMs.toFixed(2),
          explainPage850Warm: +explainWarmMs.toFixed(2),
          followUpPage850: +followUpMs.toFixed(2),
          selectionExplain850: +selectionExplainMs.toFixed(2),
          docMapCold1048p: +docMapColdMs.toFixed(2),
          docMapSnapshot1048p: +docMapSnapMs.toFixed(2),
          relatedPagesCold1048p: +relatedColdMs.toFixed(2),
          relatedPagesWarm1048p: +relatedWarmMs.toFixed(2),
          exactFind1048p: +exactFindMs.toFixed(2),
          maxSim500Calls: +maxSim500Ms.toFixed(2),
        },
        counts: {
          docMapConcepts: docMap.concepts.length,
          docMapLandmarks: docMap.landmarks.length,
          relatedPagesFound: relCold.length,
          exactFindHits: exactRes.total,
          selectionPrereqs: selRes?.prerequisites.length ?? 0,
        },
        quality: {
          passed: passedCount,
          total: qualityChecks.length,
          checks: qualityChecks,
        },
      },
      null,
      2
    )
  );

  client.dispose();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
