import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import {
  BENCHMARK_DOCS,
  collectEnvironmentRecord,
  QUESTIONS_PATH,
  RESULTS_DIR,
} from "../config/benchmark.config";
import {
  ABLATION_CONFIGS,
  RETRIEVAL_TOP_K,
  type AblationConfigId,
} from "../config/retrieval.config";
import { loadAllBenchmarkDocuments } from "../adapters/document.adapter";
import { loadLocalPotionModel } from "../adapters/semantic.adapter";
import {
  createBenchmarkDocContext,
  runAblationQuery,
  type BenchmarkDocContext,
} from "../adapters/hybrid.adapter";
import {
  scoreRetrievalRow,
  type BenchmarkQuestion,
  type RetrievalScoreRow,
} from "../metrics/retrieval";
import {
  bootstrapMeanCi,
  computeMacroMicroSummary,
  pairedSignificanceTest,
  type PairedComparisonResult,
} from "../analysis/significance";
import { classifyRetrievalFailures } from "../analysis/error-analysis";

export async function runFullAblation(options: { quick?: boolean } = {}) {
  mkdirSync(RESULTS_DIR, { recursive: true });
  const env = collectEnvironmentRecord();
  const potion = loadLocalPotionModel();
  const docs = await loadAllBenchmarkDocuments();

  const allQuestions: BenchmarkQuestion[] = readFileSync(QUESTIONS_PATH, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  const questions = options.quick ? allQuestions.slice(0, 36) : allQuestions;

  // Prepare per-document contexts once (isolated per doc)
  const contexts = new Map<string, BenchmarkDocContext>();
  const pageTextMaps = new Map<string, Map<number, string>>();
  const docDocIds = Array.from(new Set(questions.map((q) => q.docId)));
  for (const docId of docDocIds) {
    const d = docs.get(docId)!;
    contexts.set(docId, await createBenchmarkDocContext(d, potion.model));
    const tMap = new Map<number, string>();
    for (const p of d.pages) tMap.set(p.page, p.text);
    pageTextMaps.set(docId, tMap);
  }

  const rowsByConfig = new Map<AblationConfigId, RetrievalScoreRow[]>();
  const perQuestionLines: string[] = [];

  for (const cfg of ABLATION_CONFIGS) {
    const rows: RetrievalScoreRow[] = [];
    for (const q of questions) {
      const ctx = contexts.get(q.docId)!;
      const t0 = performance.now();
      const hits = await runAblationQuery(cfg.id, q.query, ctx, RETRIEVAL_TOP_K);
      const elapsedMs = performance.now() - t0;

      const row = scoreRetrievalRow(
        q,
        hits.map((h) => h.page),
        hits.map((h) => +h.score.toFixed(4)),
        hits.map((h) => h.highlight),
        pageTextMaps.get(q.docId)!,
        +elapsedMs.toFixed(3)
      );
      rows.push(row);
      perQuestionLines.push(JSON.stringify({ config: cfg.id, ...row }));
    }
    rowsByConfig.set(cfg.id, rows);
  }

  // Aggregate metrics + bootstrap 95% CIs
  const configSummaries: Record<string, unknown> = {};
  for (const cfg of ABLATION_CONFIGS) {
    const rows = rowsByConfig.get(cfg.id)!;
    const ans = rows.filter((r) => r.answerable);
    const agg = computeMacroMicroSummary(rows);
    const mrrCi = bootstrapMeanCi(ans.map((r) => r.mrr));
    const r5Ci = bootstrapMeanCi(ans.map((r) => r.recallAt5));
    const ndcg5Ci = bootstrapMeanCi(ans.map((r) => r.ndcgAt5));
    configSummaries[cfg.id] = {
      spec: cfg,
      ...agg,
      confidenceIntervals95: {
        mrr: mrrCi,
        recallAt5: r5Ci,
        ndcgAt5: ndcg5Ci,
      },
    };
  }

  // Key paired significance comparisons
  const pairs: Array<[AblationConfigId, AblationConfigId]> = [
    ["A0_bm25", "A1_lexical_prod"],
    ["A0_bm25", "B_semantic_potion"],
    ["A0_bm25", "E_full_retrieval"],
    ["A1_lexical_nostruct", "A1_lexical_prod"],
    ["A1_lexical_prod", "E_full_retrieval"],
    ["B_semantic_potion", "B2_semantic_maxsim"],
    ["C_hybrid_nostruct", "D_hybrid_struct"],
    ["C_hybrid_nostruct", "E_full_retrieval"],
    ["D_hybrid_struct", "E_full_retrieval"],
  ];

  const significanceTests: PairedComparisonResult[] = [];
  for (const [baseId, candId] of pairs) {
    const baseAns = rowsByConfig.get(baseId)!.filter((r) => r.answerable);
    const candAns = rowsByConfig.get(candId)!.filter((r) => r.answerable);
    for (const metric of ["mrr", "recallAt5", "ndcgAt5"] as const) {
      significanceTests.push(
        pairedSignificanceTest(
          metric,
          baseId,
          candId,
          baseAns.map((r) => r[metric]),
          candAns.map((r) => r[metric])
        )
      );
    }
  }

  // Automated failure classification on E_full_retrieval
  const errorAnalysis = classifyRetrievalFailures({
    questions,
    fullRows: rowsByConfig.get("E_full_retrieval")!,
    bm25Rows: rowsByConfig.get("A0_bm25")!,
    semanticRows: rowsByConfig.get("B_semantic_potion")!,
    docs,
  });

  // Dispose TinyLmClient instances cleanly
  for (const ctx of contexts.values()) ctx.client.dispose();

  const summary = {
    environment: env,
    dataset: {
      totalQuestions: questions.length,
      answerableQuestions: questions.filter((q) => q.answerable).length,
      unanswerableQuestions: questions.filter((q) => !q.answerable).length,
      documents: docDocIds.length,
      totalPages: docDocIds.reduce((s, id) => s + docs.get(id)!.pageCount, 0),
      docCatalog: BENCHMARK_DOCS.filter((d) => docDocIds.includes(d.id)).map((d) => ({
        id: d.id,
        domain: d.domain,
        layout: d.layout,
        language: d.language,
        structureFamiliarity: d.structureFamiliarity,
        pages: docs.get(d.id)!.pageCount,
      })),
    },
    configs: configSummaries,
    significanceTests,
    errorAnalysis: {
      totalFlaggedFailures: errorAnalysis.failures.length,
      countsByMode: errorAnalysis.countsByMode,
      failures: errorAnalysis.failures,
    },
  };

  const outJson = path.join(RESULTS_DIR, options.quick ? "ablation-quick.json" : "ablation-summary.json");
  const outJsonl = path.join(RESULTS_DIR, options.quick ? "ablation-quick.jsonl" : "ablation-per-question.jsonl");
  writeFileSync(outJson, JSON.stringify(summary, null, 2), "utf8");
  writeFileSync(outJsonl, perQuestionLines.join("\n") + "\n", "utf8");

  // Concise console summary table
  console.log("\n=== RETRIEVAL ABLATION SUMMARY (MICRO / MACRO MRR & RECALL@5) ===");
  console.log(
    "Config".padEnd(22) +
      "R@1".padStart(7) +
      "R@3".padStart(7) +
      "R@5".padStart(7) +
      "R@10".padStart(7) +
      "MRR".padStart(8) +
      "MacroMRR".padStart(10) +
      "nDCG@5".padStart(8) +
      "PassR@5".padStart(9) +
      "MedMs".padStart(8)
  );
  for (const cfg of ABLATION_CONFIGS) {
    const s = configSummaries[cfg.id] as {
      micro: {
        recallAt1: number;
        recallAt3: number;
        recallAt5: number;
        recallAt10: number;
        mrr: number;
        ndcgAt5: number;
        passageRecallAt5: number;
        medianLatencyMs: number;
      };
      macroAcrossDocs: { mrr: number };
    };
    console.log(
      cfg.id.padEnd(22) +
        s.micro.recallAt1.toFixed(3).padStart(7) +
        s.micro.recallAt3.toFixed(3).padStart(7) +
        s.micro.recallAt5.toFixed(3).padStart(7) +
        s.micro.recallAt10.toFixed(3).padStart(7) +
        s.micro.mrr.toFixed(3).padStart(8) +
        s.macroAcrossDocs.mrr.toFixed(3).padStart(10) +
        s.micro.ndcgAt5.toFixed(3).padStart(8) +
        s.micro.passageRecallAt5.toFixed(3).padStart(9) +
        s.micro.medianLatencyMs.toFixed(2).padStart(8)
    );
  }
  console.log(`\nSaved: ${outJson}`);
  return summary;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const quick = process.argv.includes("--quick");
  runFullAblation({ quick }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
