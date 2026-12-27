// Regenerates the tables in reports/RETRIEVAL_ABLATION.md from results/ablation-summary.json.
// Each table sits between `<!-- BEGIN GENERATED: name -->` and `<!-- END GENERATED: name -->`.
//   npm run benchmark:report            rewrite the blocks in place
//   npm run benchmark:report -- --check exit 1 if the report does not match the results
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { BENCHMARK_DIR, RESULTS_DIR } from "../config/benchmark.config";

export const REPORT_PATH = path.join(BENCHMARK_DIR, "reports/RETRIEVAL_ABLATION.md");
export const SUMMARY_PATH = path.join(RESULTS_DIR, "ablation-summary.json");

interface Metrics {
  count?: number;
  recallAt1: number;
  recallAt3: number;
  recallAt5: number;
  recallAt10: number;
  precisionAt1: number;
  mrr: number;
  ndcgAt5: number;
  passageRecallAt5: number;
  medianLatencyMs: number;
}

interface SigTest {
  metric: string;
  baselineName: string;
  candidateName: string;
  n: number;
  deltaMean: number;
  deltaCiLow: number;
  deltaCiHigh: number;
  pValueTwoSided: number;
  wins: number;
  losses: number;
  ties: number;
  statisticallySignificant95: boolean;
}

export interface AblationSummary {
  environment: { timestampIso: string; gitCommit: string; sourceTreeSha256: string; nodeVersion: string; seed: number };
  dataset: {
    totalQuestions: number;
    answerableQuestions: number;
    documents: number;
    totalPages: number;
    docCatalog: { id: string; pages: number; language: string; layout: string }[];
  };
  configs: Record<
    string,
    {
      micro: Metrics;
      macroAcrossDocs: { mrr: number };
      byDoc: Record<string, Metrics>;
      byCategory: Record<string, Metrics>;
      confidenceIntervals95: { mrr: { ciLow: number; ciHigh: number } };
    }
  >;
  significanceTests: SigTest[];
}

const LABELS: Record<string, string> = {
  A0_bm25: "Pure Okapi BM25",
  A1_lexical_nostruct: "Prod lex, no struct/PRF",
  A1_lexical_prod: "Full prod zero-ML",
  B_semantic_potion: "Potion bi-encoder only",
  B2_semantic_maxsim: "Potion + MaxSim only",
  C_hybrid_nostruct: "Hybrid, no struct",
  D_hybrid_struct: "Hybrid + struct, bare vecs",
  E_full_retrieval: "Full prod `searchHybrid`",
};

const SHORT: Record<string, string> = {
  A0_bm25: "A0",
  A1_lexical_nostruct: "A1_ns",
  A1_lexical_prod: "A1_prod",
  B_semantic_potion: "B",
  B2_semantic_maxsim: "B2",
  C_hybrid_nostruct: "C",
  D_hybrid_struct: "D",
  E_full_retrieval: "E",
};

const f3 = (x: number) => x.toFixed(3);
const f4s = (x: number) => (x >= 0 ? "+" : "") + x.toFixed(4);

function sig(s: AblationSummary, base: string, cand: string, metric = "mrr"): SigTest {
  const t = s.significanceTests.find(
    (x) => x.metric === metric && x.baselineName === base && x.candidateName === cand
  );
  if (!t) throw new Error(`no ${metric} significance test ${base} -> ${cand}`);
  return t;
}

function sigWords(t: SigTest): string {
  return `ΔMRR \`${f4s(t.deltaMean)}\`, 95% CI \`[${f4s(t.deltaCiLow)}, ${f4s(t.deltaCiHigh)}]\`, p \`${t.pValueTwoSided.toFixed(4)}\`, ` +
    `\`${t.wins} / ${t.losses} / ${t.ties}\` W/L/T, ${t.statisticallySignificant95 ? "significant" : "not significant"} at 95%`;
}

function mrrTable(
  s: AblationSummary,
  firstHeader: string,
  pick: (cfg: string) => Record<string, Metrics>,
  rowLabel: (key: string) => string
): string {
  const ids = Object.keys(s.configs);
  // Trap categories (unanswerable, false premise, …) have no answerable questions to score.
  const keys = Object.keys(pick(ids[0])).filter((k) => (pick(ids[0])[k].count ?? 1) > 0);
  const out = [
    `| ${firstHeader} | n | ${ids.map((id) => `\`${SHORT[id] ?? id}\``).join(" | ")} | Best |`,
    `|---|---:|${ids.map(() => "---:").join("|")}|---|`,
  ];
  for (const key of keys) {
    const vals = ids.map((id) => f3(pick(id)[key].mrr));
    const best = vals.reduce((m, v) => (v > m ? v : m), vals[0]);
    const winners = ids.filter((_, i) => vals[i] === best).map((id) => `\`${SHORT[id] ?? id}\``);
    const cells = vals.map((v) => (v === best ? `**${v}**` : v));
    out.push(`| ${rowLabel(key)} | ${pick(ids[0])[key].count ?? ""} | ${cells.join(" | ")} | ${winners.join(" / ")} |`);
  }
  return out.join("\n");
}

export function renderReportBlocks(s: AblationSummary): Record<string, string> {
  const env = s.environment;
  const blocks: Record<string, string> = {};

  blocks.provenance =
    `*Run: commit \`${env.gitCommit}\`, source tree (\`src/lib\` + \`src/workers\`) \`${env.sourceTreeSha256}\`, ` +
    `Node \`${env.nodeVersion}\`, seed \`${env.seed}\`, ${env.timestampIso}. ` +
    `${s.dataset.answerableQuestions} answerable of ${s.dataset.totalQuestions} questions, ` +
    `${s.dataset.documents} documents, ${s.dataset.totalPages} pages.*`;

  const rows = [
    "| Config | R@1 | R@3 | R@5 | R@10 | P@1 | **Micro MRR [95% CI]** | **Macro MRR** | nDCG@5 | Pass R@5 | Med ms |",
    "|---|---:|---:|---:|---:|---:|---|---:|---:|---:|---:|",
  ];
  for (const [id, c] of Object.entries(s.configs)) {
    const m = c.micro;
    const ci = c.confidenceIntervals95.mrr;
    rows.push(
      `| \`${id}\` (${LABELS[id] ?? id}) | ${f3(m.recallAt1)} | ${f3(m.recallAt3)} | ${f3(m.recallAt5)} | ${f3(m.recallAt10)} | ` +
        `${f3(m.precisionAt1)} | ${f3(m.mrr)} \`[${f3(ci.ciLow)}, ${f3(ci.ciHigh)}]\` | ${f3(c.macroAcrossDocs.mrr)} | ` +
        `${f3(m.ndcgAt5)} | ${f3(m.passageRecallAt5)} | ${m.medianLatencyMs.toFixed(2)} |`
    );
  }
  blocks["ablation-table"] = rows.join("\n");

  const sigRows = [
    "| Comparison | Metric | Δ Mean | 95% Bootstrap CI | p-value | W / L / T | Significant (95%)? |",
    "|---|---|---:|---|---:|---:|:---:|",
  ];
  for (const t of s.significanceTests) {
    if (t.metric !== "mrr") continue;
    sigRows.push(
      `| \`${t.baselineName}\` → \`${t.candidateName}\` | MRR | \`${f4s(t.deltaMean)}\` | ` +
        `\`[${f4s(t.deltaCiLow)}, ${f4s(t.deltaCiHigh)}]\` | \`${t.pValueTwoSided.toFixed(4)}\` | ` +
        `\`${t.wins} / ${t.losses} / ${t.ties}\` | ${t.statisticallySignificant95 ? "**Yes**" : "No"} |`
    );
  }
  blocks["significance-mrr"] = sigRows.join("\n");

  const C = s.configs;
  const cat = (id: string, k: string) => f3(C[id].byCategory[k].mrr);
  const catLine = (k: string) =>
    `\`${k}\` B2 \`${cat("B2_semantic_maxsim", k)}\` / A0 \`${cat("A0_bm25", k)}\` / E \`${cat("E_full_retrieval", k)}\``;
  blocks["finding-semantic"] =
    `1. **MaxSim reranking on the 2.23 MB static model**: the plain bi-encoder \`B_semantic_potion\` scores ` +
    `\`${f3(C.B_semantic_potion.micro.mrr)}\` MRR against BM25's \`${f3(C.A0_bm25.micro.mrr)}\` ` +
    `(${sigWords(sig(s, "A0_bm25", "B_semantic_potion"))}). Reranking the same model's candidates with ` +
    `\`scorePreparedMaxSim\` (\`B2_semantic_maxsim\`) reaches \`${f3(C.B2_semantic_maxsim.micro.mrr)}\` ` +
    `(${sigWords(sig(s, "B_semantic_potion", "B2_semantic_maxsim"))}). MRR by category: ` +
    `${catLine("vague_conversational")}; ${catLine("equation_formula")}; ${catLine("paraphrase_conceptual")}.`;

  const r5 = sig(s, "A1_lexical_prod", "E_full_retrieval", "recallAt5");
  blocks["finding-hybrid"] =
    `2. **Production \`TinyLmClient.searchHybrid()\` (\`E\`) vs \`locatePagesLocally()\` (\`A1_lexical_prod\`)**: ` +
    `MRR \`${f3(C.A1_lexical_prod.micro.mrr)} → ${f3(C.E_full_retrieval.micro.mrr)}\` ` +
    `(${sigWords(sig(s, "A1_lexical_prod", "E_full_retrieval"))}); R@5 Δ \`${f4s(r5.deltaMean)}\`, p \`${r5.pValueTwoSided.toFixed(4)}\`.`;

  const ns = C.A1_lexical_nostruct;
  const prod = C.A1_lexical_prod;
  const docDeltas = Object.keys(prod.byDoc)
    .map((d) => ({ d, a: ns.byDoc[d].mrr, b: prod.byDoc[d].mrr }))
    .sort((x, y) => Math.abs(y.b - y.a) - Math.abs(x.b - x.a) || x.d.localeCompare(y.d))
    .slice(0, 2)
    .map((x) => `\`${x.d}\` \`${f3(x.a)} → ${f3(x.b)}\``);
  blocks["finding-structure"] =
    `3. **Structure signals and Pass-2 PRF in \`A1_lexical_prod\` vs \`A1_lexical_nostruct\`**: micro MRR ` +
    `\`${f3(ns.micro.mrr)} → ${f3(prod.micro.mrr)}\`, R@1 \`${f3(ns.micro.recallAt1)} → ${f3(prod.micro.recallAt1)}\`, ` +
    `R@5 \`${f3(ns.micro.recallAt5)} → ${f3(prod.micro.recallAt5)}\` ` +
    `(${sigWords(sig(s, "A1_lexical_nostruct", "A1_lexical_prod"))}). Largest per-document MRR changes: ${docDeltas.join(", ")}.`;

  blocks["by-category"] = mrrTable(s, "Category", (id) => C[id].byCategory, (k) => `\`${k}\``);
  const pages = new Map(s.dataset.docCatalog.map((d) => [d.id, d] as const));
  blocks["by-document"] = mrrTable(s, "Document", (id) => C[id].byDoc, (k) => {
    const d = pages.get(k);
    return d ? `\`${k}\` (${d.pages}p, ${d.language}${d.layout === "two_column" ? ", 2-col" : ""})` : `\`${k}\``;
  });
  return blocks;
}

const BLOCK_RE = /<!-- BEGIN GENERATED: ([a-z0-9-]+) -->\n[\s\S]*?\n<!-- END GENERATED: \1 -->/g;

/** Replaces every generated block in `markdown`; throws if a block is unknown or a rendered block has no slot. */
export function applyGeneratedBlocks(markdown: string, blocks: Record<string, string>): string {
  const seen = new Set<string>();
  const out = markdown.replace(BLOCK_RE, (_m, name: string) => {
    if (!(name in blocks)) throw new Error(`report has an unknown generated block: ${name}`);
    seen.add(name);
    return `<!-- BEGIN GENERATED: ${name} -->\n${blocks[name]}\n<!-- END GENERATED: ${name} -->`;
  });
  const missing = Object.keys(blocks).filter((n) => !seen.has(n));
  if (missing.length) throw new Error(`report has no slot for generated block(s): ${missing.join(", ")}`);
  return out;
}

function main() {
  const summary = JSON.parse(readFileSync(SUMMARY_PATH, "utf8")) as AblationSummary;
  const report = readFileSync(REPORT_PATH, "utf8");
  const next = applyGeneratedBlocks(report, renderReportBlocks(summary));
  if (process.argv.includes("--check")) {
    if (next !== report) {
      console.error(`${path.relative(process.cwd(), REPORT_PATH)} does not match ${path.relative(process.cwd(), SUMMARY_PATH)}; run npm run benchmark:report`);
      process.exit(1);
    }
    console.log("Report tables match the committed results.");
    return;
  }
  writeFileSync(REPORT_PATH, next, "utf8");
  console.log(`Rewrote generated blocks in ${REPORT_PATH}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
