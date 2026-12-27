// AP-17 (audit 2026-12-28): the packed vector index is rebuilt when a middle entry is replaced,
// even when the length and the first and last entries are unchanged.
import { test } from "node:test";
import assert from "node:assert/strict";
import { TinyLmClient } from "../src/lib/tinyLmClient";
import type { PageVectorEntry } from "../src/types";

const dim = 4;
const model = { dim } as never;
const entry = (page: number, fill: number): PageVectorEntry =>
  ({ page, chunkIndex: 0, heading: "", text: `p${page}`, vector: new Int8Array(dim).fill(fill) }) as PageVectorEntry;

type FlatIndex = { data: Int8Array; pages: Int32Array };
const pack = (client: TinyLmClient, vectors: PageVectorEntry[]): FlatIndex =>
  (client as unknown as { getFlatVectorIndex(m: never, v: PageVectorEntry[]): FlatIndex }).getFlatVectorIndex(model, vectors);

test("AP-17: replacing a middle entry rebuilds the packed index; unchanged entries reuse it", () => {
  const client = new TinyLmClient();
  const vectors = [entry(1, 1), entry(2, 2), entry(3, 3)];
  const a = pack(client, vectors);
  assert.equal(pack(client, vectors), a, "same entries: the packed index is reused");
  assert.equal(pack(client, [...vectors]), a, "a copy of the same entries is reused too");

  vectors[1] = entry(2, 9); // re-embedded page 2, same chunk count, same first and last entries
  const b = pack(client, vectors);
  assert.notEqual(b, a, "stale index reused after a middle entry changed");
  assert.deepEqual(Array.from(b.data.subarray(dim, 2 * dim)), [9, 9, 9, 9]);
});
