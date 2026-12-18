export interface SufficiencyEvalItem {
  questionId: string;
  docId: string;
  category: string;
  answerable: boolean;
  abstained: boolean;
  /** True if answerable AND system cited at least one relevant page AND answer contains verified support. */
  answeredCorrectly: boolean;
  /** True if every cited page actually belongs to relevantPages (for answerable queries that did not abstain). */
  citationSupported: boolean;
  /** Continuous [0, 1] confidence score emitted by the system or calibration proxy. */
  confidence: number;
  /** Ground-truth correctness outcome (1 = correct answer or correct abstention, 0 = error). */
  outcomeCorrect: 0 | 1;
}

export interface EvidenceSufficiencySummary {
  totalQuestions: number;
  answerableCount: number;
  unanswerableCount: number;
  correctAnswerRate: number;
  falseAbstentionRate: number;
  correctAbstentionRate: number;
  unsupportedAnswerRate: number;
  citationEntailmentRate: number;
  overallDecisionAccuracy: number;
}

export function computeEvidenceSufficiency(items: SufficiencyEvalItem[]): EvidenceSufficiencySummary {
  const answerable = items.filter((i) => i.answerable);
  const unanswerable = items.filter((i) => !i.answerable);

  const correctAnswers = answerable.filter((i) => !i.abstained && i.answeredCorrectly).length;
  const falseAbstentions = answerable.filter((i) => i.abstained).length;
  const correctAbstentions = unanswerable.filter((i) => i.abstained).length;
  const unsupportedAnswers = unanswerable.filter((i) => !i.abstained).length;

  const nonAbstainedAnswerable = answerable.filter((i) => !i.abstained);
  const entailedCitations = nonAbstainedAnswerable.filter((i) => i.citationSupported).length;
  const overallCorrect = items.filter((i) => i.outcomeCorrect === 1).length;

  return {
    totalQuestions: items.length,
    answerableCount: answerable.length,
    unanswerableCount: unanswerable.length,
    correctAnswerRate: answerable.length > 0 ? correctAnswers / answerable.length : 0,
    falseAbstentionRate: answerable.length > 0 ? falseAbstentions / answerable.length : 0,
    correctAbstentionRate: unanswerable.length > 0 ? correctAbstentions / unanswerable.length : 0,
    unsupportedAnswerRate: unanswerable.length > 0 ? unsupportedAnswers / unanswerable.length : 0,
    citationEntailmentRate:
      nonAbstainedAnswerable.length > 0 ? entailedCitations / nonAbstainedAnswerable.length : 0,
    overallDecisionAccuracy: items.length > 0 ? overallCorrect / items.length : 0,
  };
}

export interface CalibrationBin {
  binIndex: number;
  lower: number;
  upper: number;
  count: number;
  meanConfidence: number;
  empiricalAccuracy: number;
  gap: number;
}

export interface CalibrationSummary {
  samples: number;
  brierScore: number;
  ece: number;
  mce: number;
  meanConfidence: number;
  empiricalAccuracy: number;
  bins: CalibrationBin[];
}

/**
 * Computes Brier Score, Expected Calibration Error (ECE), Maximum Calibration Error (MCE),
 * and equal-width reliability diagram bins over [0, 1].
 */
export function computeCalibrationMetrics(
  pairs: Array<{ confidence: number; correct: 0 | 1 }>,
  numBins = 10
): CalibrationSummary {
  const n = pairs.length;
  if (n === 0) {
    return {
      samples: 0,
      brierScore: 0,
      ece: 0,
      mce: 0,
      meanConfidence: 0,
      empiricalAccuracy: 0,
      bins: [],
    };
  }

  let brierSum = 0;
  let confSum = 0;
  let accSum = 0;
  const buckets: Array<Array<{ confidence: number; correct: 0 | 1 }>> = Array.from(
    { length: numBins },
    () => []
  );

  for (const pair of pairs) {
    const c = Math.max(0, Math.min(1, pair.confidence));
    const y = pair.correct;
    brierSum += (c - y) * (c - y);
    confSum += c;
    accSum += y;
    const idx = Math.min(numBins - 1, Math.floor(c * numBins));
    buckets[idx].push({ confidence: c, correct: y });
  }

  let ece = 0;
  let mce = 0;
  const bins: CalibrationBin[] = [];
  for (let b = 0; b < numBins; b++) {
    const items = buckets[b];
    const lower = b / numBins;
    const upper = (b + 1) / numBins;
    if (items.length === 0) {
      bins.push({
        binIndex: b,
        lower,
        upper,
        count: 0,
        meanConfidence: 0,
        empiricalAccuracy: 0,
        gap: 0,
      });
      continue;
    }
    const meanConf = items.reduce((s, x) => s + x.confidence, 0) / items.length;
    const empAcc = items.reduce((s, x) => s + x.correct, 0) / items.length;
    const gap = Math.abs(empAcc - meanConf);
    ece += (items.length / n) * gap;
    if (gap > mce) mce = gap;
    bins.push({
      binIndex: b,
      lower: +lower.toFixed(2),
      upper: +upper.toFixed(2),
      count: items.length,
      meanConfidence: +meanConf.toFixed(4),
      empiricalAccuracy: +empAcc.toFixed(4),
      gap: +gap.toFixed(4),
    });
  }

  return {
    samples: n,
    brierScore: +(brierSum / n).toFixed(4),
    ece: +ece.toFixed(4),
    mce: +mce.toFixed(4),
    meanConfidence: +(confSum / n).toFixed(4),
    empiricalAccuracy: +(accSum / n).toFixed(4),
    bins,
  };
}
