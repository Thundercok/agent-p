import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { fetchSearchModel } from "../src/lib/tinyLmClient";
import { embedStatic } from "../src/lib/staticEmbedder";

const dir = path.resolve(import.meta.dirname, "../public/models/potion-base-2M");
const bin = fs.readFileSync(path.join(dir, "model.bin"));
const vocab = fs.readFileSync(path.join(dir, "vocab.txt"), "utf8");

test("the search model loads when the host serves model.bin compressed (Content-Length is the compressed size)", async (t) => {
  const real = globalThis.fetch;
  t.after(() => (globalThis.fetch = real));
  const gz = gzipSync(bin);
  globalThis.fetch = (async (url: string) =>
    url.endsWith("model.bin")
      ? new Response(new Blob([bin]).stream(), { headers: { "content-length": String(gz.length), "content-encoding": "gzip" } })
      : new Response(vocab)) as typeof fetch;
  const m = await fetchSearchModel(() => {});
  assert.equal(m.vocab.has("attention"), true);
});

test("a vocabulary file with Windows line endings (CRLF) still gives real vectors", async (t) => {
  const real = globalThis.fetch;
  t.after(() => (globalThis.fetch = real));
  globalThis.fetch = (async (url: string) =>
    url.endsWith("model.bin") ? new Response(bin) : new Response(vocab.replace(/\n/g, "\r\n"))) as typeof fetch;
  const m = await fetchSearchModel(() => {});
  assert.equal(m.vocab.has("attention"), true);
  assert.equal(embedStatic(m, "attention is all you need").some((x) => x !== 0), true);
});
