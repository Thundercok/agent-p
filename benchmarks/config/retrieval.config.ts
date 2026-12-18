export type AblationConfigId =
  | "A0_bm25"
  | "A1_lexical_nostruct"
  | "A1_lexical_prod"
  | "B_semantic_potion"
  | "B2_semantic_maxsim"
  | "C_hybrid_nostruct"
  | "D_hybrid_struct"
  | "E_full_retrieval";

export interface AblationConfigSpec {
  id: AblationConfigId;
  label: string;
  group: "A_lexical" | "B_semantic" | "C_hybrid" | "D_hybrid_struct" | "E_full";
  usesPotionModel: boolean;
  usesDocumentStructure: boolean;
  usesPassageRerank: boolean;
  usesMaxSim: boolean;
  description: string;
}

/**
 * Explicit ablation matrix isolating every intelligence layer without modifying production code:
 * - A0_bm25: Standard pure Okapi BM25 baseline (k1=1.4, b=0.72) using production tokenization/stemming,
 *   explicitly separated from Agent P's heuristic-enriched production lexical locator.
 * - A1_lexical_nostruct: Production locatePagesLocally() with outline/headings/captions/signals/tables stripped,
 *   lightweight mode (skips Pass-2 PRF and 2-sentence passage reranker).
 * - A1_lexical_prod: Full production locatePagesLocally() with all structure, query intelligence,
 *   document graph, typo repair, zones, PRF, and 2-sentence passage reranking (zero learned model).
 * - B_semantic_potion: Pure Potion-base-2M bi-encoder Int8 cosine over production chunks (zero lexical ranking).
 * - B2_semantic_maxsim: Pure Potion-base-2M bi-encoder + production specificity-weighted MaxSim reranking (zero lexical ranking).
 * - C_hybrid_nostruct: Production TinyLmClient.searchHybrid() with outline/headings/captions/signals/tables stripped
 *   (isolates lexical + Potion hybrid fusion without document structure metadata).
 * - D_hybrid_struct: Production TinyLmClient.searchHybrid() with outline, headings, captions, PageSignals, tables,
 *   and DocumentZoneGraph enabled (using lightweight lexical path without Pass-2 PRF / passage reranker).
 * - E_full_retrieval: Complete production retrieval path (TinyLmClient.searchHybrid() with full locatePagesLocally
 *   + Potion bi-encoder + MaxSim + structure + PRF + passage reranker, excluding SmolLM2 generation).
 */
export const ABLATION_CONFIGS: AblationConfigSpec[] = [
  {
    id: "A0_bm25",
    label: "A0: Standard BM25 Baseline",
    group: "A_lexical",
    usesPotionModel: false,
    usesDocumentStructure: false,
    usesPassageRerank: false,
    usesMaxSim: false,
    description:
      "Pure Okapi BM25 (k1=1.4, b=0.72) over production page text/tokens; standard IR baseline without Agent-P heuristics.",
  },
  {
    id: "A1_lexical_nostruct",
    label: "A1a: Prod Lexical (No Structure, No PRF)",
    group: "A_lexical",
    usesPotionModel: false,
    usesDocumentStructure: false,
    usesPassageRerank: false,
    usesMaxSim: false,
    description:
      "Production locatePagesLocally (lightweight) with outline, headings, captions, signals, and tables zeroed.",
  },
  {
    id: "A1_lexical_prod",
    label: "A1b: Prod Lexical + Structure (Zero-ML)",
    group: "A_lexical",
    usesPotionModel: false,
    usesDocumentStructure: true,
    usesPassageRerank: true,
    usesMaxSim: false,
    description:
      "Full production locatePagesLocally (BM25 + structure + query intelligence + graph + typo repair + zones + PRF + passage rerank).",
  },
  {
    id: "B_semantic_potion",
    label: "B1: Semantic-Only (Potion Bi-Encoder)",
    group: "B_semantic",
    usesPotionModel: true,
    usesDocumentStructure: false,
    usesPassageRerank: false,
    usesMaxSim: false,
    description:
      "Pure Potion-base-2M (2.23 MB) Int8 cosine scan over production chunks; zero lexical or structural signals.",
  },
  {
    id: "B2_semantic_maxsim",
    label: "B2: Semantic-Only (Potion + MaxSim)",
    group: "B_semantic",
    usesPotionModel: true,
    usesDocumentStructure: false,
    usesPassageRerank: false,
    usesMaxSim: true,
    description:
      "Pure Potion-base-2M bi-encoder candidate retrieval reranked by production scorePreparedMaxSim (zero lexical signals).",
  },
  {
    id: "C_hybrid_nostruct",
    label: "C: Hybrid (Lexical + Potion, No Structure)",
    group: "C_hybrid",
    usesPotionModel: true,
    usesDocumentStructure: false,
    usesPassageRerank: false,
    usesMaxSim: true,
    description:
      "Production TinyLmClient.searchHybrid() over structure-stripped pages and empty outline.",
  },
  {
    id: "D_hybrid_struct",
    label: "D: Hybrid + Document Structure",
    group: "D_hybrid_struct",
    usesPotionModel: true,
    usesDocumentStructure: true,
    usesPassageRerank: false,
    usesMaxSim: true,
    description:
      "Production TinyLmClient.searchHybrid() with outline, headings, captions, PageSignals, tables, and DocumentZoneGraph (without PRF/passage rerank).",
  },
  {
    id: "E_full_retrieval",
    label: "E: Full Production Retrieval",
    group: "E_full",
    usesPotionModel: true,
    usesDocumentStructure: true,
    usesPassageRerank: true,
    usesMaxSim: true,
    description:
      "Complete production TinyLmClient.searchHybrid() pipeline (full locatePagesLocally + Potion bi-encoder + MaxSim + structure + PRF + passage rerank).",
  },
];

export const RETRIEVAL_TOP_K = 10;
export const BENCHMARK_LATENCY_WARM_ITERS = 5;
export const BOOTSTRAP_RESAMPLES = 2000;
