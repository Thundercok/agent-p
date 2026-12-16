import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  embedStaticWeighted,
  maxSimScore,
  parseStaticModel,
} from "../src/lib/staticEmbedder";
import {
  answerQuestionInstantly,
  cleanMicroLmOutput,
  explainSelectionInstantly,
  packMicroLmContext,
  synthesizePageBrief,
} from "../src/lib/microBrain";
import { buildExtractiveAnswer } from "../src/lib/extractiveAnswer";
import { installAutoWorker } from "./support/autoWorker";
import { page } from "./helpers";

const binBuf = readFileSync(new URL("../public/models/potion-base-2M/model.bin", import.meta.url));
const vocabText = readFileSync(new URL("../public/models/potion-base-2M/vocab.txt", import.meta.url), "utf8");
const realModel = parseStaticModel(
  binBuf.buffer.slice(binBuf.byteOffset, binBuf.byteOffset + binBuf.byteLength),
  vocabText
);

test("embedStaticWeighted and ColBERT-style maxSimScore sharpen multi-concept semantic matching on the 2.2 MB model", () => {
  const cos = (a: Float32Array, b: Float32Array) => a.reduce((s, v, i) => s + v * b[i], 0);
  const q = "how fast is sorting memory usage";
  const good = "Quicksort achieves expected O(n log n) runtime speed with low RAM overhead.";
  const bad = "The medieval treaty established trade routes across the northern river basin.";

  const wq = embedStaticWeighted(realModel, q);
  const wg = embedStaticWeighted(realModel, good);
  const wb = embedStaticWeighted(realModel, bad);
  assert.ok(Math.abs(cos(wq, wq) - 1) < 1e-4, "weighted vector is unit normalized");
  assert.ok(cos(wq, wg) > cos(wq, wb), `weighted cos ${cos(wq, wg)} > ${cos(wq, wb)}`);

  const msGood = maxSimScore(realModel, q, good);
  const msBad = maxSimScore(realModel, q, bad);
  assert.ok(msGood > msBad + 0.1, `MaxSim ${msGood.toFixed(3)} should clearly beat ${msBad.toFixed(3)}`);
});

test("synthesizePageBrief generates instant TextRank takeaways, earlier-page prerequisites, and quiz flashcards with zero model downloads", () => {
  const p1 = page(1, "Introduction to Discrete Mathematics and Information Theory for Computer Science.");
  const p2 = page(
    2,
    "Definition 2.1: Shannon entropy measures the average uncertainty or surprise of a discrete random variable X. Higher entropy means more bits are needed to encode outcomes."
  );
  p2.headings = ["2. Shannon Entropy"];
  const p4 = page(
    4,
    "Theorem 4.1: Every finite irreducible and aperiodic Markov chain converges to a unique stationary distribution. The entropy rate characterizes long-run predictability of the Markov chain over time. For example, a fair coin produces one bit of entropy per toss."
  );
  p4.headings = ["4. Markov Chains"];
  const allPages = [p1, p2, page(3, "Graph coloring bounds."), p4];

  const brief = synthesizePageBrief(p4, allPages, [
    { title: "2. Shannon Entropy", page: 2, level: 0 },
    { title: "4. Markov Chains", page: 4, level: 0 },
  ]);

  assert.ok(brief, "brief should be synthesized");
  assert.equal(brief.kind, "page");
  assert.ok(brief.bullets.length >= 2, "extracts multiple key takeaways");
  assert.ok(
    brief.prerequisites.some((pr) => pr.page === 2 && /entropy/i.test(pr.term)),
    "links 'entropy' back to its formal definition on earlier page 2"
  );
  assert.ok(brief.quizCards.length >= 1, "generates interactive study flashcards");
  assert.ok(
    brief.quizCards.some((c) => /Theorem 4\.1/i.test(c.question)),
    "creates a theorem recall card"
  );
});

test("explainSelectionInstantly and answerQuestionInstantly work immediately with zero 147 MB download", () => {
  const p2 = page(
    2,
    "Definition 2.1: Memoization is defined as storing the results of expensive subproblem calls so repeated inputs return immediately."
  );
  const p5 = page(
    5,
    "Dynamic programming solves overlapping subproblems in polynomial time by using memoization in a lookup table. In other words, each subproblem is computed only once instead of exponentially many times."
  );
  const allPages = [page(1, "Intro"), p2, page(3, "Graphs"), page(4, "Flows"), p5];

  const selBrief = explainSelectionInstantly(
    "using memoization in a lookup table",
    p5,
    allPages,
    []
  );
  assert.ok(selBrief);
  assert.equal(selBrief.kind, "selection");
  assert.ok(
    selBrief.prerequisites.some((pr) => pr.page === 2 && /memoization/i.test(pr.term)),
    "resolves earlier definition of memoization on p. 2"
  );

  const qaBrief = answerQuestionInstantly(
    "how does dynamic programming avoid exponential time?",
    p5,
    allPages,
    []
  );
  assert.ok(qaBrief);
  assert.equal(qaBrief.kind, "followup");
  assert.ok(
    qaBrief.bullets.some((b) => /computed only once|polynomial time/i.test(b.sentence)),
    "answers follow-up question directly from page prose"
  );
});

test("packMicroLmContext strips citation noise and injects earlier-page prerequisite definitions for SmolLM2-135M", () => {
  const p2 = page(2, "Definition 2.1: Backpropagation is defined as reverse-mode automatic differentiation for computing loss gradients.");
  const p6 = page(
    6,
    "Training deep neural networks relies on backpropagation [12, 14, 19] to update weights via gradient descent [3]. Batch normalization stabilizes layer activations."
  );
  const packed = packMicroLmContext(p6, "how does backpropagation update weights", undefined, [p2, p6]);
  assert.ok(!packed.includes("[12, 14, 19]"), "strips noisy inline citations");
  assert.ok(packed.includes("[Earlier p.2]:"), "prepends earlier definition hint");
  assert.ok(packed.includes("gradient descent"), "preserves key target sentence");
});

test("cleanMicroLmOutput removes robotic 135M preambles, deduplicates loops, and scores factual grounding", () => {
  const src = "Photosynthesis converts sunlight into chemical energy stored as glucose inside plant chloroplasts.";
  const raw =
    "Sure! Based on the provided excerpt, photosynthesis converts sunlight into glucose inside chloroplasts. Photosynthesis converts sunlight into glucose inside chloroplasts. It also happens in";
  const { text, groundingScore } = cleanMicroLmOutput(raw, src);
  assert.equal(text, "Photosynthesis converts sunlight into glucose inside chloroplasts.");
  assert.ok(groundingScore >= 0.75, `expected high grounding score, got ${groundingScore}`);
});

test("buildExtractiveAnswer uses optional 2.2 MB semantic scorer to answer zero-lexical-overlap questions", () => {
  const p3 = page(3, "Photosynthesis turns light energy into sugar inside green leaves.");
  const ans = buildExtractiveAnswer(
    "how do plants make food from sunlight",
    [{ page: 3, score: 40, reason: "Photosynthesis", highlight: "Photosynthesis turns light" }],
    [page(1, "Intro"), page(2, "Cells"), p3],
    [],
    (sent) => maxSimScore(realModel, "how do plants make food from sunlight", sent)
  );
  assert.ok(ans, "should produce cited answer even with zero shared content words");
  assert.equal(ans.citations[0]?.page, 3);
});

test("TinyLmClient caches SmolLM2-135M responses so repeat explains return in 0ms without re-invoking the worker", async () => {
  let calls = 0;
  installAutoWorker(() => {
    calls++;
    return { ok: true, text: "Based on the excerpt, entropy measures average surprise." };
  });
  const { TinyLmClient } = await import("../src/lib/tinyLmClient");
  const client = new TinyLmClient();
  const p = page(2, "Shannon entropy measures average surprise of a random variable.");

  const first = await client.streamExplain(p, null, () => undefined);
  assert.equal(calls, 1);
  assert.equal(first, "Entropy measures average surprise.");

  let streamedSecond = "";
  const second = await client.streamExplain(p, null, (t) => {
    streamedSecond = t;
  });
  assert.equal(calls, 1, "second call should hit LRU cache without waking worker");
  assert.equal(second, first);
  assert.equal(streamedSecond, first);
  client.dispose();
});
