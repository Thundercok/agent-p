import type { StaticModel } from "../../src/lib/staticEmbedder";

/**
 * A tiny in-memory search model: each listed word gets its own row, so a word's vector points
 * along one axis. Words not listed fall to [UNK] and are skipped.
 */
export function fakeStaticModel(words: Record<string, number[]>, dim = 8): StaticModel {
  const tokens = ["[PAD]", "[UNK]", ...Object.keys(words)];
  const vocab = new Map(tokens.map((t, i) => [t, i]));
  const scales = new Float32Array(tokens.length).fill(1 / 127);
  const weights = new Int8Array(tokens.length * dim);
  tokens.forEach((t, i) => {
    const row = words[t];
    if (!row) return;
    row.forEach((v, j) => {
      weights[i * dim + j] = Math.round(v * 127);
    });
  });
  return { dim, vocab, scales, weights, unkId: 1 };
}
