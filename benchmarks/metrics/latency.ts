import { percentile } from "./retrieval";

export interface LatencySummary {
  samples: number;
  minMs: number;
  medianMs: number;
  meanMs: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
}

export function summarizeLatencies(samples: number[]): LatencySummary {
  if (samples.length === 0) {
    return { samples: 0, minMs: 0, medianMs: 0, meanMs: 0, p95Ms: 0, p99Ms: 0, maxMs: 0 };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    samples: sorted.length,
    minMs: +sorted[0].toFixed(3),
    medianMs: +percentile(sorted, 50).toFixed(3),
    meanMs: +(sum / sorted.length).toFixed(3),
    p95Ms: +percentile(sorted, 95).toFixed(3),
    p99Ms: +percentile(sorted, 99).toFixed(3),
    maxMs: +sorted[sorted.length - 1].toFixed(3),
  };
}

export interface ResourceEfficiencyMetrics {
  mrr: number;
  recallAt5: number;
  modelDownloadMB: number;
  peakRamDeltaMB: number;
  medianLatencyMs: number;
  mrrPerModelMB: number | null;
  recallAt5PerMs: number;
}

export function computeResourceEfficiency(params: {
  mrr: number;
  recallAt5: number;
  modelDownloadMB: number;
  peakRamDeltaMB: number;
  medianLatencyMs: number;
}): ResourceEfficiencyMetrics {
  return {
    ...params,
    mrrPerModelMB:
      params.modelDownloadMB > 0
        ? +(params.mrr / params.modelDownloadMB).toFixed(4)
        : null,
    recallAt5PerMs:
      params.medianLatencyMs > 0
        ? +(params.recallAt5 / params.medianLatencyMs).toFixed(4)
        : 0,
  };
}
