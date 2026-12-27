// Audit 2026-12-28: int8 quantisation round-trip, determinism and the "4x smaller int8 cache" claim (AP-05, AP-06).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { embedStatic, parseStaticModel, toInt8 } from "../src/lib/staticEmbedder";
import { buildPageChunks, quantizeUnitVector } from "../src/lib/chunker";

const binBuf = readFileSync(new URL("../public/models/potion-base-2M/model.bin", import.meta.url));
const vocabText = readFileSync(new URL("../public/models/potion-base-2M/vocab.txt", import.meta.url), "utf8");
const load = () =>
  parseStaticModel(binBuf.buffer.slice(binBuf.byteOffset, binBuf.byteOffset + binBuf.byteLength), vocabText);

test("bundled model: 64 dims and 2,227,610 bytes on disk (the '2.23 MB' figure is model.bin + vocab.txt, decimal MB)", () => {
  const model = load();
  assert.equal(model.dim, 64);
  assert.equal(binBuf.byteLength + Buffer.byteLength(vocabText), 2_227_610);
});

test("toInt8 round-trip error is at most half a step (0.5/127) on unit vectors, and clamps out-of-range input", () => {
  let seed = 42;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
  for (let trial = 0; trial < 200; trial++) {
    const v = new Float32Array(64).map(() => rnd());
    const n = Math.hypot(...v);
    for (let i = 0; i < v.length; i++) v[i] /= n;
    const q = toInt8(v);
    for (let i = 0; i < v.length; i++) assert.ok(Math.abs(q[i] / 127 - v[i]) <= 0.5 / 127 + 1e-7);
  }
  assert.deepEqual(Array.from(toInt8(new Float32Array([2, -2, 0]))), [127, -127, 0]);
  // NaN is stored as 0 (Int8Array coercion), not as garbage.
  assert.deepEqual(Array.from(toInt8(new Float32Array([NaN]))), [0]);
});

test("the two int8 quantisers in the code base agree bit for bit (chunker.quantizeUnitVector vs staticEmbedder.toInt8)", () => {
  const model = load();
  for (const s of ["scaled dot-product attention", "Thuật toán sắp xếp nhanh", "注意力机制", "RFC 9110 Range requests"]) {
    const f = embedStatic(model, s);
    assert.deepEqual(Array.from(quantizeUnitVector(f)), Array.from(toInt8(f)));
  }
});

test("the stored int8 scale is fixed 1/127, NOT the per-vector max|v|/127 the portfolio note shows", () => {
  const model = load();
  const f = embedStatic(model, "how does the architecture know the order of words without recurrence");
  const q = toInt8(f);
  const maxAbsQ = Math.max(...Array.from(q, Math.abs));
  // A per-vector symmetric scale would always use the full range (max |q| == 127).
  assert.ok(maxAbsQ < 127, `max |q| = ${maxAbsQ}; a 64-dim unit vector almost never has a component near 1`);
});

test("embedding + quantisation is deterministic across fresh model instances and repeated calls (cache on/off)", () => {
  const texts = ["Positional encoding uses sine and cosine", "Cơ sở dữ liệu quan hệ", "x".repeat(5000)];
  const a = load();
  const b = load();
  for (const t of texts) {
    const qa1 = Array.from(toInt8(embedStatic(a, t)));
    const qa2 = Array.from(toInt8(embedStatic(a, t))); // warm word-piece cache
    const qb = Array.from(toInt8(embedStatic(b, t))); // cold cache
    assert.deepEqual(qa1, qa2);
    assert.deepEqual(qa1, qb);
  }
});

test("ranking with equal scores is stable: equal-score pages keep page order (Array.prototype.sort is stable)", () => {
  const scored = [5, 3, 9, 1, 7].map((page) => ({ page, score: 0.5 }));
  const order1 = [...scored].sort((x, y) => y.score - x.score).map((x) => x.page);
  const order2 = [...scored].sort((x, y) => y.score - x.score).map((x) => x.page);
  assert.deepEqual(order1, [5, 3, 9, 1, 7]);
  assert.deepEqual(order1, order2);
});

test("AP-05 claim check: int8 makes the vector 4x smaller but the cached record only ~1.1x smaller (text dominates)", () => {
  const dir = new URL("../benchmarks/datasets/cache/", import.meta.url);
  let int8 = 0;
  let rest = 0;
  let entries = 0;
  for (const f of readdirSync(dir).sort()) {
    const d = JSON.parse(readFileSync(new URL(f, dir), "utf8"));
    for (const c of buildPageChunks(d.pages, d.outline || [])) {
      entries++;
      int8 += 64;
      // Same per-entry formula as pdfStorage.estimateVectorsByteSize: UTF-16 text + heading + 64 bytes overhead.
      rest += (c.heading?.length ?? 0) * 2 + c.text.length * 2 + 64;
    }
  }
  assert.equal(entries, 2272, "matches memory-summary.json totalChunks");
  const wholeRecordRatio = (int8 * 4 + rest) / (int8 + rest);
  assert.ok(wholeRecordRatio < 1.5, `whole-record saving is ${wholeRecordRatio.toFixed(3)}x, not 4x`);
  assert.ok(int8 / (int8 + rest) < 0.1, "int8 vectors are under 10% of the stored cache record");
});
