import test from "node:test";
import assert from "node:assert/strict";
import {
  computeMrr,
  computeNdcgAtK,
  computePrecisionAtK,
  computeRecallAtK,
  percentile,
} from "../benchmarks/metrics/retrieval";
import {
  computeCalibrationMetrics,
  computeEvidenceSufficiency,
} from "../benchmarks/metrics/quality";
import {
  bootstrapMeanCi,
  pairedSignificanceTest,
} from "../benchmarks/analysis/significance";

test("IR metrics compute exact Recall@k, Precision@k, MRR, and nDCG@k", () => {
  const retrieved = [10, 4, 7, 2, 9];
  const relevant = [4, 9];

  assert.equal(computeRecallAtK(retrieved, relevant, 1), 0);
  assert.equal(computeRecallAtK(retrieved, relevant, 3), 0.5);
  assert.equal(computeRecallAtK(retrieved, relevant, 5), 1.0);

  assert.equal(computePrecisionAtK(retrieved, relevant, 1), 0);
  assert.equal(computePrecisionAtK(retrieved, relevant, 2), 0.5);
  assert.equal(computePrecisionAtK(retrieved, relevant, 5), 0.4);

  const mrr = computeMrr(retrieved, relevant);
  assert.equal(mrr.firstRank, 2);
  assert.equal(mrr.mrr, 0.5);

  // Deduplication safeguard if retrieved contains duplicate pages
  assert.equal(computeRecallAtK([4, 4, 4], [4, 9], 3), 0.5);

  // Perfect ranking has nDCG = 1.0
  assert.equal(computeNdcgAtK([4, 9, 1], [4, 9], 5), 1);
  // Inverted graded relevance has nDCG < 1.0
  const ndcgGraded = computeNdcgAtK([9, 4], [4, 9], 5, { 4: 3, 9: 1 });
  assert.ok(ndcgGraded > 0.5 && ndcgGraded < 1.0);
});

test("Evidence Sufficiency and Calibration metrics compute exact rates, Brier, and ECE", () => {
  const suff = computeEvidenceSufficiency([
    {
      questionId: "1",
      docId: "d",
      category: "exact",
      answerable: true,
      abstained: false,
      answeredCorrectly: true,
      citationSupported: true,
      confidence: 0.9,
      outcomeCorrect: 1,
    },
    {
      questionId: "2",
      docId: "d",
      category: "exact",
      answerable: true,
      abstained: true,
      answeredCorrectly: false,
      citationSupported: false,
      confidence: 0.2,
      outcomeCorrect: 0,
    },
    {
      questionId: "3",
      docId: "d",
      category: "unanswerable",
      answerable: false,
      abstained: true,
      answeredCorrectly: false,
      citationSupported: false,
      confidence: 0.1,
      outcomeCorrect: 1,
    },
    {
      questionId: "4",
      docId: "d",
      category: "false_premise",
      answerable: false,
      abstained: false,
      answeredCorrectly: false,
      citationSupported: false,
      confidence: 0.8,
      outcomeCorrect: 0,
    },
  ]);

  assert.equal(suff.correctAnswerRate, 0.5);
  assert.equal(suff.falseAbstentionRate, 0.5);
  assert.equal(suff.correctAbstentionRate, 0.5);
  assert.equal(suff.unsupportedAnswerRate, 0.5);
  assert.equal(suff.citationEntailmentRate, 1.0);

  // Perfect calibration: confidence matches empirical accuracy exactly
  const perfectCal = computeCalibrationMetrics(
    [
      { confidence: 0.0, correct: 0 },
      { confidence: 1.0, correct: 1 },
    ],
    10
  );
  assert.equal(perfectCal.brierScore, 0);
  assert.equal(perfectCal.ece, 0);

  // Completely miscalibrated
  const badCal = computeCalibrationMetrics(
    [
      { confidence: 1.0, correct: 0 },
      { confidence: 0.0, correct: 1 },
    ],
    10
  );
  assert.equal(badCal.brierScore, 1);
  assert.equal(badCal.ece, 1);
});

test("Seeded bootstrap CI and paired permutation significance tests are deterministic", () => {
  const base = [0.2, 0.3, 0.2, 0.4, 0.3, 0.2, 0.5, 0.1, 0.3, 0.2];
  const cand = [0.8, 0.9, 0.7, 0.9, 0.8, 0.7, 1.0, 0.6, 0.8, 0.9];

  const ci1 = bootstrapMeanCi(cand, 500, 42);
  const ci2 = bootstrapMeanCi(cand, 500, 42);
  assert.deepEqual(ci1, ci2);
  assert.ok(ci1.ciLow <= ci1.mean && ci1.mean <= ci1.ciHigh);

  const sig = pairedSignificanceTest("mrr", "base", "cand", base, cand, 1000, 42);
  assert.equal(sig.wins, 10);
  assert.equal(sig.losses, 0);
  assert.equal(sig.statisticallySignificant95, true);
  assert.ok(sig.pValueTwoSided < 0.01);

  assert.equal(percentile([10, 20, 30, 40, 50], 50), 30);
});
