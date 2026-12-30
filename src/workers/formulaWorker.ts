// Formula image → LaTeX with pix2text-mfr. Cancelling ends this worker (see formulaReader.ts).
import * as ort from "onnxruntime-web/webgpu";
import {
  FORMULA_FILES,
  FORMULA_INPUT_SIZE,
  decodeFormulaTokens,
  formulaPixelValues,
  formulaTokenTable,
  greedyFormulaTokens,
  tidyFormulaLatex,
  type FormulaFile,
} from "../lib/formulaOcr";
import type { FormulaProgress, FormulaRequest } from "../lib/formulaReader";

const CACHE = "agentp-formula-v1";

interface FormulaModel {
  encoder: ort.InferenceSession;
  decoder: ort.InferenceSession;
  tokens: string[];
}

let modelPromise: Promise<FormulaModel> | null = null;

async function fetchFile(file: FormulaFile, onBytes: (loaded: number) => void): Promise<Uint8Array> {
  // Private windows may refuse the cache; the file is then downloaded again next time.
  const cache = await caches.open(CACHE).catch(() => null);
  const hit = await cache?.match(file.url);
  if (hit) {
    const saved = new Uint8Array(await hit.arrayBuffer());
    if (saved.byteLength === file.bytes) {
      onBytes(file.bytes);
      return saved;
    }
  }
  const res = await fetch(file.url);
  if (!res.ok || !res.body) throw new Error(`failed to download the formula model (${res.status})`);
  const data = new Uint8Array(file.bytes);
  const reader = res.body.getReader();
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (loaded + value.byteLength > file.bytes) throw new Error("failed to download the formula model (wrong size)");
    data.set(value, loaded);
    loaded += value.byteLength;
    onBytes(loaded);
  }
  if (loaded !== file.bytes) throw new Error("failed to download the formula model (cut short)");
  await cache?.put(file.url, new Response(data)).catch(() => undefined);
  return data;
}

async function loadModel(report: (p: FormulaProgress) => void): Promise<FormulaModel> {
  const files = [FORMULA_FILES.encoder, FORMULA_FILES.decoder, FORMULA_FILES.tokenizer];
  const total = files.reduce((sum, f) => sum + f.bytes, 0);
  const loaded = files.map(() => 0);
  let lastPct = -1;
  const [encoder, decoder, tokenizer] = await Promise.all(
    files.map((file, i) =>
      fetchFile(file, (n) => {
        loaded[i] = n;
        const pct = Math.floor((loaded.reduce((a, b) => a + b, 0) / total) * 100);
        if (pct !== lastPct) report({ phase: "download", pct: (lastPct = pct) });
      })
    )
  );
  report({ phase: "load" });
  const create = async (executionProviders: string[]) => ({
    encoder: await ort.InferenceSession.create(encoder, { executionProviders }),
    decoder: await ort.InferenceSession.create(decoder, { executionProviders }),
    tokens: formulaTokenTable(JSON.parse(new TextDecoder().decode(tokenizer))),
  });
  const gpu = (navigator as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (await gpu?.requestAdapter().catch(() => null)) {
    try {
      return await create(["webgpu"]);
    } catch (err) {
      console.warn("Formula model: WebGPU failed, using the CPU", err);
    }
  }
  return create(["wasm"]);
}

async function pixelsOf(dataUrl: string): Promise<Float32Array> {
  const image = await createImageBitmap(await (await fetch(dataUrl)).blob());
  const { width, height } = image;
  const ctx = new OffscreenCanvas(width, height).getContext("2d")!;
  ctx.drawImage(image, 0, 0);
  image.close();
  return formulaPixelValues(ctx.getImageData(0, 0, width, height).data, width, height);
}

async function readFormula(dataUrl: string, report: (p: FormulaProgress) => void): Promise<string> {
  modelPromise ??= loadModel(report);
  const { encoder, decoder, tokens } = await modelPromise;
  report({ phase: "read", text: "" });
  const size = FORMULA_INPUT_SIZE;
  const pixel_values = new ort.Tensor("float32", await pixelsOf(dataUrl), [1, 3, size, size]);
  const { last_hidden_state } = await encoder.run({ pixel_values });
  const ids = await greedyFormulaTokens(
    async (input) => {
      const input_ids = new ort.Tensor("int64", BigInt64Array.from(input, BigInt), [1, input.length]);
      const { logits } = await decoder.run({ input_ids, encoder_hidden_states: last_hidden_state });
      const scores = (await logits.getData()) as Float32Array;
      const vocab = logits.dims[2];
      const last = scores.subarray((input.length - 1) * vocab);
      logits.dispose();
      let best = 0;
      for (let i = 1; i < vocab; i++) if (last[i] > last[best]) best = i;
      return best;
    },
    (soFar) => report({ phase: "read", text: decodeFormulaTokens(soFar, tokens) })
  );
  last_hidden_state.dispose();
  return tidyFormulaLatex(decodeFormulaTokens(ids, tokens));
}

self.addEventListener("message", async (event: MessageEvent<FormulaRequest>) => {
  const { id, dataUrl } = event.data;
  try {
    const text = await readFormula(dataUrl, (p) => self.postMessage({ id, ...p }));
    self.postMessage({ id, done: true, text });
  } catch (err) {
    self.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
});
