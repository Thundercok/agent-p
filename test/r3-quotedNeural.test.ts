import { test } from "node:test";
import assert from "node:assert/strict";
import { installAutoWorker } from "./support/autoWorker";
import { filler, page } from "./helpers";
import type { PageVectorEntry } from "../src/types";

test("with the model loaded, a quoted phrase still sends you to a page that contains it", async () => {
  const dims = 8;
  const q = new Float32Array(dims);
  q[0] = 1;
  installAutoWorker((msg) => {
    if (msg.type === "init") return { ok: true };
    if (msg.type === "embedQuery") return { ok: true, vector: q };
    return { ok: true };
  });
  const { TinyLmClient } = await import("../src/lib/tinyLmClient");
  const client = new TinyLmClient();
  await client.init();

  const pages = Array.from({ length: 10 }, (_, i) => page(i + 1, filler(i + 1)));
  pages[1] = page(2, "We apply gradient clipping at norm 1.0 to keep the updates stable during training.");
  pages[4] = page(5, "Exploding updates are tamed by rescaling the norm of every step before it is applied.");
  const vec = (x: number) => {
    const v = new Int8Array(dims);
    v[0] = x;
    v[1] = 127 - x;
    return v;
  };
  const vectors: PageVectorEntry[] = pages.map((p) => ({
    page: p.page,
    chunkIndex: 0,
    heading: "",
    text: p.text,
    vector: p.page === 5 ? vec(127) : p.page === 2 ? vec(10) : vec(40),
  }));

  const res = await client.searchHybrid('"gradient clipping"', pages, [], pages.length, vectors);
  assert.equal(res[0]?.page, 2, JSON.stringify(res.map((r) => [r.page, Math.round(r.score)])));
});
