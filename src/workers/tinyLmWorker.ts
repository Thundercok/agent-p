import {
  AutoModelForSequenceClassification,
  AutoTokenizer,
  InterruptableStoppingCriteria,
  TextStreamer,
  env,
  pipeline,
} from "@huggingface/transformers";

// Always fetch quantized ONNX weights from HuggingFace CDN and cache permanently in browser Cache API
env.allowLocalModels = false;
env.useBrowserCache = true;
if (env.backends?.onnx?.wasm && typeof SharedArrayBuffer === "undefined") {
  env.backends.onnx.wasm.numThreads = 1;
}

const BI_ENCODER_ID = "Xenova/all-MiniLM-L6-v2";
const CROSS_ENCODER_ID = "Xenova/ms-marco-MiniLM-L-6-v2";
const GEN_LM_ID = "HuggingFaceTB/SmolLM2-135M-Instruct";

type EmbedPipeline = (
  input: string | string[],
  options: { pooling: "mean"; normalize: boolean }
) => Promise<{ data: Float32Array; dims: number[] }>;

type TokenizerFn = (
  text: string[],
  options: { text_pair: string[]; padding: boolean; truncation: boolean }
) => unknown;

type SeqClsModel = (inputs: unknown) => Promise<{ logits: { data: Float32Array } }>;

interface GenPipeline {
  (
    messages: { role: string; content: string }[],
    options: Record<string, unknown>
  ): Promise<unknown>;
  tokenizer: ConstructorParameters<typeof TextStreamer>[0];
}

let embedderPromise: Promise<EmbedPipeline> | null = null;
let rerankerPromise: Promise<{ tokenizer: TokenizerFn; model: SeqClsModel }> | null = null;
let generatorPromise: Promise<GenPipeline> | null = null;
let rerankerReady = false;
let generatorReady = false;

let activeStopCriteria: InterruptableStoppingCriteria | null = null;
let latestGenId = 0;

const progressByModel = {
  encoder: new Map<string, { loaded: number; total: number }>(),
  reranker: new Map<string, { loaded: number; total: number }>(),
  generator: new Map<string, { loaded: number; total: number }>(),
};

function makeProgressCallback(modelLabel: "encoder" | "reranker" | "generator") {
  return (info: { status?: string; file?: string; loaded?: number; total?: number }) => {
    if (
      info.status === "progress" &&
      info.file &&
      typeof info.total === "number" &&
      info.total > 0
    ) {
      const bucket = progressByModel[modelLabel];
      bucket.set(info.file, { loaded: info.loaded ?? 0, total: info.total });
      let loaded = 0;
      let total = 0;
      bucket.forEach((p) => {
        loaded += p.loaded;
        total += p.total;
      });
      const pct = total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : 0;
      self.postMessage({ type: "progress", model: modelLabel, pct });
    }
  };
}

async function getEmbedder(): Promise<EmbedPipeline> {
  if (!embedderPromise) {
    progressByModel.encoder.clear();
    embedderPromise = (
      pipeline("feature-extraction", BI_ENCODER_ID, {
        dtype: "q8",
        progress_callback: makeProgressCallback("encoder"),
      }) as Promise<unknown>
    )
      .then((p) => p as EmbedPipeline)
      .catch((err) => {
        embedderPromise = null;
        throw err;
      });
  }
  return embedderPromise;
}

async function getReranker(): Promise<{ tokenizer: TokenizerFn; model: SeqClsModel }> {
  if (!rerankerPromise) {
    progressByModel.reranker.clear();
    rerankerPromise = (async () => {
      const [tokenizer, model] = await Promise.all([
        AutoTokenizer.from_pretrained(CROSS_ENCODER_ID),
        AutoModelForSequenceClassification.from_pretrained(CROSS_ENCODER_ID, {
          dtype: "q8",
          progress_callback: makeProgressCallback("reranker"),
        }),
      ]);
      rerankerReady = true;
      self.postMessage({ type: "rerankerReady" });
      return {
        tokenizer: tokenizer as unknown as TokenizerFn,
        model: model as unknown as SeqClsModel,
      };
    })().catch((err) => {
      rerankerPromise = null;
      throw err;
    });
  }
  return rerankerPromise;
}

async function hasWebGpuAdapter(): Promise<boolean> {
  try {
    const nav = globalThis.navigator as { gpu?: { requestAdapter: () => Promise<unknown> } };
    if (!nav?.gpu) return false;
    const adapter = await nav.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

async function getGenerator(): Promise<GenPipeline> {
  if (!generatorPromise) {
    generatorPromise = (async () => {
      const useGpu = await hasWebGpuAdapter();
      const progress_callback = makeProgressCallback("generator");
      let gen: unknown;
      if (useGpu) {
        try {
          gen = await pipeline("text-generation", GEN_LM_ID, {
            dtype: "q4f16",
            device: "webgpu",
            progress_callback,
          });
        } catch {
          gen = null;
        }
      }
      if (!gen) {
        try {
          gen = await pipeline("text-generation", GEN_LM_ID, {
            dtype: "q4f16",
            device: "wasm",
            progress_callback,
          });
        } catch {
          gen = await pipeline("text-generation", GEN_LM_ID, {
            dtype: "q8",
            device: "wasm",
            progress_callback,
          });
        }
      }
      generatorReady = true;
      self.postMessage({ type: "generatorReady" });
      return gen as GenPipeline;
    })().catch((err) => {
      generatorPromise = null;
      throw err;
    });
  }
  return generatorPromise;
}

function quantizeSlice(data: Float32Array, offset: number, dim: number): Int8Array {
  const out = new Int8Array(dim);
  for (let i = 0; i < dim; i++) {
    const v = Math.max(-1, Math.min(1, data[offset + i]));
    out[i] = Math.round(v * 127);
  }
  return out;
}

interface WorkerRequest {
  id: number;
  type: "init" | "embedBatch" | "embedQuery" | "rerank" | "generate" | "stopGenerate";
  texts?: string[];
  query?: string;
  passages?: string[];
  messages?: { role: string; content: string }[];
  maxNewTokens?: number;
}

self.addEventListener("message", async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;

  if (msg.type === "stopGenerate") {
    latestGenId++;
    activeStopCriteria?.interrupt();
    return;
  }

  try {
    if (msg.type === "init") {
      await getEmbedder();
      self.postMessage({ id: msg.id, ok: true, rerankerReady, generatorReady });
      // Warm up Cross-Encoder silently after Bi-Encoder finishes
      getReranker().catch(() => undefined);
      return;
    }

    if (msg.type === "embedBatch") {
      const texts = msg.texts || [];
      if (texts.length === 0) {
        self.postMessage({ id: msg.id, ok: true, vectors: [] });
        return;
      }
      const embedder = await getEmbedder();
      const out = await embedder(texts, { pooling: "mean", normalize: true });
      const dim = out.dims[out.dims.length - 1] || 384;
      const vectors: Int8Array[] = [];
      const transfers: Transferable[] = [];
      for (let i = 0; i < texts.length; i++) {
        const qVec = quantizeSlice(out.data, i * dim, dim);
        vectors.push(qVec);
        transfers.push(qVec.buffer as ArrayBuffer);
      }
      (self as unknown as { postMessage: (m: unknown, t: Transferable[]) => void }).postMessage(
        { id: msg.id, ok: true, vectors },
        transfers
      );
      return;
    }

    if (msg.type === "embedQuery") {
      const query = msg.query || "";
      const embedder = await getEmbedder();
      const out = await embedder(query, { pooling: "mean", normalize: true });
      const vec = new Float32Array(out.data);
      (self as unknown as { postMessage: (m: unknown, t: Transferable[]) => void }).postMessage(
        { id: msg.id, ok: true, vector: vec },
        [vec.buffer]
      );
      return;
    }

    if (msg.type === "rerank") {
      const query = msg.query || "";
      const passages = msg.passages || [];
      if (passages.length === 0) {
        self.postMessage({ id: msg.id, ok: true, scores: [] });
        return;
      }
      const { tokenizer, model } = await getReranker();
      const queries = passages.map(() => query);
      const inputs = tokenizer(queries, {
        text_pair: passages,
        padding: true,
        truncation: true,
      });
      const { logits } = await model(inputs);
      const scores = Array.from(logits.data);
      self.postMessage({ id: msg.id, ok: true, scores });
      return;
    }

    if (msg.type === "generate") {
      // Mark this request as latest & interrupt any in-flight generation
      const myGenId = ++latestGenId;
      activeStopCriteria?.interrupt();

      const gen = await getGenerator();
      if (myGenId !== latestGenId) {
        self.postMessage({ id: msg.id, ok: true, text: "" });
        return;
      }

      const stopCriteria = new InterruptableStoppingCriteria();
      activeStopCriteria = stopCriteria;
      let fullText = "";

      const streamer = new TextStreamer(gen.tokenizer, {
        skip_prompt: true,
        skip_special_tokens: true,
        callback_function: (token: string) => {
          if (myGenId !== latestGenId) {
            stopCriteria.interrupt();
            return;
          }
          fullText += token;
          self.postMessage({
            type: "genToken",
            id: msg.id,
            token,
            text: fullText,
          });
        },
      });

      await gen(msg.messages || [], {
        max_new_tokens: msg.maxNewTokens ?? 90,
        do_sample: false,
        repetition_penalty: 1.12,
        streamer,
        stopping_criteria: [stopCriteria],
      });

      if (activeStopCriteria === stopCriteria) {
        activeStopCriteria = null;
      }
      self.postMessage({ id: msg.id, ok: true, text: fullText.trim() });
      return;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Local neural model error.";
    self.postMessage({ id: msg.id, ok: false, error: message });
  }
});
