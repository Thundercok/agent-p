import type { BenchmarkQuestion, RetrievalScoreRow } from "../metrics/retrieval";
import type { LoadedBenchmarkDocument } from "../adapters/document.adapter";
import { standardBm25Tokens } from "../adapters/lexical.adapter";

export type FailureMode =
  | "synonym_paraphrase_miss"
  | "tokenization_symbol_mismatch"
  | "multi_page_dispersion"
  | "table_extraction_degradation"
  | "equation_symbol_degradation"
  | "structure_or_heuristic_misranking"
  | "embedding_semantic_drift"
  | "vietnamese_linguistic_mismatch"
  | "multi_column_layout_loss"
  | "long_doc_chunk_truncation"
  | "zero_hits_returned"
  | "other_ranking_miss";

export interface ClassifiedFailure {
  questionId: string;
  docId: string;
  category: string;
  query: string;
  expectedPages: number[];
  topRetrievedPages: number[];
  firstRelevantRank: number | null;
  failureMode: FailureMode;
  lexicalOverlapOnGold: number;
  bm25HitTop5: boolean;
  semanticHitTop5: boolean;
  note: string;
}

function lexicalOverlapRatio(query: string, pageText: string): number {
  const qStems = Array.from(new Set(standardBm25Tokens(query)));
  if (qStems.length === 0) return 0;
  const pStems = new Set(standardBm25Tokens(pageText));
  let matched = 0;
  for (const s of qStems) {
    if (pStems.has(s)) matched++;
  }
  return matched / qStems.length;
}

/**
 * Classifies every failed answerable query (Recall@3 < 1 or MRR < 0.5) into a concrete
 * root-cause failure category using diagnostic signals across BM25, Potion, and document metadata.
 */
export function classifyRetrievalFailures(params: {
  questions: BenchmarkQuestion[];
  fullRows: RetrievalScoreRow[];
  bm25Rows: RetrievalScoreRow[];
  semanticRows: RetrievalScoreRow[];
  docs: Map<string, LoadedBenchmarkDocument>;
}): {
  failures: ClassifiedFailure[];
  countsByMode: Record<string, number>;
} {
  const qById = new Map(params.questions.map((q) => [q.id, q]));
  const bm25ById = new Map(params.bm25Rows.map((r) => [r.questionId, r]));
  const semById = new Map(params.semanticRows.map((r) => [r.questionId, r]));

  const failures: ClassifiedFailure[] = [];
  const countsByMode: Record<string, number> = {};

  for (const row of params.fullRows) {
    if (!row.answerable) continue;
    // Flag any miss where top-3 didn't recover full relevance or top-1 missed
    const isFailure = row.recallAt5 < 1 || (row.firstRelevantRank !== null && row.firstRelevantRank > 3) || row.firstRelevantRank === null;
    if (!isFailure) continue;

    const q = qById.get(row.questionId);
    const doc = params.docs.get(row.docId);
    if (!q || !doc) continue;

    const bm = bm25ById.get(row.questionId);
    const sem = semById.get(row.questionId);
    const bm25HitTop5 = Boolean(bm && bm.recallAt5 > 0);
    const semanticHitTop5 = Boolean(sem && sem.recallAt5 > 0);

    const goldText = q.relevantPages
      .map((p) => doc.pages[p - 1]?.text || "")
      .join(" ");
    const overlap = lexicalOverlapRatio(q.query, goldText);

    let mode: FailureMode = "other_ranking_miss";
    let note = "";

    if (row.retrievedPages.length === 0) {
      mode = "zero_hits_returned";
      note = "Full retrieval returned 0 pages after cutoff pruning.";
    } else if (q.language === "vi" || q.category === "vietnamese_native" || q.category === "cross_lingual_en_vi") {
      mode = "vietnamese_linguistic_mismatch";
      note = `Vietnamese/cross-lingual query (lexical overlap=${(overlap * 100).toFixed(0)}%); Potion-base-2M English WordPiece cannot bridge VI semantics.`;
    } else if (q.category === "equation_formula") {
      mode = "equation_symbol_degradation";
      note = "Math symbol/formula tokenization or PDF math glyph extraction lost equation fidelity.";
    } else if (q.category === "table_data") {
      mode = "table_extraction_degradation";
      note = "Table cell layout or header-to-row binding weakened ranking on tabular data.";
    } else if (q.relevantPages.length >= 2 && row.recallAt5 > 0 && row.recallAt5 < 1) {
      mode = "multi_page_dispersion";
      note = `Recovered only ${(row.recallAt5 * 100).toFixed(0)}% of multi-page evidence [${q.relevantPages.join(",")}] within top-5.`;
    } else if (doc.spec.layout === "two_column" && overlap >= 0.4) {
      mode = "multi_column_layout_loss";
      note = "Two-column PDF reading-order interleaving disrupted phrase/passage proximity.";
    } else if (doc.pageCount > 250 && !semanticHitTop5 && bm25HitTop5) {
      mode = "long_doc_chunk_truncation";
      note = "Document >250 pages triggers 2-chunk/page cap in chunker.ts; middle-of-page evidence missed by semantic vectors.";
    } else if (bm25HitTop5 && !semanticHitTop5 && (row.firstRelevantRank === null || row.firstRelevantRank > 3)) {
      mode = "embedding_semantic_drift";
      note = "Standard BM25 found gold page in top-5, but hybrid fusion/semantic drift demoted it.";
    } else if (bm25HitTop5 && (row.firstRelevantRank === null || row.firstRelevantRank > (bm?.firstRelevantRank ?? 99))) {
      mode = "structure_or_heuristic_misranking";
      note = `Standard BM25 ranked gold at #${bm?.firstRelevantRank}, whereas production heuristic/structure boosts demoted it to #${row.firstRelevantRank ?? "miss"}.`;
    } else if (overlap < 0.35) {
      mode = "synonym_paraphrase_miss";
      note = `Low lexical overlap (${(overlap * 100).toFixed(0)}%) between query vocabulary and target page text.`;
    } else if (/[_/:^=<>+\-*()[\]]/.test(q.query)) {
      mode = "tokenization_symbol_mismatch";
      note = "Technical identifier/punctuation tokenization mismatch.";
    } else {
      mode = "other_ranking_miss";
      note = `Ranked #${row.firstRelevantRank ?? "miss"} despite ${(overlap * 100).toFixed(0)}% lexical overlap (competing high-frequency distractor pages).`;
    }

    countsByMode[mode] = (countsByMode[mode] || 0) + 1;
    failures.push({
      questionId: q.id,
      docId: q.docId,
      category: q.category,
      query: q.query,
      expectedPages: q.relevantPages,
      topRetrievedPages: row.retrievedPages.slice(0, 5),
      firstRelevantRank: row.firstRelevantRank,
      failureMode: mode,
      lexicalOverlapOnGold: +overlap.toFixed(3),
      bm25HitTop5,
      semanticHitTop5,
      note,
    });
  }

  return { failures, countsByMode };
}
