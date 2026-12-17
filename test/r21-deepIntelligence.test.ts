import test from "node:test";
import assert from "node:assert/strict";
import type { ExtractedPdfTable, IndexedPage, OutlineItem, PageSignals } from "../src/types";
import {
  findConceptBridgePath,
  getDocumentKnowledgeGraph,
  resolveQueryAliases,
} from "../src/lib/documentGraph";
import {
  extractDirectAnswerFact,
  extractDirectTableCellAnswer,
  extractEnumeratedListAnswer,
  rerankCandidatePagesByPassage,
} from "../src/lib/precisionQa";
import { locatePagesLocally } from "../src/lib/localPageLocator";
import { buildExtractiveAnswer } from "../src/lib/extractiveAnswer";
import { answerQuestionInstantly } from "../src/lib/microBrain";

const emptySignals: PageSignals = {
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

function makePage(
  page: number,
  text: string,
  headings: string[] = [],
  tables?: ExtractedPdfTable[]
): IndexedPage {
  return {
    page,
    text,
    headings,
    captions: tables?.map((tb) => tb.caption || "").filter(Boolean) ?? [],
    signals: {
      ...emptySignals,
      tableCount: tables?.length ?? 0,
    },
    extracted: true,
    ...(tables ? { tables } : {}),
  };
}

test("bidirectional acronym & alias resolver maps RAG <-> Retrieval-Augmented Generation and boosts search", () => {
  const outline: OutlineItem[] = [
    { title: "1 Introduction", page: 1, level: 0 },
    { title: "2 Architecture", page: 4, level: 0 },
    { title: "3 Experiments", page: 8, level: 0 },
  ];

  const pages: IndexedPage[] = [
    makePage(
      1,
      "Introduction. In this paper we introduce Retrieval-Augmented Generation (RAG) for knowledge-intensive NLP tasks.",
      ["1 Introduction"]
    ),
    makePage(2, "Background on neural language models and pretraining corpora."),
    makePage(3, "Related work on dense passage indexing."),
    makePage(
      4,
      "Architecture. Retrieval-Augmented Generation combines a parametric seq2seq generator with a non-parametric dense document index to ground answers in evidence.",
      ["2 Architecture"]
    ),
    makePage(5, "Training details and optimization schedule."),
    makePage(6, "Evaluation datasets and metrics."),
    makePage(7, "Ablation studies on retrieved top-k passages."),
    makePage(
      8,
      "Experiments. RAG achieves 44.5% exact match on Natural Questions while reducing factual hallucination.",
      ["3 Experiments"]
    ),
  ];

  const graph = getDocumentKnowledgeGraph(pages, outline);
  assert.ok(graph.shortToFull.has("rag"), "expected RAG acronym to be extracted");
  assert.equal(graph.shortToFull.get("rag")?.full, "Retrieval-Augmented Generation");

  const resolved = resolveQueryAliases("how does RAG combine generator and index?", pages, outline);
  assert.equal(resolved.resolvedAliases.length, 1);
  assert.equal(resolved.resolvedAliases[0].short, "RAG");
  assert.ok(resolved.expandedTerms.includes("retrieval"));
  assert.ok(resolved.expandedTerms.includes("generation"));

  // Searching with acronym "RAG" must still locate page 4 even though page 4 writes the full phrase!
  const hits = locatePagesLocally("RAG parametric generator dense index", pages, outline, 8);
  assert.equal(hits[0]?.page, 4, `expected p. 4 first, got ${hits[0]?.page}`);

  const extractive = buildExtractiveAnswer("RAG parametric generator", hits, pages, outline);
  assert.ok(extractive?.resolvedAliases?.some((a) => a.short === "RAG"));
});

test("true 2-hop knowledge-graph reasoning discovers intermediate bridging concept across chapters", () => {
  const outline: OutlineItem[] = [
    { title: "Chapter 2 Attention Mechanism", page: 1, level: 0 },
    { title: "Chapter 5 Hardware Efficiency", page: 6, level: 0 },
  ];

  const pages: IndexedPage[] = [
    makePage(1, "Overview of sequence modeling architectures."),
    makePage(
      2,
      "Self-attention eliminates recurrence entirely so every token attends directly to every other token.",
      ["2.1 Self-Attention"]
    ),
    makePage(3, "Positional encodings inject token order information."),
    makePage(4, "Layer normalization stabilizes residual streams."),
    makePage(5, "Multi-head projections split feature dimensions."),
    makePage(
      6,
      "Eliminating recurrence enables massive parallelization across GPU cores during training.",
      ["5.1 Training Parallelization"]
    ),
  ];

  // Notice: NO single page or sentence mentions both "self-attention" and "parallelization"!
  // They connect via the 2-hop bridge concept "recurrence" (p. 2 -> p. 6).
  const bridge = findConceptBridgePath(["self", "attention"], ["parallelization"], pages, outline);
  assert.ok(bridge, "expected a 2-hop concept bridge path");
  assert.equal(bridge!.bridgeKey, "recurrence");
  assert.equal(bridge!.hop1.page, 2);
  assert.equal(bridge!.hop2.page, 6);

  const brief = answerQuestionInstantly(
    "How does self-attention enable parallelization?",
    pages[0],
    pages,
    outline
  );
  assert.ok(brief, "expected multi-hop MicroBrief");
  assert.ok(brief!.reasoningChain, "expected 2-hop reasoningChain on MicroBrief");
  assert.equal(brief!.reasoningChain!.hops.length, 2);
  assert.equal(brief!.reasoningChain!.hops[0].page, 2);
  assert.equal(brief!.reasoningChain!.hops[1].page, 6);
  assert.ok(
    brief!.headline.toLowerCase().includes("recurrence"),
    `expected bridge term in headline, got: ${brief!.headline}`
  );
});

test("direct Table-Cell QA pinpoints exact cell value across structured PDF tables", () => {
  const table: ExtractedPdfTable = {
    id: "tbl-p8-1",
    page: 8,
    caption: "Table 2: Translation quality on WMT 2014 English-to-German and English-to-French.",
    headers: ["Model", "EN-DE BLEU", "EN-FR BLEU", "Training Cost"],
    rows: [
      ["ConvS2S", "25.16", "40.46", "9.6e18"],
      ["Transformer (base)", "27.3", "38.1", "3.3e18"],
      ["Transformer (big)", "28.4", "41.8", "2.3e19"],
    ],
    bbox: { x: 40, y: 120, width: 420, height: 140 },
    confidence: 0.92,
    numericCellCount: 9,
  };

  const pages: IndexedPage[] = [
    makePage(1, "Abstract. We propose the Transformer architecture."),
    makePage(8, "Table 2 summarizes our WMT14 translation results across models.", ["6 Results"], [table]),
  ];

  const hit = extractDirectTableCellAnswer("What EN-DE BLEU score did Transformer big achieve?", pages, []);
  assert.ok(hit, "expected exact table cell hit");
  assert.equal(hit!.fact.kind, "table_cell");
  assert.equal(hit!.fact.value, "28.4");
  assert.equal(hit!.fact.page, 8);
  assert.ok(hit!.fact.label.includes("Transformer (big)"));

  const brief = answerQuestionInstantly(
    "What EN-DE BLEU score did Transformer big get?",
    pages[0],
    pages,
    []
  );
  assert.ok(brief?.directFact, "expected directFact on follow-up MicroBrief");
  assert.equal(brief!.directFact!.value, "28.4");
  assert.ok(brief!.tables && brief!.tables.length === 1);
});

test("structured enumeration extractor reconstructs complete numbered & inline lists intact", () => {
  const pages: IndexedPage[] = [
    makePage(
      12,
      [
        "7.2 Deadlock Characterization",
        "A deadlock situation can arise if the following four necessary conditions hold simultaneously:",
        "1. Mutual exclusion: at least one resource must be held in a nonsharable mode.",
        "2. Hold and wait: a process must be holding at least one resource and waiting to acquire additional resources.",
        "3. No preemption: resources cannot be forcibly taken away from a process.",
        "4. Circular wait: a closed chain of processes exists where each waits for a resource held by the next.",
      ].join("\n"),
      ["7.2 Deadlock Characterization"]
    ),
  ];

  const listFact = extractEnumeratedListAnswer("What are the 4 conditions for deadlock?", pages, []);
  assert.ok(listFact, "expected reconstructed enumerated list");
  assert.equal(listFact!.kind, "list");
  assert.equal(listFact!.items?.length, 4);
  assert.ok(listFact!.items![0].toLowerCase().includes("mutual exclusion"));
  assert.ok(listFact!.items![3].toLowerCase().includes("circular wait"));

  // Also test Big-O formula extraction
  const algoPages: IndexedPage[] = [
    makePage(
      5,
      "Mergesort divides the array in half recursively and merges in linear time, achieving worst-case time complexity O(n log n).",
      ["2.3 Mergesort"]
    ),
  ];
  const formulaHit = extractDirectAnswerFact(
    "What is the time complexity of mergesort?",
    algoPages,
    algoPages,
    []
  );
  assert.ok(formulaHit?.fact, "expected exact Big-O formula fact");
  assert.equal(formulaHit!.fact.kind, "formula");
  assert.equal(formulaHit!.fact.value, "O(n log n)");
});

test("late-interaction passage reranker promotes tight 2-sentence answer window over scattered keyword mentions", () => {
  const scatteredPage = makePage(
    2,
    [
      "Gradient updates are computed over mini-batches during early training iterations.",
      "Several chapters later we review dataset preprocessing, tokenization, and vocabulary compression strategies.",
      "Hardware accelerators vary in memory bandwidth, cache hierarchy, and interconnect topology.",
      "Activation clipping and numerical stability are briefly noted as optional tricks.",
    ].join(" ")
  );

  const focusedPage = makePage(
    7,
    [
      "Deep networks often suffer when backpropagation shrinks error signals across layers.",
      "Residual skip connections prevent vanishing gradient instability by preserving direct gradient flow across layers.",
    ].join(" ")
  );

  const reranked = rerankCandidatePagesByPassage(
    "how do residual skip connections prevent vanishing gradient",
    [scatteredPage, focusedPage],
    ["residual", "skip", "connections", "vanishing", "gradient"],
    []
  );

  const focusedScore = reranked.get(7)?.passageScore ?? 0;
  const scatteredScore = reranked.get(2)?.passageScore ?? 0;
  assert.ok(
    focusedScore > scatteredScore * 2,
    `expected tight passage (${focusedScore}) to decisively beat scattered page (${scatteredScore})`
  );
  assert.ok(reranked.get(7)?.bestHighlight.toLowerCase().includes("residual"));
});

test("semanticPageHints + multi-turn follow-up memory find paraphrased book-wide answers", () => {
  const pages: IndexedPage[] = [
    makePage(1, "Introduction to distributed consensus protocols and state machine replication."),
    makePage(
      9,
      "Byzantine fault tolerance ensures safety even when arbitrary nodes send conflicting messages.",
      ["4.2 Byzantine Fault Tolerance"]
    ),
    makePage(
      15,
      "To mitigate Byzantine failures, replicas run a three-phase commit protocol requiring 3f + 1 nodes.",
      ["5.1 Three-Phase Commit"]
    ),
  ];

  // Multi-turn pronoun follow-up ("How many nodes does it require?") relies on 2 turns of history!
  const brief = answerQuestionInstantly(
    "How many nodes does it require?",
    pages[0],
    pages,
    [],
    undefined,
    {
      previousQuestions: ["What is Byzantine fault tolerance?", "How does it ensure safety?"],
      semanticPageHints: [15],
      allowBookFallback: true,
    }
  );
  assert.ok(brief, "expected multi-turn follow-up answer");
  assert.equal(brief!.bullets[0]?.page, 15);
  assert.ok(brief!.bullets[0]?.sentence.includes("3f + 1"));
});
