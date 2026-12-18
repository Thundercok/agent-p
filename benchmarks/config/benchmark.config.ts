import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";

export const BENCHMARK_SEED = 42;
export const ROOT_DIR = path.resolve(import.meta.dirname, "../..");
export const BENCHMARK_DIR = path.join(ROOT_DIR, "benchmarks");
export const PDF_DIR = path.join(BENCHMARK_DIR, "datasets/pdfs");
export const CACHE_DIR = path.join(BENCHMARK_DIR, "datasets/cache");
export const DATASET_MANIFEST_PATH = path.join(BENCHMARK_DIR, "datasets/manifest.json");
export const QUESTIONS_PATH = path.join(BENCHMARK_DIR, "datasets/questions.jsonl");
export const ADDENDUM_QUESTIONS_PATH = path.join(BENCHMARK_DIR, "datasets/addendum_questions.jsonl");
export const RESULTS_DIR = path.join(BENCHMARK_DIR, "results");
export const REPORTS_DIR = path.join(BENCHMARK_DIR, "reports");
export const POTION_MODEL_DIR = path.join(ROOT_DIR, "public/models/potion-base-2M");

export interface BenchmarkDocSpec {
  id: string;
  title: string;
  url: string;
  domain:
    | "technical_manual"
    | "math_textbook"
    | "math_tutorial"
    | "scientific_paper_1col"
    | "scientific_paper_2col"
    | "vietnamese_technical"
    | "policy_legal";
  structureFamiliarity: "familiar" | "unfamiliar";
  layout: "single_column" | "two_column" | "mixed";
  language: "en" | "vi" | "en-vi";
  license: string;
  sourceType: "real_external_pdf";
}

export const BENCHMARK_DOCS: BenchmarkDocSpec[] = [
  {
    id: "rfc9110_http",
    title: "RFC 9110: HTTP Semantics",
    url: "https://www.rfc-editor.org/rfc/rfc9110.pdf",
    domain: "technical_manual",
    structureFamiliarity: "unfamiliar",
    layout: "single_column",
    language: "en",
    license: "IETF Trust / Public RFC",
    sourceType: "real_external_pdf",
  },
  {
    id: "bubeck_convex_opt",
    title: "Convex Optimization: Algorithms and Complexity (Bubeck, 2015)",
    url: "https://arxiv.org/pdf/1405.4980.pdf",
    domain: "math_textbook",
    structureFamiliarity: "familiar",
    layout: "single_column",
    language: "en",
    license: "arXiv non-exclusive open access",
    sourceType: "real_external_pdf",
  },
  {
    id: "matrix_calculus",
    title: "The Matrix Calculus You Need For Deep Learning (Parr & Howard, 2018)",
    url: "https://arxiv.org/pdf/1802.01528.pdf",
    domain: "math_tutorial",
    structureFamiliarity: "familiar",
    layout: "single_column",
    language: "en",
    license: "arXiv non-exclusive open access",
    sourceType: "real_external_pdf",
  },
  {
    id: "vaswani_transformer",
    title: "Attention Is All You Need (Vaswani et al., 2017)",
    url: "https://arxiv.org/pdf/1706.03762.pdf",
    domain: "scientific_paper_1col",
    structureFamiliarity: "familiar",
    layout: "single_column",
    language: "en",
    license: "arXiv non-exclusive open access",
    sourceType: "real_external_pdf",
  },
  {
    id: "hu_lora",
    title: "LoRA: Low-Rank Adaptation of Large Language Models (Hu et al., 2021)",
    url: "https://arxiv.org/pdf/2106.09685.pdf",
    domain: "scientific_paper_1col",
    structureFamiliarity: "familiar",
    layout: "single_column",
    language: "en",
    license: "arXiv non-exclusive open access",
    sourceType: "real_external_pdf",
  },
  {
    id: "lewis_rag",
    title: "Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks (Lewis et al., 2020)",
    url: "https://arxiv.org/pdf/2005.11401.pdf",
    domain: "scientific_paper_1col",
    structureFamiliarity: "familiar",
    layout: "single_column",
    language: "en",
    license: "arXiv non-exclusive open access",
    sourceType: "real_external_pdf",
  },
  {
    id: "devlin_bert",
    title: "BERT: Pre-training of Deep Bidirectional Transformers (Devlin et al., 2018)",
    url: "https://arxiv.org/pdf/1810.04805.pdf",
    domain: "scientific_paper_2col",
    structureFamiliarity: "familiar",
    layout: "two_column",
    language: "en",
    license: "arXiv non-exclusive open access",
    sourceType: "real_external_pdf",
  },
  {
    id: "nguyen_phobert",
    title: "PhoBERT: Pre-trained language models for Vietnamese (Nguyen & Nguyen, 2020)",
    url: "https://arxiv.org/pdf/2003.00744.pdf",
    domain: "scientific_paper_2col",
    structureFamiliarity: "familiar",
    layout: "two_column",
    language: "en-vi",
    license: "arXiv non-exclusive open access",
    sourceType: "real_external_pdf",
  },
  {
    id: "vi_hoc_may",
    title: "Học máy (Wikipedia Tiếng Việt)",
    url: "https://vi.wikipedia.org/api/rest_v1/page/pdf/H%E1%BB%8Dc_m%C3%A1y",
    domain: "vietnamese_technical",
    structureFamiliarity: "unfamiliar",
    layout: "single_column",
    language: "vi",
    license: "CC BY-SA 4.0",
    sourceType: "real_external_pdf",
  },
  {
    id: "vi_csdl",
    title: "Cơ sở dữ liệu (Wikipedia Tiếng Việt)",
    url: "https://vi.wikipedia.org/api/rest_v1/page/pdf/C%C6%A1_s%E1%BB%9F_d%E1%BB%AF_li%E1%BB%87u",
    domain: "vietnamese_technical",
    structureFamiliarity: "unfamiliar",
    layout: "single_column",
    language: "vi",
    license: "CC BY-SA 4.0",
    sourceType: "real_external_pdf",
  },
  {
    id: "vi_thuat_toan",
    title: "Thuật toán (Wikipedia Tiếng Việt)",
    url: "https://vi.wikipedia.org/api/rest_v1/page/pdf/Thu%E1%BA%ADt_to%C3%A1n",
    domain: "vietnamese_technical",
    structureFamiliarity: "unfamiliar",
    layout: "single_column",
    language: "vi",
    license: "CC BY-SA 4.0",
    sourceType: "real_external_pdf",
  },
  {
    id: "un_udhr_policy",
    title: "Universal Declaration of Human Rights (United Nations Booklet)",
    url: "https://www.un.org/en/udhrbook/pdf/udhr_booklet_en_web.pdf",
    domain: "policy_legal",
    structureFamiliarity: "unfamiliar",
    layout: "single_column",
    language: "en",
    license: "United Nations Public Document",
    sourceType: "real_external_pdf",
  },
];

export interface EnvironmentRecord {
  timestampIso: string;
  seed: number;
  gitCommit: string;
  sourceTreeSha256: string;
  potionModelBinSha256: string;
  potionVocabSha256: string;
  potionTotalBytes: number;
  nodeVersion: string;
  platform: string;
  arch: string;
  cpuCount: number;
  totalMemoryMB: number;
}

export function sha256File(filePath: string): string {
  const hash = createHash("sha256");
  hash.update(readFileSync(filePath));
  return hash.digest("hex");
}

function walkFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir).sort()) {
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...walkFiles(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

export function computeSourceTreeSha256(): string {
  const files = [
    ...walkFiles(path.join(ROOT_DIR, "src/lib")),
    ...walkFiles(path.join(ROOT_DIR, "src/workers")),
  ].sort();
  const h = createHash("sha256");
  for (const f of files) {
    h.update(path.relative(ROOT_DIR, f));
    h.update("\0");
    h.update(readFileSync(f));
    h.update("\0");
  }
  return h.digest("hex");
}

export function resolveGitCommit(): string {
  try {
    return execSync("git rev-parse HEAD", { cwd: ROOT_DIR, stdio: ["ignore", "pipe", "ignore"] })
      .toString("utf8")
      .trim();
  } catch {
    return "unavailable (no .git directory in workspace snapshot)";
  }
}

export function collectEnvironmentRecord(): EnvironmentRecord {
  const binPath = path.join(POTION_MODEL_DIR, "model.bin");
  const vocabPath = path.join(POTION_MODEL_DIR, "vocab.txt");
  const binSize = existsSync(binPath) ? statSync(binPath).size : 0;
  const vocabSize = existsSync(vocabPath) ? statSync(vocabPath).size : 0;
  return {
    timestampIso: new Date().toISOString(),
    seed: BENCHMARK_SEED,
    gitCommit: resolveGitCommit(),
    sourceTreeSha256: computeSourceTreeSha256(),
    potionModelBinSha256: existsSync(binPath) ? sha256File(binPath) : "missing",
    potionVocabSha256: existsSync(vocabPath) ? sha256File(vocabPath) : "missing",
    potionTotalBytes: binSize + vocabSize,
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    cpuCount: os.cpus().length,
    totalMemoryMB: Math.round(os.totalmem() / 1e6),
  };
}
