/**
 * Models are downloaded only after the reader agrees, with the size shown first.
 * Sizes are the real file sizes (bytes) of what the browser fetches.
 */
export type ModelKind = "search" | "explain" | "formula" | "ocr";
export type ModelConsent = "yes" | "no" | "unset";

/** public/models/potion-base-2M: model.bin 2,007,920 + vocab.txt 219,690. */
export const SEARCH_MODEL_BYTES = 2_227_610;

/** Optional compact multilingual static table ceiling (<10 MB) for native non-English neural search. */
export const MULTILINGUAL_SEARCH_MODEL_MAX_BYTES = 9_500_000;

/** Lightweight local OCR (tesseract.js SIMD WASM + tessdata_fast eng traineddata, ~7.2 MB total). */
export const OCR_ENGINE_BYTES = 7_200_000;

/** Auto-preload threshold: modules under 30 MB can preload quietly with live reading progress. */
export const LIGHTWEIGHT_MODULE_LIMIT_BYTES = 30_000_000;

/**
 * SmolLM2-135M-Instruct q4f16 weights (117,691,126) + tokenizer.json (2,104,556) + the ONNX
 * runtime WebAssembly file (26,861,777 in this build). Small config files are not counted.
 */
export const EXPLAIN_MODEL_BYTES = 117_691_126 + 2_104_556 + 26_861_777;

/**
 * pix2text-mfr encoder (87,496,990) + decoder (30,114,937) + tokenizer.json (39,161) + the same ONNX
 * runtime WebAssembly file.
 */
export const FORMULA_MODEL_BYTES = 87_496_990 + 30_114_937 + 39_161 + 26_861_777;

const KEYS: Record<ModelKind, string> = {
  search: "agentp.modelConsent.search",
  explain: "agentp.modelConsent.explain",
  formula: "agentp.modelConsent.formula",
  ocr: "agentp.modelConsent.ocr",
};

export function getModelConsent(kind: ModelKind, storage: Pick<Storage, "getItem"> | null = safeStorage()): ModelConsent {
  try {
    const v = storage?.getItem(KEYS[kind]);
    return v === "yes" || v === "no" ? v : "unset";
  } catch {
    return "unset";
  }
}

export function setModelConsent(
  kind: ModelKind,
  value: Exclude<ModelConsent, "unset">,
  storage: Pick<Storage, "setItem"> | null = safeStorage()
): void {
  try {
    storage?.setItem(KEYS[kind], value);
  } catch {
    // Private mode: the choice lasts for this page only.
  }
}

export function formatModelSize(bytes: number): string {
  const mb = bytes / 1_000_000;
  return mb >= 10 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}
