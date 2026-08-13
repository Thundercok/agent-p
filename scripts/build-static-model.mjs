// Converts a float32 static embedding table (model2vec / sentence-transformers StaticEmbedding,
// safetensors + WordPiece tokenizer.json) into the compact int8 "SEMB" file the app reads.
// Usage: node scripts/build-static-model.mjs <model.safetensors> <tokenizer.json> <dims|all> <outDir>
import fs from "node:fs";
import path from "node:path";

const [, , weightsPath, tokenizerPath, dimsArg, outDir] = process.argv;
if (!weightsPath || !tokenizerPath || !dimsArg || !outDir) {
  console.error("usage: build-static-model.mjs <model.safetensors> <tokenizer.json> <dims|all> <outDir>");
  process.exit(2);
}

const buf = fs.readFileSync(weightsPath);
const headerLen = Number(buf.readBigUInt64LE(0));
const header = JSON.parse(buf.subarray(8, 8 + headerLen).toString("utf8"));
const [name, tensor] = Object.entries(header).find(([k]) => k !== "__metadata__");
if (tensor.dtype !== "F32" || tensor.shape.length !== 2) throw new Error(`unexpected tensor ${name}`);
const [rows, fullDim] = tensor.shape;
const dim = dimsArg === "all" ? fullDim : Math.min(fullDim, Number(dimsArg));
const dataStart = 8 + headerLen + tensor.data_offsets[0];
const table = new Float32Array(buf.buffer.slice(buf.byteOffset + dataStart, buf.byteOffset + dataStart + rows * fullDim * 4));

const tok = JSON.parse(fs.readFileSync(tokenizerPath, "utf8"));
if (tok.model?.type !== "WordPiece") throw new Error("only WordPiece tokenizers are supported");
const norm = tok.normalizer || {};
if (norm.type !== "BertNormalizer" || norm.lowercase !== true || norm.strip_accents === false) {
  throw new Error("only uncased BERT normalizers (lowercase, accents stripped) are supported");
}
const vocab = new Array(rows);
for (const [token, id] of Object.entries(tok.model.vocab)) if (id < rows) vocab[id] = token;
if (vocab.some((t) => t === undefined || t.includes("\n"))) throw new Error("vocabulary has gaps or newlines");

const scales = new Float32Array(rows);
const weights = new Int8Array(rows * dim);
for (let r = 0; r < rows; r++) {
  let maxAbs = 0;
  for (let d = 0; d < dim; d++) maxAbs = Math.max(maxAbs, Math.abs(table[r * fullDim + d]));
  const scale = maxAbs > 0 ? maxAbs / 127 : 0;
  scales[r] = scale;
  for (let d = 0; d < dim; d++) {
    weights[r * dim + d] = scale > 0 ? Math.round(table[r * fullDim + d] / scale) : 0;
  }
}

const head = Buffer.alloc(16);
head.write("SEMB", 0, "ascii");
head.writeUInt32LE(1, 4);
head.writeUInt32LE(rows, 8);
head.writeUInt32LE(dim, 12);
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(
  path.join(outDir, "model.bin"),
  Buffer.concat([head, Buffer.from(scales.buffer), Buffer.from(weights.buffer)])
);
fs.writeFileSync(path.join(outDir, "vocab.txt"), vocab.join("\n") + "\n");
console.log(`${name}: ${rows} tokens x ${dim} dims (of ${fullDim}) -> ${outDir}`);
