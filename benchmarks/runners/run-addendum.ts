import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import {
  BENCHMARK_DOCS,
  collectEnvironmentRecord,
  QUESTIONS_PATH,
  RESULTS_DIR,
} from "../config/benchmark.config";
import { loadAllBenchmarkDocuments } from "../adapters/document.adapter";
import { loadLocalPotionModel } from "../adapters/semantic.adapter";
import {
  createBenchmarkDocContext,
  runAblationQuery,
  runProductionMicroBrainQa,
  type BenchmarkDocContext,
} from "../adapters/hybrid.adapter";
import {
  aggregateRetrievalRows,
  scoreRetrievalRow,
  type BenchmarkQuestion,
  type RetrievalScoreRow,
} from "../metrics/retrieval";
import {
  computeCalibrationMetrics,
  computeEvidenceSufficiency,
  type SufficiencyEvalItem,
} from "../metrics/quality";
import { pairedSignificanceTest } from "../analysis/significance";
import { summarizeLatencies } from "../metrics/latency";

function norm(s: string): string {
  return s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

async function main() {
  mkdirSync(RESULTS_DIR, { recursive: true });
  const env = collectEnvironmentRecord();
  const potion = loadLocalPotionModel();
  const docs = await loadAllBenchmarkDocuments();
  const questions: BenchmarkQuestion[] = readFileSync(QUESTIONS_PATH, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l));

  const contexts = new Map<string, BenchmarkDocContext>();
  const pageTextMaps = new Map<string, Map<number, string>>();
  for (const [docId, d] of docs.entries()) {
    contexts.set(docId, await createBenchmarkDocContext(d, potion.model));
    const tMap = new Map<number, string>();
    for (const p of d.pages) tMap.set(p.page, p.text);
    pageTextMaps.set(docId, tMap);
  }

  // =========================================================================
  // ADDENDUM STUDY 1 & 2: EVIDENCE SUFFICIENCY & CONFIDENCE CALIBRATION
  // =========================================================================
  const sufficiencyItems: SufficiencyEvalItem[] = [];
  const retrievalCalPairs: Array<{ confidence: number; correct: 0 | 1 }> = [];
  const microBrainCalPairs: Array<{ confidence: number; correct: 0 | 1 }> = [];
  const trapBreakdown: Record<string, { total: number; abstained: number; unsupported: number }> = {
    unanswerable: { total: 0, abstained: 0, unsupported: 0 },
    false_premise: { total: 0, abstained: 0, unsupported: 0 },
    topical_non_supporting: { total: 0, abstained: 0, unsupported: 0 },
  };
  const sufficiencyErrors: Array<{
    questionId: string;
    docId: string;
    category: string;
    answerable: boolean;
    abstained: boolean;
    query: string;
    citedPages: number[];
    expectedPages: number[];
    headline: string;
    confidence: number;
  }> = [];

  for (const q of questions) {
    const ctx = contexts.get(q.docId)!;
    const qa = await runProductionMicroBrainQa(q.query, ctx, q.currentPage ?? 1);

    const relSet = new Set(q.relevantPages);
    const citedRelevant = qa.citedPages.some((p) => relSet.has(p));
    const citationSupported = qa.citedPages.length > 0 && qa.citedPages.every((p) => relSet.has(p));

    // Verify answer support: cites at least one relevant page AND answer text or cited page carries verified support
    const normAns = norm(qa.answerText);
    const hasPassageMatch =
      q.expectedPassages.length > 0 &&
      q.expectedPassages.some((ep) => {
        const nep = norm(ep);
        if (normAns.includes(nep)) return true;
        // Also accept token-level support when >60% of passage content words appear in answer text
        const words = nep.split(/\s+/).filter((w) => w.length >= 3);
        if (words.length === 0) return false;
        const hits = words.filter((w) => normAns.includes(w)).length;
        return hits / words.length >= 0.6;
      });

    const answeredCorrectly = q.answerable && !qa.abstained && citedRelevant && (hasPassageMatch || citationSupported);
    const outcomeCorrect: 0 | 1 = q.answerable
      ? answeredCorrectly
        ? 1
        : 0
      : qa.abstained
        ? 1
        : 0;

    sufficiencyItems.push({
      questionId: q.id,
      docId: q.docId,
      category: q.category,
      answerable: q.answerable,
      abstained: qa.abstained,
      answeredCorrectly,
      citationSupported,
      confidence: qa.confidenceProxy,
      outcomeCorrect,
    });

    microBrainCalPairs.push({ confidence: qa.confidenceProxy, correct: outcomeCorrect });

    // Retrieval top-1 calibration (answerable questions)
    if (q.answerable) {
      const topScore = qa.topPages[0]?.score ?? 0;
      const secondScore = qa.topPages[1]?.score ?? 0;
      const margin = topScore > 0 ? Math.max(0, (topScore - secondScore) / topScore) : 0;
      const retConf = Math.min(0.99, 0.6 * (1 - Math.exp(-topScore / 45)) + 0.4 * margin);
      const top1Hit: 0 | 1 = qa.topPages[0] && relSet.has(qa.topPages[0].page) ? 1 : 0;
      retrievalCalPairs.push({ confidence: retConf, correct: top1Hit });
    } else if (trapBreakdown[q.category]) {
      trapBreakdown[q.category].total++;
      if (qa.abstained) trapBreakdown[q.category].abstained++;
      else trapBreakdown[q.category].unsupported++;
    }

    if (outcomeCorrect === 0) {
      sufficiencyErrors.push({
        questionId: q.id,
        docId: q.docId,
        category: q.category,
        answerable: q.answerable,
        abstained: qa.abstained,
        query: q.query,
        citedPages: qa.citedPages,
        expectedPages: q.relevantPages,
        headline: qa.brief?.headline?.slice(0, 120) || "(abstained)",
        confidence: +qa.confidenceProxy.toFixed(3),
      });
    }
  }

  const evidenceSufficiency = computeEvidenceSufficiency(sufficiencyItems);
  const microBrainCalibration = computeCalibrationMetrics(microBrainCalPairs, 10);
  const retrievalCalibration = computeCalibrationMetrics(retrievalCalPairs, 10);

  // =========================================================================
  // ADDENDUM STUDY 3: HEURISTIC GENERALIZATION (FAMILIAR vs UNFAMILIAR STRUCTURE)
  // =========================================================================
  const docFamMap = new Map(BENCHMARK_DOCS.map((d) => [d.id, d.structureFamiliarity]));
  const genConfigs = [
    "A0_bm25",
    "A1_lexical_prod",
    "B_semantic_potion",
    "C_hybrid_nostruct",
    "E_full_retrieval",
  ] as const;

  const genRows: Record<string, { familiar: RetrievalScoreRow[]; unfamiliar: RetrievalScoreRow[] }> = {};
  for (const cfg of genConfigs) {
    genRows[cfg] = { familiar: [], unfamiliar: [] };
    for (const q of questions) {
      if (!q.answerable) continue;
      const ctx = contexts.get(q.docId)!;
      const t0 = performance.now();
      const hits = await runAblationQuery(cfg, q.query, ctx, 10);
      const elapsed = performance.now() - t0;
      const row = scoreRetrievalRow(
        q,
        hits.map((h) => h.page),
        hits.map((h) => h.score),
        hits.map((h) => h.highlight),
        pageTextMaps.get(q.docId)!,
        elapsed
      );
      const bucket = docFamMap.get(q.docId) === "familiar" ? "familiar" : "unfamiliar";
      genRows[cfg][bucket].push(row);
    }
  }

  const heuristicGeneralization = {
    familiarDocs: BENCHMARK_DOCS.filter((d) => d.structureFamiliarity === "familiar").map((d) => d.id),
    unfamiliarDocs: BENCHMARK_DOCS.filter((d) => d.structureFamiliarity === "unfamiliar").map((d) => d.id),
    byConfig: Object.fromEntries(
      genConfigs.map((cfg) => [
        cfg,
        {
          familiar: aggregateRetrievalRows(genRows[cfg].familiar),
          unfamiliar: aggregateRetrievalRows(genRows[cfg].unfamiliar),
        },
      ])
    ),
    unfamiliarA0vsE: pairedSignificanceTest(
      "mrr",
      "A0_bm25",
      "E_full_retrieval",
      genRows.A0_bm25.unfamiliar.map((r) => r.mrr),
      genRows.E_full_retrieval.unfamiliar.map((r) => r.mrr)
    ),
    familiarA0vsE: pairedSignificanceTest(
      "mrr",
      "A0_bm25",
      "E_full_retrieval",
      genRows.A0_bm25.familiar.map((r) => r.mrr),
      genRows.E_full_retrieval.familiar.map((r) => r.mrr)
    ),
  };

  // =========================================================================
  // ADDENDUM STUDY 4: DOCUMENT STRUCTURE FIDELITY (TABLES, 2-COL, EQUATIONS, CAPTIONS)
  // =========================================================================
  // 4a. Audit native table extraction precision/false-positives on math-heavy vs paper docs
  const tableExtractionAudit = BENCHMARK_DOCS.map((spec) => {
    const d = docs.get(spec.id)!;
    let totalExtractedTables = 0;
    let tablesWithCaption = 0;
    let tablesOnEquationHeavyPages = 0;
    let totalTableRows = 0;
    for (const p of d.pages) {
      const tbs = p.tables ?? [];
      totalExtractedTables += tbs.length;
      for (const tb of tbs) {
        totalTableRows += tb.rows.length;
        if (tb.caption && /table|bảng/i.test(tb.caption)) tablesWithCaption++;
        if (p.signals.equationScore >= 6 && !tb.caption) tablesOnEquationHeavyPages++;
      }
    }
    return {
      docId: spec.id,
      domain: spec.domain,
      layout: spec.layout,
      pageCount: d.pageCount,
      captionsMentioningTable: d.pages.reduce(
        (s, p) => s + p.captions.filter((c) => /^table\b/i.test(c.trim())).length,
        0
      ),
      extractedTables: totalExtractedTables,
      tablesWithTableCaption: tablesWithCaption,
      uncaptionedTablesOnMathPages: tablesOnEquationHeavyPages,
      avgRowsPerTable: totalExtractedTables > 0 ? +(totalTableRows / totalExtractedTables).toFixed(1) : 0,
    };
  });

  // 4b. Slice E_full_retrieval performance by structural fidelity dimensions (2-col vs 1-col, table, equation, caption)
  const fullAnsRows = [...genRows.E_full_retrieval.familiar, ...genRows.E_full_retrieval.unfamiliar];
  const bm25AnsRows = [...genRows.A0_bm25.familiar, ...genRows.A0_bm25.unfamiliar];
  const qById = new Map(questions.map((q) => [q.id, q]));
  const docLayoutMap = new Map(BENCHMARK_DOCS.map((d) => [d.id, d.layout]));

  const sliceStats = (pred: (r: RetrievalScoreRow) => boolean) => ({
    E_full_retrieval: aggregateRetrievalRows(fullAnsRows.filter(pred)),
    A0_bm25: aggregateRetrievalRows(bm25AnsRows.filter(pred)),
  });

  const structureFidelity = {
    tableExtractionAudit,
    retrievalByStructureType: {
      oneColScientificPapers: sliceStats((r) =>
        ["vaswani_transformer", "hu_lora", "lewis_rag"].includes(r.docId)
      ),
      twoColScientificPapers: sliceStats((r) => docLayoutMap.get(r.docId) === "two_column"),
      tableQueries: sliceStats((r) => r.category === "table_data"),
      equationQueries: sliceStats((r) => r.category === "equation_formula"),
      figureCaptionQueries: sliceStats((r) => r.category === "figure_caption"),
      vietnameseQueries: sliceStats(
        (r) => r.category === "vietnamese_native" || r.category === "cross_lingual_en_vi"
      ),
      englishProseQueries: sliceStats(
        (r) =>
          qById.get(r.questionId)?.language === "en" &&
          !["table_data", "equation_formula", "figure_caption"].includes(r.category)
      ),
    },
  };

  // =========================================================================
  // ADDENDUM STUDY 5: QUERY PLANNER / ADAPTIVE ESCALATION
  // =========================================================================
  // Evaluate a simple deterministic confidence-gated escalation router:
  // Stage 1: Always run A1_lexical_prod (zero-ML, ~1-4ms).
  // Escalate to Stage 2 (E_full_retrieval with Potion+MaxSim) ONLY if:
  //   - A1 returned 0 hits, OR
  //   - top score < scoreThreshold, OR
  //   - top-1 vs top-2 score margin < marginThreshold, OR
  //   - query looks conceptual/paraphrase (long question >= 7 words with question stem)
  // Flag Stage 3 (Generative SmolLM2 needed) ONLY if Micro-Brain abstains on an answerable/ambiguous query.
  const thresholds = [
    { name: "conservative_high_escalate", scoreMin: 35, marginMin: 0.25 },
    { name: "balanced_adaptive", scoreMin: 22, marginMin: 0.15 },
    { name: "frugal_low_escalate", scoreMin: 12, marginMin: 0.08 },
  ];

  const adaptiveResults = [];
  const ansQuestions = questions.filter((q) => q.answerable);

  // Pre-collect per-question A1 and E results + timings for exact apples-to-apples routing comparison
  const a1Cache = new Map<string, { hits: Awaited<ReturnType<typeof runAblationQuery>>; ms: number }>();
  const eCache = new Map<string, { hits: Awaited<ReturnType<typeof runAblationQuery>>; ms: number }>();
  for (const q of ansQuestions) {
    const ctx = contexts.get(q.docId)!;
    const tA0 = performance.now();
    const a1Hits = await runAblationQuery("A1_lexical_prod", q.query, ctx, 10);
    a1Cache.set(q.id, { hits: a1Hits, ms: performance.now() - tA0 });

    const tE0 = performance.now();
    const eHits = await runAblationQuery("E_full_retrieval", q.query, ctx, 10);
    eCache.set(q.id, { hits: eHits, ms: performance.now() - tE0 });
  }

  for (const policy of thresholds) {
    const rows: RetrievalScoreRow[] = [];
    const latencies: number[] = [];
    let escalatedCount = 0;

    for (const q of ansQuestions) {
      const a1 = a1Cache.get(q.id)!;
      const top1 = a1.hits[0]?.score ?? 0;
      const top2 = a1.hits[1]?.score ?? 0;
      const margin = top1 > 0 ? (top1 - top2) / top1 : 0;
      const wordCount = q.query.trim().split(/\s+/).length;
      const isConceptualLong = wordCount >= 7 && /^(how|why|what|which|does|can|compare)\b/i.test(q.query.trim());

      const shouldEscalate =
        a1.hits.length === 0 ||
        top1 < policy.scoreMin ||
        margin < policy.marginMin ||
        isConceptualLong;

      let chosenHits = a1.hits;
      let totalMs = a1.ms;
      if (shouldEscalate) {
        escalatedCount++;
        const e = eCache.get(q.id)!;
        chosenHits = e.hits;
        totalMs = a1.ms + e.ms;
      }

      latencies.push(totalMs);
      rows.push(
        scoreRetrievalRow(
          q,
          chosenHits.map((h) => h.page),
          chosenHits.map((h) => h.score),
          chosenHits.map((h) => h.highlight),
          pageTextMaps.get(q.docId)!,
          totalMs
        )
      );
    }

    const agg = aggregateRetrievalRows(rows);
    adaptiveResults.push({
      policy: policy.name,
      scoreMin: policy.scoreMin,
      marginMin: policy.marginMin,
      escalationRate: +(escalatedCount / ansQuestions.length).toFixed(4),
      escalatedCount,
      totalQueries: ansQuestions.length,
      recallAt1: +agg.recallAt1.toFixed(4),
      recallAt5: +agg.recallAt5.toFixed(4),
      mrr: +agg.mrr.toFixed(4),
      ndcgAt5: +agg.ndcgAt5.toFixed(4),
      latencyMs: summarizeLatencies(latencies),
    });
  }

  // Always-on references for direct comparison
  const alwaysA1Rows = ansQuestions.map((q) => {
    const a1 = a1Cache.get(q.id)!;
    return scoreRetrievalRow(q, a1.hits.map((h) => h.page), a1.hits.map((h) => h.score), a1.hits.map((h) => h.highlight), pageTextMaps.get(q.docId)!, a1.ms);
  });
  const alwaysERows = ansQuestions.map((q) => {
    const e = eCache.get(q.id)!;
    return scoreRetrievalRow(q, e.hits.map((h) => h.page), e.hits.map((h) => h.score), e.hits.map((h) => h.highlight), pageTextMaps.get(q.docId)!, e.ms);
  });

  for (const ctx of contexts.values()) ctx.client.dispose();

  const report = {
    environment: env,
    study1_evidenceSufficiency: {
      summary: evidenceSufficiency,
      unanswerableTrapBreakdown: trapBreakdown,
      errorSampleCount: sufficiencyErrors.length,
      errors: sufficiencyErrors,
    },
    study2_confidenceCalibration: {
      microBrainAnswerCalibration: microBrainCalibration,
      retrievalTop1Calibration: retrievalCalibration,
    },
    study3_heuristicGeneralization: heuristicGeneralization,
    study4_documentStructureFidelity: structureFidelity,
    study5_adaptiveEscalation: {
      alwaysLexicalA1: {
        escalationRate: 0,
        ...aggregateRetrievalRows(alwaysA1Rows),
        latencyMs: summarizeLatencies(alwaysA1Rows.map((r) => r.latencyMs)),
      },
      alwaysFullHybridE: {
        escalationRate: 1,
        ...aggregateRetrievalRows(alwaysERows),
        latencyMs: summarizeLatencies(alwaysERows.map((r) => r.latencyMs)),
      },
      adaptivePolicies: adaptiveResults,
    },
  };

  const outPath = path.join(RESULTS_DIR, "addendum-summary.json");
  writeFileSync(outPath, JSON.stringify(report, null, 2), "utf8");

  console.log("\n=== ADDENDUM STUDIES SUMMARY ===");
  console.log("1. Evidence Sufficiency:", JSON.stringify(evidenceSufficiency, null, 2));
  console.log("   Trap Breakdown:", JSON.stringify(trapBreakdown));
  console.log("2. Calibration (Micro-Brain): Brier=", microBrainCalibration.brierScore, "ECE=", microBrainCalibration.ece);
  console.log("   Calibration (Retrieval Top-1): Brier=", retrievalCalibration.brierScore, "ECE=", retrievalCalibration.ece);
  console.log("3. Heuristic Generalization (MRR):");
  for (const cfg of genConfigs) {
    const g = heuristicGeneralization.byConfig[cfg];
    console.log(
      `   ${cfg.padEnd(20)} familiar=${g.familiar.mrr.toFixed(3)} (R@5=${g.familiar.recallAt5.toFixed(3)}) | unfamiliar=${g.unfamiliar.mrr.toFixed(3)} (R@5=${g.unfamiliar.recallAt5.toFixed(3)})`
    );
  }
  console.log("5. Adaptive Escalation:");
  for (const p of adaptiveResults) {
    console.log(
      `   ${p.policy.padEnd(28)} escalate=${(p.escalationRate * 100).toFixed(1)}% MRR=${p.mrr.toFixed(3)} R@5=${p.recallAt5.toFixed(3)} medMs=${p.latencyMs.medianMs}`
    );
  }
  console.log(`\nSaved: ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
