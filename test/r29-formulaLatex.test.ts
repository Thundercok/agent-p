import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  FORMULA_FILES,
  FORMULA_INPUT_SIZE,
  FORMULA_MAX_TOKENS,
  decodeFormulaTokens,
  formulaPixelValues,
  formulaTokenTable,
  greedyFormulaTokens,
  resizeBicubic,
} from "../src/lib/formulaOcr";
import { FormulaReader, type FormulaProgress } from "../src/lib/formulaReader";
import { SnipFormulaBar } from "../src/components/SnipFormulaBar";
import { FORMULA_MODEL_BYTES, formatModelSize, getModelConsent, setModelConsent } from "../src/lib/modelConsent";
import { buildBackup, parseBackup } from "../src/lib/backup";
import type { SavedSnip, StoredPdfMeta } from "../src/types";

test("the size shown before the formula model downloads covers every file it fetches", () => {
  const ORT_WASM_BYTES = 26_861_777;
  const files = FORMULA_FILES.encoder.bytes + FORMULA_FILES.decoder.bytes + FORMULA_FILES.tokenizer.bytes;
  assert.equal(FORMULA_MODEL_BYTES, files + ORT_WASM_BYTES);
  assert.equal(formatModelSize(FORMULA_MODEL_BYTES), "145 MB");
});

test("the formula files come from one fixed revision, so an upstream change cannot swap them", () => {
  for (const f of Object.values(FORMULA_FILES)) {
    assert.match(f.url, /^https:\/\/huggingface\.co\/breezedeus\/pix2text-mfr\/resolve\/[0-9a-f]{40}\//);
  }
});

test("agreeing to the formula model does not agree to the other models", () => {
  const store = new Map<string, string>();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  };
  setModelConsent("formula", "yes", storage);
  assert.equal(getModelConsent("formula", storage), "yes");
  assert.equal(getModelConsent("explain", storage), "unset");
});

// Expected values come from Pillow 12.3 Image.resize(..., BICUBIC), which the model was trained with.
const SRC_W = 7;
const SRC_H = 5;
const SRC = Array.from({ length: SRC_W * SRC_H }, (_, i) => {
  const x = i % SRC_W;
  const y = Math.floor(i / SRC_W);
  return (x * 37 + y * 61 + ((x * y) % 5) * 23) % 256;
});
const PILLOW: [number, number, number[]][] = [
  [4, 3, [43, 130, 145, 175, 135, 83, 81, 121, 156, 91, 145, 133]],
  [9, 8, [0, 17, 46, 74, 102, 145, 170, 200, 237, 20, 47, 91, 138, 174, 111, 171, 205, 147, 62, 103, 150, 195, 235, 65, 158, 192, 39, 98, 176, 153, 65, 60, 63, 87, 103, 99, 140, 166, 100, 4, 17, 84, 66, 85, 174, 186, 84, 15, 38, 124, 122, 104, 143, 225, 230, 122, 68, 99, 146, 147, 151, 141, 117, 254, 162, 121, 141, 146, 158, 181, 132, 27]],
  [4, 8, [10, 69, 145, 212, 39, 130, 150, 179, 90, 191, 140, 130, 147, 95, 67, 101, 152, 39, 58, 119, 112, 48, 118, 169, 154, 96, 151, 134, 191, 133, 166, 99]],
];

test("resizing matches Pillow's bicubic when shrinking, growing, and doing one of each", () => {
  for (const [w, h, expected] of PILLOW) {
    const got = resizeBicubic(Float32Array.from(SRC), SRC_W, SRC_H, w, h);
    const worst = Math.max(...expected.map((v, i) => Math.abs(v - got[i])));
    assert.equal(got.length, expected.length);
    assert.ok(worst <= 1, `${w}x${h}: off by ${worst}`);
  }
});

test("a snip becomes three equal grayscale planes scaled to -1..1", () => {
  const n = FORMULA_INPUT_SIZE * FORMULA_INPUT_SIZE;
  const solid = (r: number, g: number, b: number) =>
    formulaPixelValues(Uint8ClampedArray.from([r, g, b, 255, r, g, b, 255]), 2, 1);
  const white = solid(255, 255, 255);
  assert.equal(white.length, 3 * n);
  assert.ok(white.every((v) => v === 1));
  assert.ok(solid(0, 0, 0).every((v) => v === -1));
  const red = solid(255, 0, 0);
  const expected = Math.fround(76 / 127.5 - 1);
  assert.deepEqual([red[0], red[n], red[2 * n]], [expected, expected, expected]);
});

test("token ids turn back into LaTeX text without the special tokens", () => {
  const table = formulaTokenTable({
    model: { vocab: { "<pad>": 0, "</s>": 2, "\\frac": 5, "{": 6, "}": 7, "Ġa": 8, "Ġb": 9 } },
    added_tokens: [{ id: 0 }, { id: 2 }],
  });
  assert.equal(decodeFormulaTokens([5, 6, 8, 7, 6, 9, 7, 2], table), "\\frac{ a}{ b}");
  assert.equal(decodeFormulaTokens([8, 9], table), "a b");
});

test("decoding feeds every token back and stops at the end token", async () => {
  const script = [11, 12, 13, 2, 99];
  const seen: number[][] = [];
  const partial: number[][] = [];
  const ids = await greedyFormulaTokens(
    async (input) => {
      seen.push([...input]);
      return script[input.length - 1];
    },
    (soFar) => partial.push([...soFar])
  );
  assert.deepEqual(ids, [11, 12, 13]);
  assert.deepEqual(seen, [[2], [2, 11], [2, 11, 12], [2, 11, 12, 13]]);
  assert.deepEqual(partial, [[11], [11, 12], [11, 12, 13]]);
});

test("decoding that never ends stops at the model's length limit", async () => {
  let longest = 0;
  const ids = await greedyFormulaTokens(async (input) => {
    longest = Math.max(longest, input.length);
    return 7;
  });
  assert.ok(longest <= FORMULA_MAX_TOKENS);
  assert.equal(ids.length, FORMULA_MAX_TOKENS - 1);
});

class FakeWorker {
  static all: FakeWorker[] = [];
  terminated = false;
  sent: { id: number; dataUrl: string }[] = [];
  private listeners: Record<string, ((e: unknown) => void)[]> = {};
  constructor() {
    FakeWorker.all.push(this);
  }
  addEventListener(type: string, fn: (e: unknown) => void) {
    (this.listeners[type] ||= []).push(fn);
  }
  postMessage(msg: { id: number; dataUrl: string }) {
    this.sent.push(msg);
  }
  terminate() {
    this.terminated = true;
  }
  emit(type: string, event: unknown) {
    this.listeners[type]?.forEach((fn) => fn(event));
  }
  reply(data: Record<string, unknown>, nth = this.sent.length - 1) {
    this.emit("message", { data: { id: this.sent[nth].id, ...data } });
  }
}

function makeReader(idleMs = 0) {
  FakeWorker.all = [];
  return new FormulaReader({ createWorker: () => new FakeWorker() as unknown as Worker, idleMs });
}

test("reading a snip reports its progress and gives the LaTeX", async () => {
  const reader = makeReader();
  const progress: FormulaProgress[] = [];
  const result = reader.read("data:image/webp;base64,AA==", (p) => progress.push(p));
  const [w] = FakeWorker.all;
  w.reply({ phase: "download", pct: 40 });
  w.reply({ phase: "load" });
  w.reply({ phase: "read", text: "x" });
  w.reply({ done: true, text: "x^{2}" });
  assert.equal(await result, "x^{2}");
  assert.deepEqual(progress, [
    { phase: "download", pct: 40 },
    { phase: "load" },
    { phase: "read", text: "x" },
  ]);
  assert.equal(w.sent[0].dataUrl, "data:image/webp;base64,AA==");
});

test("the loaded model is reused for the next snip", async () => {
  const reader = makeReader();
  const first = reader.read("a");
  FakeWorker.all[0].reply({ done: true, text: "1" });
  await first;
  const second = reader.read("b");
  FakeWorker.all[0].reply({ done: true, text: "2" });
  assert.equal(await second, "2");
  assert.equal(FakeWorker.all.length, 1);
});

test("cancel stops the worker at once and gives null, and the next read starts fresh", async () => {
  const reader = makeReader();
  const progress: FormulaProgress[] = [];
  const first = reader.read("a", (p) => progress.push(p));
  const [w1] = FakeWorker.all;
  reader.cancel();
  assert.equal(await first, null);
  assert.equal(w1.terminated, true);
  w1.reply({ phase: "read", text: "late" });
  assert.deepEqual(progress, []);

  const second = reader.read("b");
  assert.equal(FakeWorker.all.length, 2);
  w1.reply({ done: true, text: "stale" });
  FakeWorker.all[1].reply({ done: true, text: "fresh" });
  assert.equal(await second, "fresh");
});

test("a failed read rejects with the reason and does not block the next one", async () => {
  const reader = makeReader();
  const first = reader.read("a");
  FakeWorker.all[0].reply({ error: "failed to fetch" });
  await assert.rejects(first, /failed to fetch/);
  const second = reader.read("b");
  FakeWorker.all.at(-1)!.emit("error", { message: "out of memory" });
  await assert.rejects(second, /out of memory/);
  const third = reader.read("c");
  FakeWorker.all.at(-1)!.reply({ done: true, text: "ok" });
  assert.equal(await third, "ok");
});

test("the formula model is unloaded after it sits unused, but not while it works", async () => {
  const reader = makeReader(20);
  const first = reader.read("a");
  const [w] = FakeWorker.all;
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(w.terminated, false);
  w.reply({ done: true, text: "1" });
  await first;
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(w.terminated, true);
});

const snip = (over: Partial<SavedSnip> = {}): SavedSnip => ({
  id: "s1",
  page: 1,
  label: "Eq",
  dataUrl: "data:image/webp;base64,AA==",
  width: 100,
  height: 40,
  createdAt: 1,
  ...over,
});

const bar = (over: Partial<Parameters<typeof SnipFormulaBar>[0]>) =>
  renderToStaticMarkup(
    createElement(SnipFormulaBar, {
      latex: undefined,
      job: null,
      disabled: false,
      onStart: () => {},
      onAccept: () => {},
      onCancel: () => {},
      ...over,
    })
  );

test("the snip card asks before downloading, shows a cancel button while working, then the LaTeX", () => {
  assert.match(bar({}), /Copy LaTeX/);

  const ask = bar({ job: { snipId: "s1", phase: "ask" } });
  assert.match(ask, /145 MB/);
  assert.match(ask, /Not now/);

  const download = bar({ job: { snipId: "s1", phase: "download", pct: 40 } });
  assert.match(download, /40%/);
  assert.match(download, /Cancel/);

  const reading = bar({ job: { snipId: "s1", phase: "read", text: "\\frac{a}" } });
  assert.match(reading, /\\frac\{a\}/);
  assert.match(reading, /Cancel/);

  const failed = bar({ job: { snipId: "s1", phase: "error", error: "No network" } });
  assert.match(failed, /No network/);
  assert.match(failed, /Retry/);

  const done = bar({ latex: "x^{2} < y" });
  assert.match(done, /x\^\{2\} &lt; y/);
  assert.match(done, /Copy LaTeX/);
});

test("only one snip is read at a time: the others' buttons are off", () => {
  assert.match(bar({ disabled: true }), /<button[^>]*disabled=""/);
  assert.doesNotMatch(bar({}), /<button[^>]*disabled=""/);
});

test("a snip's LaTeX survives backup and restore; junk in that field is dropped", () => {
  const meta = {
    id: "doc-1",
    fileName: "Text.pdf",
    fileSize: 1000,
    pageCount: 50,
    lastPage: 1,
    lastOpened: 1,
    pinnedPages: [],
    highlights: [],
    notes: [],
    snips: [snip({ latex: "x^{2}" })],
  } as unknown as StoredPdfMeta;
  const backup = JSON.parse(JSON.stringify(buildBackup([meta])));
  assert.equal(parseBackup(JSON.stringify(backup)).documents[0].snips?.[0].latex, "x^{2}");

  for (const junk of [42, "", "x".repeat(20_001)]) {
    backup.documents[0].snips[0].latex = junk;
    const [restored] = parseBackup(JSON.stringify(backup)).documents[0].snips ?? [];
    assert.equal(restored.id, "s1");
    assert.equal("latex" in restored, false);
  }
});
