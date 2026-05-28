import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { embedStatic, parseStaticModel, tokenizeToIds, toInt8 } from "../src/lib/staticEmbedder";
import {
  EXPLAIN_MODEL_BYTES,
  SEARCH_MODEL_BYTES,
  formatModelSize,
  getModelConsent,
  setModelConsent,
} from "../src/lib/modelConsent";
import { fakeStaticModel } from "./support/fakeStaticModel";
import { filler, page } from "./helpers";
import type { PageVectorEntry } from "../src/types";

const binBuf = readFileSync(new URL("../public/models/potion-base-2M/model.bin", import.meta.url));
const vocabText = readFileSync(new URL("../public/models/potion-base-2M/vocab.txt", import.meta.url), "utf8");
const realModel = parseStaticModel(
  binBuf.buffer.slice(binBuf.byteOffset, binBuf.byteOffset + binBuf.byteLength),
  vocabText
);

test("the bundled search model is the 2.2 MB one the size prompt promises", () => {
  assert.equal(binBuf.byteLength + Buffer.byteLength(vocabText), SEARCH_MODEL_BYTES);
  assert.equal(realModel.dim, 64);
  assert.equal(formatModelSize(SEARCH_MODEL_BYTES), "2.2 MB");
  assert.equal(formatModelSize(EXPLAIN_MODEL_BYTES), "147 MB");
});

test("the search model puts related sentences closer than unrelated ones", () => {
  const cos = (a: Float32Array, b: Float32Array) => a.reduce((s, v, i) => s + v * b[i], 0);
  const q = embedStatic(realModel, "how do plants make food from sunlight");
  const near = embedStatic(realModel, "Photosynthesis turns light energy into sugar in the leaves.");
  const far = embedStatic(realModel, "The treaty ended the war between the two kingdoms in 1648.");
  assert.ok(Math.abs(cos(q, q) - 1) < 1e-4, "vectors are unit length");
  assert.ok(cos(q, near) > cos(q, far), `${cos(q, near)} vs ${cos(q, far)}`);
  // Vietnamese is lower-cased and accent-stripped like the original tokenizer, not dropped.
  assert.ok(tokenizeToIds(realModel, "Định lý Pitago").length > 0);
});

test("opening a PDF and searching by keyword downloads no model and starts no worker", async () => {
  let workers = 0;
  let fetches = 0;
  (globalThis as Record<string, unknown>).Worker = class {
    constructor() {
      workers++;
    }
    addEventListener() {}
    postMessage() {}
    terminate() {}
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    fetches++;
    throw new Error("no network in this test");
  }) as typeof fetch;
  try {
    const { TinyLmClient } = await import("../src/lib/tinyLmClient");
    const client = new TinyLmClient();
    const pages = Array.from({ length: 6 }, (_, i) => page(i + 1, filler(i + 1)));
    pages[3] = page(4, "Mitochondria are the powerhouse of the cell and make ATP.");
    const res = await client.searchHybrid("mitochondria", pages, [], pages.length, []);
    assert.equal(res[0]?.page, 4);
    assert.equal(fetches, 0);
    assert.equal(workers, 0);
    client.dispose();
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("page vectors saved by the old 384-dimension model are rebuilt with the new model", async () => {
  const { TinyLmClient } = await import("../src/lib/tinyLmClient");
  const model = fakeStaticModel({ cell: [1, 0], war: [0, 1] }, 8);
  const client = new TinyLmClient({}, { loadSearchModel: async () => model });
  const pages = [page(1, "A cell has a membrane."), page(2, "The war ended.")];
  const stale: PageVectorEntry[] = pages.map((p) => ({
    page: p.page,
    chunkIndex: 0,
    heading: "",
    text: p.text,
    vector: new Int8Array(384),
  }));
  const fresh = await client.embedDocument(pages, [], stale, () => undefined, new AbortController().signal);
  assert.ok(fresh.length >= 2);
  assert.ok(fresh.every((v) => v.vector.length === 8), "every vector uses the new model's size");
  assert.deepEqual(Array.from(fresh.find((v) => v.page === 1)!.vector.slice(0, 2)), Array.from(toInt8(embedStatic(model, pages[0].text)).slice(0, 2)));
});

test("the AI model is unloaded after it sits unused, to give the memory back", async () => {
  const instances: { terminated: boolean; listeners: Record<string, ((e: unknown) => void)[]> }[] = [];
  (globalThis as Record<string, unknown>).Worker = class {
    terminated = false;
    listeners: Record<string, ((e: unknown) => void)[]> = {};
    constructor() {
      instances.push(this);
    }
    addEventListener(t: string, fn: (e: unknown) => void) {
      (this.listeners[t] ||= []).push(fn);
    }
    postMessage(msg: { id: number }) {
      queueMicrotask(() => this.listeners.message?.forEach((fn) => fn({ data: { id: msg.id, ok: true } })));
    }
    terminate() {
      this.terminated = true;
    }
  };
  const { TinyLmClient } = await import("../src/lib/tinyLmClient");
  let unloaded = 0;
  const client = new TinyLmClient({ onGeneratorUnloaded: () => unloaded++ }, { generatorIdleMs: 30 });
  await client.loadGenerator();
  assert.equal(instances[0].terminated, false);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(instances[0].terminated, true);
  assert.equal(unloaded, 1);
});

test("the download choice is remembered per model and starts unset", () => {
  const store = new Map<string, string>();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  };
  assert.equal(getModelConsent("search", storage), "unset");
  setModelConsent("search", "no", storage);
  setModelConsent("explain", "yes", storage);
  assert.equal(getModelConsent("search", storage), "no");
  assert.equal(getModelConsent("explain", storage), "yes");
});
