// Generation only: search runs on the main thread with a 2.2 MB static model (staticEmbedder.ts).
import {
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

const GEN_LM_ID = "HuggingFaceTB/SmolLM2-135M-Instruct";

interface GenPipeline {
  (
    messages: { role: string; content: string }[],
    options: Record<string, unknown>
  ): Promise<unknown>;
  tokenizer: ConstructorParameters<typeof TextStreamer>[0];
}

let generatorPromise: Promise<GenPipeline> | null = null;
let generatorReady = false;

let activeStopCriteria: InterruptableStoppingCriteria | null = null;
let latestGenId = 0;

const progressByModel = {
  generator: new Map<string, { loaded: number; total: number }>(),
};

function makeProgressCallback(modelLabel: "generator") {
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

interface WorkerRequest {
  id: number;
  type: "init" | "generate" | "stopGenerate";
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
      await getGenerator();
      self.postMessage({ id: msg.id, ok: true, generatorReady });
      return;
    }

    if (msg.type === "generate") {
      // Mark this request as latest & interrupt any in-flight generation immediately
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
        max_new_tokens: msg.maxNewTokens ?? 92,
        do_sample: false,
        repetition_penalty: 1.18,
        no_repeat_ngram_size: 3,
        streamer,
        stopping_criteria: [stopCriteria],
      });

      if (activeStopCriteria === stopCriteria) {
        activeStopCriteria = null;
      }
      self.postMessage({
        id: msg.id,
        ok: true,
        text: myGenId === latestGenId ? fullText.trim() : "",
      });
      return;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Local neural model error.";
    self.postMessage({ id: msg.id, ok: false, error: message });
  }
});
