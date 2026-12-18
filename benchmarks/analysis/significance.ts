import { BENCHMARK_SEED } from "../config/benchmark.config";
import { BOOTSTRAP_RESAMPLES } from "../config/retrieval.config";
import {
  aggregateRetrievalRows,
  type AggregateRetrievalMetrics,
  type RetrievalScoreRow,
} from "../metrics/retrieval";

/** Deterministic PRNG (Mulberry32) so bootstrap CIs and permutation tests are 100% reproducible. */
export function createSeededRng(seed = BENCHMARK_SEED): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface BootstrapConfidenceInterval {
  mean: number;
  ciLow: number;
  ciHigh: number;
  n: number;
}

export function bootstrapMeanCi(
  values: number[],
  resamples = BOOTSTRAP_RESAMPLES,
  seed = BENCHMARK_SEED
): BootstrapConfidenceInterval {
  const n = values.length;
  if (n === 0) return { mean: 0, ciLow: 0, ciHigh: 0, n: 0 };
  const mean = values.reduce((s, v) => s + v, 0) / n;
  const rng = createSeededRng(seed);
  const means: number[] = new Array(resamples);

  for (let r = 0; r < resamples; r++) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += values[Math.floor(rng() * n)];
    }
    means[r] = sum / n;
  }
  means.sort((a, b) => a - b);
  const loIdx = Math.floor(0.025 * resamples);
  const hiIdx = Math.min(resamples - 1, Math.floor(0.975 * resamples));
  return {
    mean: +mean.toFixed(4),
    ciLow: +means[loIdx].toFixed(4),
    ciHigh: +means[hiIdx].toFixed(4),
    n,
  };
}

export interface PairedComparisonResult {
  metric: string;
  baselineName: string;
  candidateName: string;
  n: number;
  baselineMean: number;
  candidateMean: number;
  deltaMean: number;
  deltaCiLow: number;
  deltaCiHigh: number;
  pValueTwoSided: number;
  wins: number;
  losses: number;
  ties: number;
  statisticallySignificant95: boolean;
}

/**
 * Paired two-sided sign-flip permutation test + paired bootstrap 95% CI on per-question deltas.
 */
export function pairedSignificanceTest(
  metric: string,
  baselineName: string,
  candidateName: string,
  baselineValues: number[],
  candidateValues: number[],
  resamples = BOOTSTRAP_RESAMPLES,
  seed = BENCHMARK_SEED
): PairedComparisonResult {
  const n = Math.min(baselineValues.length, candidateValues.length);
  if (n === 0) {
    return {
      metric,
      baselineName,
      candidateName,
      n: 0,
      baselineMean: 0,
      candidateMean: 0,
      deltaMean: 0,
      deltaCiLow: 0,
      deltaCiHigh: 0,
      pValueTwoSided: 1,
      wins: 0,
      losses: 0,
      ties: 0,
      statisticallySignificant95: false,
    };
  }

  const deltas = new Array<number>(n);
  let wins = 0;
  let losses = 0;
  let ties = 0;
  let baseSum = 0;
  let candSum = 0;
  for (let i = 0; i < n; i++) {
    baseSum += baselineValues[i];
    candSum += candidateValues[i];
    const d = candidateValues[i] - baselineValues[i];
    deltas[i] = d;
    if (d > 1e-9) wins++;
    else if (d < -1e-9) losses++;
    else ties++;
  }

  const obsDelta = (candSum - baseSum) / n;
  const deltaCi = bootstrapMeanCi(deltas, resamples, seed);

  const rng = createSeededRng(seed ^ 0x9e3779b9);
  let extremeCount = 0;
  const absObs = Math.abs(obsDelta);
  for (let r = 0; r < resamples; r++) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += rng() < 0.5 ? deltas[i] : -deltas[i];
    }
    if (Math.abs(sum / n) >= absObs - 1e-12) {
      extremeCount++;
    }
  }
  const pValue = (extremeCount + 1) / (resamples + 1);

  return {
    metric,
    baselineName,
    candidateName,
    n,
    baselineMean: +(baseSum / n).toFixed(4),
    candidateMean: +(candSum / n).toFixed(4),
    deltaMean: +obsDelta.toFixed(4),
    deltaCiLow: deltaCi.ciLow,
    deltaCiHigh: deltaCi.ciHigh,
    pValueTwoSided: +pValue.toFixed(4),
    wins,
    losses,
    ties,
    statisticallySignificant95: pValue < 0.05 && (deltaCi.ciLow > 0 || deltaCi.ciHigh < 0),
  };
}

export interface MacroMicroSummary {
  micro: AggregateRetrievalMetrics;
  macroAcrossDocs: {
    docCount: number;
    recallAt1: number;
    recallAt3: number;
    recallAt5: number;
    recallAt10: number;
    mrr: number;
    ndcgAt5: number;
    ndcgAt10: number;
    passageRecallAt5: number;
  };
  byDoc: Record<string, AggregateRetrievalMetrics>;
  byCategory: Record<string, AggregateRetrievalMetrics>;
}

/**
 * Computes BOTH micro-averages (across all answerable questions) and macro-averages
 * (unweighted mean across documents) so no single document dominates aggregate scores.
 */
export function computeMacroMicroSummary(rows: RetrievalScoreRow[]): MacroMicroSummary {
  const micro = aggregateRetrievalRows(rows);
  const byDocRows = new Map<string, RetrievalScoreRow[]>();
  const byCatRows = new Map<string, RetrievalScoreRow[]>();

  for (const r of rows) {
    if (!byDocRows.has(r.docId)) byDocRows.set(r.docId, []);
    byDocRows.get(r.docId)!.push(r);
    if (!byCatRows.has(r.category)) byCatRows.set(r.category, []);
    byCatRows.get(r.category)!.push(r);
  }

  const byDoc: Record<string, AggregateRetrievalMetrics> = {};
  const docAggs: AggregateRetrievalMetrics[] = [];
  for (const [docId, dRows] of byDocRows.entries()) {
    const agg = aggregateRetrievalRows(dRows);
    byDoc[docId] = agg;
    if (agg.count > 0) docAggs.push(agg);
  }

  const byCategory: Record<string, AggregateRetrievalMetrics> = {};
  for (const [cat, cRows] of byCatRows.entries()) {
    byCategory[cat] = aggregateRetrievalRows(cRows);
  }

  const dc = docAggs.length;
  const macroAvg = (fn: (a: AggregateRetrievalMetrics) => number) =>
    dc > 0 ? +(docAggs.reduce((s, a) => s + fn(a), 0) / dc).toFixed(4) : 0;

  return {
    micro,
    macroAcrossDocs: {
      docCount: dc,
      recallAt1: macroAvg((a) => a.recallAt1),
      recallAt3: macroAvg((a) => a.recallAt3),
      recallAt5: macroAvg((a) => a.recallAt5),
      recallAt10: macroAvg((a) => a.recallAt10),
      mrr: macroAvg((a) => a.mrr),
      ndcgAt5: macroAvg((a) => a.ndcgAt5),
      ndcgAt10: macroAvg((a) => a.ndcgAt10),
      passageRecallAt5: macroAvg((a) => a.passageRecallAt5),
    },
    byDoc,
    byCategory,
  };
}
