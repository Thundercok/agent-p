/**
 * Formula image → LaTeX with pix2text-mfr (MIT, https://huggingface.co/breezedeus/pix2text-mfr):
 * the parts that need no model, so they can be tested in Node. The worker runs the model itself.
 */
const BASE =
  "https://huggingface.co/breezedeus/pix2text-mfr/resolve/bea257edb2653f2ae413b084f2ac0e8299d08df0/";

export interface FormulaFile {
  url: string;
  bytes: number;
}

export const FORMULA_FILES: Record<"encoder" | "decoder" | "tokenizer", FormulaFile> = {
  encoder: { url: `${BASE}encoder_model.onnx`, bytes: 87_496_990 },
  decoder: { url: `${BASE}decoder_model.onnx`, bytes: 30_114_937 },
  tokenizer: { url: `${BASE}tokenizer.json`, bytes: 39_161 },
};

export const FORMULA_INPUT_SIZE = 384;
/** Longest input the decoder accepts, start token included. */
export const FORMULA_MAX_TOKENS = 512;
/** The model uses one token to start and to end a formula. */
const START_END_TOKEN = 2;

function cubic(x: number): number {
  const a = -0.5;
  x = Math.abs(x);
  if (x < 1) return ((a + 2) * x - (a + 3)) * x * x + 1;
  if (x < 2) return (((x - 5) * x + 8) * x - 4) * a;
  return 0;
}

/** For each output pixel along one axis: the first input pixel it uses, and the weights from there on. */
function axisWeights(from: number, to: number): { start: number; weights: number[] }[] {
  const scale = from / to;
  const spread = Math.max(scale, 1);
  const reach = 2 * spread;
  return Array.from({ length: to }, (_, i) => {
    const center = (i + 0.5) * scale;
    const start = Math.max(0, Math.floor(center - reach + 0.5));
    const end = Math.min(from, Math.floor(center + reach + 0.5));
    const raw: number[] = [];
    for (let j = start; j < end; j++) raw.push(cubic((j + 0.5 - center) / spread));
    const sum = raw.reduce((a, b) => a + b, 0);
    return { start, weights: raw.map((w) => w / sum) };
  });
}

/**
 * Pillow's antialiased bicubic resize for one 0..255 channel. The canvas's own scaling differs
 * enough to change what the model reads, and differs between browsers.
 */
export function resizeBicubic(src: Float32Array, w: number, h: number, outW: number, outH: number): Float32Array {
  const clip = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const cols = axisWeights(w, outW);
  const rows = axisWeights(h, outH);
  const mid = new Float32Array(outW * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < outW; x++) {
      const { start, weights } = cols[x];
      let v = 0;
      for (let j = 0; j < weights.length; j++) v += src[y * w + start + j] * weights[j];
      mid[y * outW + x] = clip(v);
    }
  }
  const out = new Float32Array(outW * outH);
  for (let y = 0; y < outH; y++) {
    const { start, weights } = rows[y];
    for (let x = 0; x < outW; x++) {
      let v = 0;
      for (let j = 0; j < weights.length; j++) v += mid[(start + j) * outW + x] * weights[j];
      out[y * outW + x] = clip(v);
    }
  }
  return out;
}

/** The encoder's `pixel_values` (1×3×384×384): grayscale, stretched to a square, scaled to -1..1. */
export function formulaPixelValues(rgba: Uint8ClampedArray, w: number, h: number): Float32Array {
  const gray = new Float32Array(w * h);
  for (let i = 0; i < gray.length; i++) {
    gray[i] = Math.round(0.299 * rgba[4 * i] + 0.587 * rgba[4 * i + 1] + 0.114 * rgba[4 * i + 2]);
  }
  const plane = resizeBicubic(gray, w, h, FORMULA_INPUT_SIZE, FORMULA_INPUT_SIZE).map((v) => v / 127.5 - 1);
  const out = new Float32Array(3 * plane.length);
  for (let c = 0; c < 3; c++) out.set(plane, c * plane.length);
  return out;
}

/** Token id → text, from the model's tokenizer.json. Special tokens become empty text. */
export function formulaTokenTable(tokenizer: {
  model: { vocab: Record<string, number> };
  added_tokens: { id: number }[];
}): string[] {
  const table: string[] = [];
  for (const [text, id] of Object.entries(tokenizer.model.vocab)) table[id] = text.replaceAll("Ġ", " ");
  for (const { id } of tokenizer.added_tokens) table[id] = "";
  return table;
}

export function decodeFormulaTokens(ids: number[], table: string[]): string {
  return ids
    .map((id) => table[id] ?? "")
    .join("")
    .trim();
}

const VERBATIM_TEXT_CMDS = new Set([
  "\\text",
  "\\textbf",
  "\\textit",
  "\\textrm",
  "\\textsf",
  "\\texttt",
  "\\hbox",
  "\\mbox",
]);

function keepSpaceBetween(prev: string, next: string): boolean {
  if (!prev || !next) return false;
  // Control word followed by a letter or digit needs a separator (e.g. \partial x, \times 1).
  if (/^\\[a-zA-Z]+$/.test(prev) && /^[a-zA-Z0-9]/.test(next)) return true;
  // Avoid turning `\\ [` into LaTeX's optional row-spacing syntax `\\[...]`.
  if (prev === "\\\\" && next === "[") return true;
  return false;
}

/**
 * Strips extra spaces emitted by pix2text-mfr (e.g. `f ( x , y )` -> `f(x,y)`) while keeping
 * required TeX command spaces (e.g. `\partial x`, `\times 1`) and leaving `\text{...}` intact.
 */
export function tidyFormulaLatex(raw: string): string {
  const input = raw.trim();
  if (!input) return "";

  const tokens: { text: string; spaceBefore: boolean; verbatim?: boolean }[] = [];
  let i = 0;
  let pendingSpace = false;

  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      pendingSpace = true;
      i++;
      continue;
    }

    if (ch === "\\") {
      // Explicit control space `\ ` must be kept as-is.
      if (input[i + 1] === " ") {
        tokens.push({ text: "\\ ", spaceBefore: pendingSpace, verbatim: true });
        pendingSpace = false;
        i += 2;
        continue;
      }
      const wordMatch = input.slice(i).match(/^\\[a-zA-Z]+/);
      if (wordMatch) {
        const cmd = wordMatch[0];
        tokens.push({ text: cmd, spaceBefore: pendingSpace });
        pendingSpace = false;
        i += cmd.length;

        // Leave the contents inside `\text{...}` (and siblings) completely untouched.
        if (VERBATIM_TEXT_CMDS.has(cmd)) {
          let j = i;
          while (j < input.length && /\s/.test(input[j])) j++;
          if (input[j] === "{") {
            let depth = 0;
            let k = j;
            while (k < input.length) {
              if (input[k] === "\\" && k + 1 < input.length) {
                k += 2;
                continue;
              }
              if (input[k] === "{") depth++;
              else if (input[k] === "}") {
                depth--;
                if (depth === 0) {
                  k++;
                  break;
                }
              }
              k++;
            }
            tokens.push({ text: input.slice(j, k), spaceBefore: false, verbatim: true });
            i = k;
          }
        }
        continue;
      }
      // Control symbol (e.g. `\\`, `\{`, `\}`, `\,`, `\;`).
      const sym = i + 1 < input.length ? input.slice(i, i + 2) : ch;
      tokens.push({ text: sym, spaceBefore: pendingSpace });
      pendingSpace = false;
      i += sym.length;
      continue;
    }

    tokens.push({ text: ch, spaceBefore: pendingSpace });
    pendingSpace = false;
    i++;
  }

  let out = "";
  for (let t = 0; t < tokens.length; t++) {
    const tok = tokens[t];
    if (t > 0 && tok.spaceBefore) {
      const prev = tokens[t - 1];
      if (!tok.verbatim && !prev.verbatim && keepSpaceBetween(prev.text, tok.text)) {
        out += " ";
      }
    }
    out += tok.text;
  }
  return out;
}

/** Always takes the likeliest next token. `next` gets every token so far, start token first. */
export async function greedyFormulaTokens(
  next: (input: number[]) => Promise<number>,
  onToken?: (soFar: number[]) => void
): Promise<number[]> {
  const input = [START_END_TOKEN];
  while (input.length < FORMULA_MAX_TOKENS) {
    const id = await next(input);
    if (id === START_END_TOKEN) break;
    input.push(id);
    onToken?.(input.slice(1));
  }
  return input.slice(1);
}
