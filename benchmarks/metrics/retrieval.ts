export type QuestionCategory =
  | "exact_keyword"
  | "paraphrase_conceptual"
  | "vague_conversational"
  | "definition"
  | "equation_formula"
  | "table_data"
  | "figure_caption"
  | "cross_page_comparison"
  | "multi_hop"
  | "structural_navigation"
  | "vietnamese_native"
  | "cross_lingual_en_vi"
  | "unanswerable"
  | "false_premise"
  | "topical_non_supporting";

export type QuestionDifficulty = "easy" | "medium" | "hard";

export interface BenchmarkQuestion {
  id: string;
  docId: string;
  category: QuestionCategory;
  difficulty: QuestionDifficulty;
  language: "en" | "vi" | "en-vi";
  query: string;
  answerable: boolean;
  /** Verified relevant 1-based page numbers (empty for unanswerable/false_premise/topical_non_supporting). */
  relevantPages: number[];
  /** Optional graded relevance map (page -> grade 1..3; defaults to 2 for all relevantPages). */
  gradedRelevance?: Record<number, number>;
  /** Key ground-truth phrases/values that MUST appear on a truly supporting passage (for passage-level metrics). */
  expectedPassages: string[];
  /** Concise verified ground-truth answer summary or abstention rationale. */
  goldAnswer: string;
  /** Optional structural tags for Addendum analysis (e.g., "two_column", "table", "equation", "unfamiliar_structure"). */
  tags?: string[];
  /** Optional current page context for local/follow-up QA tests. */
  currentPage?: number;
}

export interface RetrievalScoreRow {
  questionId: string;
  docId: string;
  category: QuestionCategory;
  difficulty: QuestionDifficulty;
  answerable: boolean;
  retrievedPages: number[];
  retrievedScores: number[];
  latencyMs: number;
  // Page-level metrics
  recallAt1: number;
  recallAt3: number;
  recallAt5: number;
  recallAt10: number;
  precisionAt1: number;
  precisionAt3: number;
  precisionAt5: number;
  mrr: number;
  ndcgAt5: number;
  ndcgAt10: number;
  firstRelevantRank: number | null;
  // Passage-level metrics (checks whether top-k retrieved pages/highlights contain expectedPassages)
  passageRecallAt1: number;
  passageRecallAt3: number;
  passageRecallAt5: number;
  passageMrr: number;
}

export function computeRecallAtK(retrieved: number[], relevant: number[], k: number): number {
  if (relevant.length === 0) return 0;
  const relSet = new Set(relevant);
  const top = retrieved.slice(0, k);
  let hits = 0;
  const seen = new Set<number>();
  for (const p of top) {
    if (relSet.has(p) && !seen.has(p)) {
      hits++;
      seen.add(p);
    }
  }
  return hits / relSet.size;
}

export function computePrecisionAtK(retrieved: number[], relevant: number[], k: number): number {
  if (k <= 0) return 0;
  const relSet = new Set(relevant);
  const top = retrieved.slice(0, k);
  if (top.length === 0) return 0;
  let hits = 0;
  const seen = new Set<number>();
  for (const p of top) {
    if (relSet.has(p) && !seen.has(p)) {
      hits++;
      seen.add(p);
    }
  }
  return hits / k;
}

export function computeMrr(retrieved: number[], relevant: number[]): { mrr: number; firstRank: number | null } {
  if (relevant.length === 0) return { mrr: 0, firstRank: null };
  const relSet = new Set(relevant);
  for (let i = 0; i < retrieved.length; i++) {
    if (relSet.has(retrieved[i])) {
      return { mrr: 1 / (i + 1), firstRank: i + 1 };
    }
  }
  return { mrr: 0, firstRank: null };
}

export function computeNdcgAtK(
  retrieved: number[],
  relevant: number[],
  k: number,
  graded?: Record<number, number>
): number {
  if (relevant.length === 0 || k <= 0) return 0;
  const gainOf = (page: number): number => {
    if (graded && graded[page] !== undefined) return graded[page];
    return relevant.includes(page) ? 2 : 0;
  };

  let dcg = 0;
  const seen = new Set<number>();
  const top = retrieved.slice(0, k);
  for (let i = 0; i < top.length; i++) {
    const p = top[i];
    if (seen.has(p)) continue;
    seen.add(p);
    const rel = gainOf(p);
    if (rel > 0) {
      dcg += (Math.pow(2, rel) - 1) / Math.log2(i + 2);
    }
  }

  const idealGains = Array.from(new Set(relevant))
    .map((p) => gainOf(p))
    .sort((a, b) => b - a)
    .slice(0, k);
  let idcg = 0;
  for (let i = 0; i < idealGains.length; i++) {
    idcg += (Math.pow(2, idealGains[i]) - 1) / Math.log2(i + 2);
  }
  return idcg > 0 ? dcg / idcg : 0;
}

function normForMatch(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Checks passage-level support: does the retrieved page's text (or retrieved highlight snippet)
 * contain at least one verified ground-truth passage substring AND belong to the relevant page set?
 */
export function evaluatePassageSupport(
  retrievedPages: number[],
  retrievedHighlights: Array<string | undefined>,
  pageTextByNum: Map<number, string>,
  question: BenchmarkQuestion
): { passageRecallAt1: number; passageRecallAt3: number; passageRecallAt5: number; passageMrr: number } {
  if (!question.answerable || question.expectedPassages.length === 0) {
    return { passageRecallAt1: 0, passageRecallAt3: 0, passageRecallAt5: 0, passageMrr: 0 };
  }
  const needles = question.expectedPassages.map(normForMatch).filter(Boolean);
  const relSet = new Set(question.relevantPages);

  const pageMatchesPassage = (idx: number): boolean => {
    const p = retrievedPages[idx];
    if (!relSet.has(p)) return false;
    const text = normForMatch(pageTextByNum.get(p) || "");
    const hl = normForMatch(retrievedHighlights[idx] || "");
    // Passage-level match: either the highlight window matches a key term or the page text contains the ground-truth snippet
    return needles.some((n) => text.includes(n) || (hl.length >= 6 && n.includes(hl)));
  };

  let firstRank: number | null = null;
  for (let i = 0; i < retrievedPages.length; i++) {
    if (pageMatchesPassage(i)) {
      firstRank = i + 1;
      break;
    }
  }
  return {
    passageRecallAt1: firstRank !== null && firstRank <= 1 ? 1 : 0,
    passageRecallAt3: firstRank !== null && firstRank <= 3 ? 1 : 0,
    passageRecallAt5: firstRank !== null && firstRank <= 5 ? 1 : 0,
    passageMrr: firstRank !== null ? 1 / firstRank : 0,
  };
}

export function scoreRetrievalRow(
  question: BenchmarkQuestion,
  retrievedPages: number[],
  retrievedScores: number[],
  retrievedHighlights: Array<string | undefined>,
  pageTextByNum: Map<number, string>,
  latencyMs: number
): RetrievalScoreRow {
  const { mrr, firstRank } = computeMrr(retrievedPages, question.relevantPages);
  const passage = evaluatePassageSupport(
    retrievedPages,
    retrievedHighlights,
    pageTextByNum,
    question
  );
  return {
    questionId: question.id,
    docId: question.docId,
    category: question.category,
    difficulty: question.difficulty,
    answerable: question.answerable,
    retrievedPages,
    retrievedScores,
    latencyMs,
    recallAt1: computeRecallAtK(retrievedPages, question.relevantPages, 1),
    recallAt3: computeRecallAtK(retrievedPages, question.relevantPages, 3),
    recallAt5: computeRecallAtK(retrievedPages, question.relevantPages, 5),
    recallAt10: computeRecallAtK(retrievedPages, question.relevantPages, 10),
    precisionAt1: computePrecisionAtK(retrievedPages, question.relevantPages, 1),
    precisionAt3: computePrecisionAtK(retrievedPages, question.relevantPages, 3),
    precisionAt5: computePrecisionAtK(retrievedPages, question.relevantPages, 5),
    mrr,
    ndcgAt5: computeNdcgAtK(retrievedPages, question.relevantPages, 5, question.gradedRelevance),
    ndcgAt10: computeNdcgAtK(retrievedPages, question.relevantPages, 10, question.gradedRelevance),
    firstRelevantRank: firstRank,
    ...passage,
  };
}

export interface AggregateRetrievalMetrics {
  count: number;
  recallAt1: number;
  recallAt3: number;
  recallAt5: number;
  recallAt10: number;
  precisionAt1: number;
  precisionAt3: number;
  precisionAt5: number;
  mrr: number;
  ndcgAt5: number;
  ndcgAt10: number;
  passageRecallAt1: number;
  passageRecallAt3: number;
  passageRecallAt5: number;
  passageMrr: number;
  medianLatencyMs: number;
  p95LatencyMs: number;
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

export function aggregateRetrievalRows(rows: RetrievalScoreRow[]): AggregateRetrievalMetrics {
  const ans = rows.filter((r) => r.answerable);
  const n = ans.length;
  const avg = (fn: (r: RetrievalScoreRow) => number) =>
    n > 0 ? ans.reduce((s, r) => s + fn(r), 0) / n : 0;
  const latencies = rows.map((r) => r.latencyMs);
  return {
    count: n,
    recallAt1: avg((r) => r.recallAt1),
    recallAt3: avg((r) => r.recallAt3),
    recallAt5: avg((r) => r.recallAt5),
    recallAt10: avg((r) => r.recallAt10),
    precisionAt1: avg((r) => r.precisionAt1),
    precisionAt3: avg((r) => r.precisionAt3),
    precisionAt5: avg((r) => r.precisionAt5),
    mrr: avg((r) => r.mrr),
    ndcgAt5: avg((r) => r.ndcgAt5),
    ndcgAt10: avg((r) => r.ndcgAt10),
    passageRecallAt1: avg((r) => r.passageRecallAt1),
    passageRecallAt3: avg((r) => r.passageRecallAt3),
    passageRecallAt5: avg((r) => r.passageRecallAt5),
    passageMrr: avg((r) => r.passageMrr),
    medianLatencyMs: percentile(latencies, 50),
    p95LatencyMs: percentile(latencies, 95),
  };
}
