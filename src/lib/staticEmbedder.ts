/**
 * Static (model2vec-style) sentence embeddings in plain TypeScript: a BERT WordPiece tokenizer,
 * a per-token lookup in an int8 table, mean pooling and L2 normalisation. No ONNX runtime, no
 * WebAssembly, no worker needed, so search works after downloading a model of a few megabytes.
 *
 * Model file layout ("SEMB" v1, little endian):
 *   bytes 0-3   "SEMB"
 *   bytes 4-7   uint32 version (1)
 *   bytes 8-11  uint32 vocabulary size V
 *   bytes 12-15 uint32 dimensions D
 *   then V float32 row scales, then V*D int8 weights (row-major).
 * The vocabulary is a separate text file, one WordPiece token per line, in id order.
 */

export interface StaticModel {
  dim: number;
  vocab: Map<string, number>;
  scales: Float32Array;
  weights: Int8Array;
  unkId: number;
}

const MAGIC = 0x424d4553; // "SEMB" read as little-endian uint32
const MAX_WORD_CHARS = 100;

export function parseStaticModel(bin: ArrayBuffer, vocabText: string): StaticModel {
  const view = new DataView(bin);
  if (bin.byteLength < 16 || view.getUint32(0, true) !== MAGIC) {
    throw new Error("Not a static embedding model file.");
  }
  const version = view.getUint32(4, true);
  if (version !== 1) throw new Error(`Unsupported static model version ${version}.`);
  const size = view.getUint32(8, true);
  const dim = view.getUint32(12, true);
  const expected = 16 + size * 4 + size * dim;
  if (dim === 0 || size === 0 || bin.byteLength !== expected) {
    throw new Error("Static model file is truncated or has the wrong size.");
  }
  const tokens = vocabText.split(/\r?\n/);
  if (tokens.length > 0 && tokens[tokens.length - 1] === "") tokens.pop();
  if (tokens.length !== size) {
    throw new Error(`Vocabulary has ${tokens.length} tokens but the model has ${size} rows.`);
  }
  const vocab = new Map<string, number>();
  tokens.forEach((t, i) => vocab.set(t, i));
  return {
    dim,
    vocab,
    scales: new Float32Array(bin, 16, size),
    weights: new Int8Array(bin, 16 + size * 4, size * dim),
    unkId: vocab.get("[UNK]") ?? -1,
  };
}

function isControl(cp: number): boolean {
  if (cp === 9 || cp === 10 || cp === 13) return false;
  return (cp < 32 || (cp >= 0x7f && cp < 0xa0)) || /\p{Cc}|\p{Cf}/u.test(String.fromCodePoint(cp));
}

function isBertPunctuation(ch: string, cp: number): boolean {
  if ((cp >= 33 && cp <= 47) || (cp >= 58 && cp <= 64) || (cp >= 91 && cp <= 96) || (cp >= 123 && cp <= 126)) {
    return true;
  }
  return /\p{P}/u.test(ch);
}

function isCjk(cp: number): boolean {
  return (
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x20000 && cp <= 0x2a6df) ||
    (cp >= 0x2a700 && cp <= 0x2b73f) ||
    (cp >= 0x2b740 && cp <= 0x2b81f) ||
    (cp >= 0x2b820 && cp <= 0x2ceaf) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0x2f800 && cp <= 0x2fa1f)
  );
}

/**
 * BertNormalizer (clean text, CJK spacing, lowercase, strip accents) followed by
 * BertPreTokenizer (split on whitespace and punctuation), as used by uncased BERT vocabularies.
 */
export function bertBasicTokens(text: string): string[] {
  let cleaned = "";
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (cp === 0 || cp === 0xfffd || isControl(cp)) continue;
    if (/\s/u.test(ch)) cleaned += " ";
    else if (isCjk(cp)) cleaned += ` ${ch} `;
    else cleaned += ch;
  }
  const folded = cleaned
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "");
  const out: string[] = [];
  for (const word of folded.split(" ")) {
    if (!word) continue;
    let current = "";
    for (const ch of word) {
      if (isBertPunctuation(ch, ch.codePointAt(0)!)) {
        if (current) out.push(current);
        out.push(ch);
        current = "";
      } else {
        current += ch;
      }
    }
    if (current) out.push(current);
  }
  return out;
}

/** Greedy longest-match WordPiece; a word with any unknown piece becomes a single [UNK]. */
export function wordPieceIds(word: string, vocab: Map<string, number>, unkId: number): number[] {
  const chars = Array.from(word);
  if (chars.length > MAX_WORD_CHARS) return unkId >= 0 ? [unkId] : [];
  const ids: number[] = [];
  let start = 0;
  while (start < chars.length) {
    let end = chars.length;
    let found = -1;
    while (start < end) {
      const piece = (start > 0 ? "##" : "") + chars.slice(start, end).join("");
      const id = vocab.get(piece);
      if (id !== undefined) {
        found = id;
        break;
      }
      end--;
    }
    if (found < 0) return unkId >= 0 ? [unkId] : [];
    ids.push(found);
    start = end;
  }
  return ids;
}

export function tokenizeToIds(model: StaticModel, text: string): number[] {
  const ids: number[] = [];
  for (const word of bertBasicTokens(text)) {
    for (const id of wordPieceIds(word, model.vocab, model.unkId)) {
      if (id !== model.unkId) ids.push(id);
    }
  }
  return ids;
}

/** Mean of the token rows, L2-normalised. Text with no known tokens gives a zero vector. */
export function embedStatic(model: StaticModel, text: string): Float32Array {
  const { dim, weights, scales } = model;
  const out = new Float32Array(dim);
  const ids = tokenizeToIds(model, text);
  for (const id of ids) {
    const s = scales[id];
    const base = id * dim;
    for (let d = 0; d < dim; d++) out[d] += weights[base + d] * s;
  }
  let norm = 0;
  for (let d = 0; d < dim; d++) norm += out[d] * out[d];
  norm = Math.sqrt(norm);
  if (norm > 0) for (let d = 0; d < dim; d++) out[d] /= norm;
  return out;
}

/** Same int8 form the app stores for page vectors (values in [-127, 127]). */
export function toInt8(vec: Float32Array): Int8Array {
  const out = new Int8Array(vec.length);
  for (let i = 0; i < vec.length; i++) out[i] = Math.round(Math.max(-1, Math.min(1, vec[i])) * 127);
  return out;
}
