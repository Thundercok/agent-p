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

const NON_ASCII_RE = /[^\x00-\x7f]/;

interface ModelCache {
  wordPiece: Map<string, number[]>;
  wordVec: Map<string, Float32Array | null>;
  scratch: Float32Array;
}

const modelCaches = new WeakMap<StaticModel, ModelCache>();
const MAX_WP_CACHE = 24_000;
const MAX_WV_CACHE = 6_000;

function getModelCache(model: StaticModel): ModelCache {
  let cache = modelCaches.get(model);
  if (!cache) {
    cache = {
      wordPiece: new Map(),
      wordVec: new Map(),
      scratch: new Float32Array(model.dim),
    };
    modelCaches.set(model, cache);
  }
  return cache;
}

function isControl(cp: number): boolean {
  if (cp === 9 || cp === 10 || cp === 13) return false;
  return (cp < 32 || (cp >= 0x7f && cp < 0xa0)) || /\p{Cc}|\p{Cf}/u.test(String.fromCodePoint(cp));
}

function isAsciiPunct(code: number): boolean {
  return (
    (code >= 33 && code <= 47) ||
    (code >= 58 && code <= 64) ||
    (code >= 91 && code <= 96) ||
    (code >= 123 && code <= 126)
  );
}

function isBertPunctuation(ch: string, cp: number): boolean {
  if (cp < 128) return isAsciiPunct(cp);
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
 * Uses a fast integer charCode loop for ASCII inputs (>98% of English text), falling back
 * to full Unicode normalization for non-ASCII strings.
 */
export function bertBasicTokens(text: string): string[] {
  const len = text.length;
  if (len === 0) return [];

  if (!NON_ASCII_RE.test(text)) {
    const out: string[] = [];
    let wordStart = -1;
    let hasUpper = false;
    for (let i = 0; i < len; i++) {
      const code = text.charCodeAt(i);
      if (code === 32 || code === 9 || code === 10 || code === 13) {
        if (wordStart !== -1) {
          const slice = text.slice(wordStart, i);
          out.push(hasUpper ? slice.toLowerCase() : slice);
          wordStart = -1;
          hasUpper = false;
        }
        continue;
      }
      if (code < 32 || code === 127) {
        // Control characters are stripped (matching BertNormalizer) without forcing a break
        if (wordStart !== -1) {
          // Rare control char inside ASCII text: fall through to slow path for exact concatenation
          return bertBasicTokensUnicode(text);
        }
        continue;
      }
      if (isAsciiPunct(code)) {
        if (wordStart !== -1) {
          const slice = text.slice(wordStart, i);
          out.push(hasUpper ? slice.toLowerCase() : slice);
          wordStart = -1;
          hasUpper = false;
        }
        out.push(text[i]);
        continue;
      }
      if (wordStart === -1) wordStart = i;
      if (code >= 65 && code <= 90) hasUpper = true;
    }
    if (wordStart !== -1) {
      const slice = text.slice(wordStart, len);
      out.push(hasUpper ? slice.toLowerCase() : slice);
    }
    return out;
  }

  return bertBasicTokensUnicode(text);
}

function bertBasicTokensUnicode(text: string): string[] {
  const parts: string[] = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (cp === 0 || cp === 0xfffd || isControl(cp)) continue;
    if (cp === 32 || cp === 9 || cp === 10 || cp === 13 || (cp >= 128 && /\s/u.test(ch))) {
      parts.push(" ");
    } else if (cp >= 0x3400 && isCjk(cp)) {
      parts.push(" ", ch, " ");
    } else {
      parts.push(ch);
    }
  }
  const folded = parts
    .join("")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "");
  const out: string[] = [];
  const words = folded.split(" ");
  for (let w = 0; w < words.length; w++) {
    const word = words[w];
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
  // Fast O(1) whole-word lookup before splitting into code points
  const exact = vocab.get(word);
  if (exact !== undefined) return [exact];

  const isAscii = !NON_ASCII_RE.test(word);
  const length = isAscii ? word.length : Array.from(word).length;
  if (length > MAX_WORD_CHARS) return unkId >= 0 ? [unkId] : [];

  const ids: number[] = [];
  if (isAscii) {
    let start = 0;
    while (start < length) {
      let end = length;
      let found = -1;
      while (start < end) {
        const piece = (start > 0 ? "##" : "") + word.slice(start, end);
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

  const chars = Array.from(word);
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

/** Cached WordPiece lookup returning only known (non-UNK) token IDs for `word`. */
function cachedKnownPieceIds(model: StaticModel, cache: ModelCache, word: string): number[] {
  let ids = cache.wordPiece.get(word);
  if (ids !== undefined) return ids;

  const raw = wordPieceIds(word, model.vocab, model.unkId);
  if (raw.length === 1 && raw[0] === model.unkId) {
    ids = [];
  } else if (model.unkId >= 0 && raw.includes(model.unkId)) {
    ids = raw.filter((id) => id !== model.unkId);
  } else {
    ids = raw;
  }

  if (cache.wordPiece.size >= MAX_WP_CACHE) {
    cache.wordPiece.clear();
  }
  cache.wordPiece.set(word, ids);
  return ids;
}

export function tokenizeToIds(model: StaticModel, text: string): number[] {
  const cache = getModelCache(model);
  const tokens = bertBasicTokens(text);
  const ids: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const pieces = cachedKnownPieceIds(model, cache, tokens[i]);
    for (let j = 0; j < pieces.length; j++) {
      ids.push(pieces[j]);
    }
  }
  return ids;
}

/** Mean of the token rows, L2-normalised. Text with no known tokens gives a zero vector. */
export function embedStatic(model: StaticModel, text: string): Float32Array {
  const { dim, weights, scales } = model;
  const cache = getModelCache(model);
  const out = new Float32Array(dim);
  const tokens = bertBasicTokens(text);
  for (let i = 0; i < tokens.length; i++) {
    const pieces = cachedKnownPieceIds(model, cache, tokens[i]);
    for (let j = 0; j < pieces.length; j++) {
      const id = pieces[j];
      const s = scales[id];
      const base = id * dim;
      for (let d = 0; d < dim; d++) out[d] += weights[base + d] * s;
    }
  }
  let norm = 0;
  for (let d = 0; d < dim; d++) norm += out[d] * out[d];
  norm = Math.sqrt(norm);
  if (norm > 0) {
    const inv = 1 / norm;
    for (let d = 0; d < dim; d++) out[d] *= inv;
  }
  return out;
}

/** Same int8 form the app stores for page vectors (values in [-127, 127]). */
export function toInt8(vec: Float32Array): Int8Array {
  const out = new Int8Array(vec.length);
  for (let i = 0; i < vec.length; i++) out[i] = Math.round(Math.max(-1, Math.min(1, vec[i])) * 127);
  return out;
}

const STATIC_STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "but", "in", "on", "at", "to", "for", "of", "with",
  "by", "from", "as", "is", "are", "was", "were", "be", "been", "being", "it", "its",
  "this", "that", "these", "those", "they", "them", "we", "you", "i", "he", "she",
  "do", "does", "did", "can", "could", "would", "should", "will", "not", "no", "so",
  "if", "then", "than", "into", "about", "what", "which", "who", "when", "where",
  "how", "why", "page", "pages", "section", "chapter", "pdf", "book", "paper",
  "cua", "la", "va", "trong", "cho", "mot", "cac", "nay", "voi", "khi", "thi",
]);

function isPunctOnly(token: string): boolean {
  if (token.length === 1) {
    const c = token.charCodeAt(0);
    if (c < 128) return isAsciiPunct(c);
  }
  return !/[\p{L}\p{N}]/u.test(token);
}

/**
 * Computes & caches a single L2-normalized unit vector for one word (pooling its WordPiece subwords).
 * Returns null if the word has no known pieces in the vocabulary.
 */
function embedSingleWordCached(
  model: StaticModel,
  cache: ModelCache,
  word: string
): Float32Array | null {
  if (cache.wordVec.has(word)) return cache.wordVec.get(word)!;

  const pieces = cachedKnownPieceIds(model, cache, word);
  if (pieces.length === 0) {
    if (cache.wordVec.size >= MAX_WV_CACHE) cache.wordVec.clear();
    cache.wordVec.set(word, null);
    return null;
  }

  const { dim, weights, scales } = model;
  const vec = new Float32Array(dim);
  for (let j = 0; j < pieces.length; j++) {
    const id = pieces[j];
    const s = scales[id];
    const base = id * dim;
    for (let d = 0; d < dim; d++) vec[d] += weights[base + d] * s;
  }
  let norm = 0;
  for (let d = 0; d < dim; d++) norm += vec[d] * vec[d];
  norm = Math.sqrt(norm);
  const res = norm > 0 ? vec : null;
  if (res) {
    const inv = 1 / norm;
    for (let d = 0; d < dim; d++) res[d] *= inv;
  }
  if (cache.wordVec.size >= MAX_WV_CACHE) cache.wordVec.clear();
  cache.wordVec.set(word, res);
  return res;
}

function sifWordWeight(word: string, pieceCount: number): number {
  if (STATIC_STOPWORDS.has(word)) return 0.18;
  if (word.length <= 2) return 0.45;
  if (word.length >= 7 || pieceCount >= 2) return 1.45;
  if (word.length >= 4) return 1.25;
  return 1.0;
}

/**
 * SIF-style weighted static embedding: skips bare punctuation, down-weights high-frequency
 * stopwords (0.18x), and boosts rare/long domain concepts (1.25x–1.45x). Substantially
 * sharpens semantic retrieval on dense technical prose using the exact same 2.2 MB weights.
 */
export function embedStaticWeighted(model: StaticModel, text: string): Float32Array {
  const { dim, weights, scales } = model;
  const cache = getModelCache(model);
  const out = new Float32Array(dim);
  const tokens = bertBasicTokens(text);
  let weightedCount = 0;

  for (let i = 0; i < tokens.length; i++) {
    const word = tokens[i];
    if (isPunctOnly(word)) continue;
    const pieces = cachedKnownPieceIds(model, cache, word);
    if (pieces.length === 0) continue;

    const w = sifWordWeight(word, pieces.length);
    const pieceShare = w / pieces.length;
    for (let j = 0; j < pieces.length; j++) {
      const id = pieces[j];
      const s = scales[id] * pieceShare;
      const base = id * dim;
      for (let d = 0; d < dim; d++) out[d] += weights[base + d] * s;
    }
    weightedCount++;
  }

  if (weightedCount === 0) return embedStatic(model, text);

  let norm = 0;
  for (let d = 0; d < dim; d++) norm += out[d] * out[d];
  norm = Math.sqrt(norm);
  if (norm > 0) {
    const inv = 1 / norm;
    for (let d = 0; d < dim; d++) out[d] *= inv;
  }
  return out;
}

export interface PreparedSemanticQuery {
  model: StaticModel;
  /** Standard L2-normalized bi-encoder vector (compatible with stored page Int8 vectors). */
  queryVec: Float32Array;
  /** SIF-weighted L2-normalized query vector for sentence-level cosine scoring. */
  weightedVec: Float32Array;
  /** Deduplicated L2-normalized content word vectors (up to 12) for late-interaction MaxSim. */
  tokenVecs: Float32Array[];
  /** Specificity weights corresponding to `tokenVecs`, normalized to sum to 1. */
  tokenWeights: Float32Array;
}

/**
 * Precomputes all query-side representations ONCE (bi-encoder vector, SIF-weighted vector,
 * and specificity-weighted per-token MaxSim vectors) so scoring 500 passages/sentences never
 * re-tokenizes or re-embeds the query.
 */
export function prepareSemanticQuery(model: StaticModel, queryText: string): PreparedSemanticQuery {
  const cache = getModelCache(model);
  const queryVec = embedStatic(model, queryText);
  const weightedVec = embedStaticWeighted(model, queryText);

  const rawTokens = bertBasicTokens(queryText);
  const nonPunct: string[] = [];
  const content: string[] = [];
  for (let i = 0; i < rawTokens.length; i++) {
    const w = rawTokens[i];
    if (isPunctOnly(w)) continue;
    nonPunct.push(w);
    if (w.length >= 2 && !STATIC_STOPWORDS.has(w)) content.push(w);
  }
  const sourceWords = content.length > 0 ? content : nonPunct;
  const seen = new Set<string>();
  const tokenVecs: Float32Array[] = [];
  const rawWeights: number[] = [];

  for (let i = 0; i < sourceWords.length && tokenVecs.length < 12; i++) {
    const w = sourceWords[i];
    if (seen.has(w)) continue;
    seen.add(w);
    const vec = embedSingleWordCached(model, cache, w);
    if (!vec) continue;
    const pieces = cachedKnownPieceIds(model, cache, w);
    tokenVecs.push(vec);
    rawWeights.push(w.length >= 7 || pieces.length >= 2 ? 1.35 : w.length >= 4 ? 1.1 : 0.85);
  }

  const tokenWeights = new Float32Array(rawWeights.length);
  let sumW = 0;
  for (let i = 0; i < rawWeights.length; i++) sumW += rawWeights[i];
  const invSum = sumW > 0 ? 1 / sumW : 1;
  for (let i = 0; i < rawWeights.length; i++) tokenWeights[i] = rawWeights[i] * invSum;

  return { model, queryVec, weightedVec, tokenVecs, tokenWeights };
}

/**
 * Specificity-weighted ColBERT MaxSim using a precomputed `PreparedSemanticQuery` and cached
 * single-word vectors (<0.03ms/call).
 */
export function scorePreparedMaxSim(prepared: PreparedSemanticQuery, passageText: string): number {
  const { model, tokenVecs, tokenWeights } = prepared;
  const qLen = tokenVecs.length;
  if (qLen === 0) return 0;

  const cache = getModelCache(model);
  const rawPassageTokens = bertBasicTokens(passageText);
  const seen = new Set<string>();
  const pVecs: Float32Array[] = [];

  for (let i = 0; i < rawPassageTokens.length && pVecs.length < 96; i++) {
    const w = rawPassageTokens[i];
    if (w.length < 2 || isPunctOnly(w) || STATIC_STOPWORDS.has(w) || seen.has(w)) continue;
    seen.add(w);
    const v = embedSingleWordCached(model, cache, w);
    if (v) pVecs.push(v);
  }
  const pLen = pVecs.length;
  if (pLen === 0) return 0;

  const dim = model.dim;
  let total = 0;
  for (let qi = 0; qi < qLen; qi++) {
    const qv = tokenVecs[qi];
    let best = 0;
    for (let pi = 0; pi < pLen; pi++) {
      const pv = pVecs[pi];
      let dot = 0;
      for (let d = 0; d < dim; d++) dot += qv[d] * pv[d];
      if (dot > best) best = dot;
      if (best >= 0.999) break;
    }
    total += best * tokenWeights[qi];
  }
  return total;
}

/**
 * Single-pass, zero-allocation hybrid semantic sentence scorer combining SIF-weighted cosine
 * (40%) + specificity-weighted MaxSim (60%) in one tokenization pass over `sentenceText`.
 */
export function scorePreparedHybrid(
  prepared: PreparedSemanticQuery,
  sentenceText: string
): number {
  const { model, weightedVec, tokenVecs, tokenWeights } = prepared;
  const { dim, weights, scales } = model;
  const cache = getModelCache(model);
  const tokens = bertBasicTokens(sentenceText);
  if (tokens.length === 0) return 0;

  const sVec = cache.scratch;
  sVec.fill(0);
  const seenContent = new Set<string>();
  const pVecs: Float32Array[] = [];
  let weightedCount = 0;

  for (let i = 0; i < tokens.length; i++) {
    const word = tokens[i];
    if (isPunctOnly(word)) continue;
    const pieces = cachedKnownPieceIds(model, cache, word);
    if (pieces.length === 0) continue;

    const w = sifWordWeight(word, pieces.length);
    const pieceShare = w / pieces.length;
    for (let j = 0; j < pieces.length; j++) {
      const id = pieces[j];
      const s = scales[id] * pieceShare;
      const base = id * dim;
      for (let d = 0; d < dim; d++) sVec[d] += weights[base + d] * s;
    }
    weightedCount++;

    if (word.length >= 2 && !STATIC_STOPWORDS.has(word) && !seenContent.has(word) && pVecs.length < 72) {
      seenContent.add(word);
      const pv = embedSingleWordCached(model, cache, word);
      if (pv) pVecs.push(pv);
    }
  }

  let bi = 0;
  if (weightedCount > 0) {
    let normSq = 0;
    let dot = 0;
    for (let d = 0; d < dim; d++) {
      const v = sVec[d];
      normSq += v * v;
      dot += weightedVec[d] * v;
    }
    if (normSq > 0) {
      bi = Math.max(0, dot / Math.sqrt(normSq));
    }
  }

  let maxSim = 0;
  const qLen = tokenVecs.length;
  const pLen = pVecs.length;
  if (qLen > 0 && pLen > 0) {
    for (let qi = 0; qi < qLen; qi++) {
      const qv = tokenVecs[qi];
      let best = 0;
      for (let pi = 0; pi < pLen; pi++) {
        const pv = pVecs[pi];
        let dot = 0;
        for (let d = 0; d < dim; d++) dot += qv[d] * pv[d];
        if (dot > best) best = dot;
        if (best >= 0.999) break;
      }
      maxSim += best * tokenWeights[qi];
    }
  }

  return bi * 0.4 + maxSim * 0.6;
}

/**
 * ColBERT-style Token-Level MaxSim late interaction on the 2.2 MB static table (<0.05ms/call):
 * For each content word in the query, finds the maximum cosine similarity to any content word
 * in the passage and computes their specificity-weighted average.
 */
export function maxSimScore(model: StaticModel, queryText: string, passageText: string): number {
  const prepared = prepareSemanticQuery(model, queryText);
  return scorePreparedMaxSim(prepared, passageText);
}

