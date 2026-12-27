# Agent P — Isolated Retrieval Intelligence Benchmark Suite

This directory contains a **completely isolated, reproducible retrieval benchmark and research harness** for Agent P. Zero production files under `src/` were modified to build or run this benchmark; every adapter calls the actual production TypeScript functions directly.

---

## 1. Directory Layout

```text
benchmarks/
├── README.md                          # Reproduction guide & methodology
├── REPOSITORY_AUDIT.md                # Phase Zero code-truth audit
├── config/
│   ├── benchmark.config.ts            # Seed (42), corpus specs, environment & SHA-256 collector
│   └── retrieval.config.ts            # Explicit ablation matrix (A0 through E)
├── adapters/
│   ├── node-register.mjs              # Isolated Node ESM hook for Vite ?url & pdfjs-dist legacy
│   ├── document.adapter.ts            # Real PDF ingestion via src/lib/pdfEngine.ts
│   ├── lexical.adapter.ts             # Isolated standard BM25 (A0) + src/lib/localPageLocator.ts
│   ├── semantic.adapter.ts            # Local on-disk Potion-base-2M via src/lib/staticEmbedder.ts
│   └── hybrid.adapter.ts              # Production TinyLmClient.searchHybrid() & Micro-Brain QA
├── datasets/
│   ├── pdfs/                          # 12 real external open-access PDFs (14.7 MB, 556 pages)
│   ├── cache/                         # SHA-256-keyed extracted IndexedPage[] JSON caches
│   ├── manifest.json                  # Exact provenance, licenses, SHA-256 hashes, page counts
│   └── questions.jsonl                # 144 verified questions across 12 docs & 15 categories
├── metrics/
│   ├── retrieval.ts                   # Page-level & Passage-level Recall@k, Precision@k, MRR, nDCG@k
│   ├── latency.ts                     # Percentiles & resource-efficiency ratios
│   └── quality.ts                     # Evidence Sufficiency, Brier Score, ECE, reliability bins
├── analysis/
│   ├── significance.ts                # Seeded bootstrap 95% CIs, paired permutation tests, macro/micro
│   └── error-analysis.ts              # 12-category automated failure-mode taxonomy
├── runners/
│   ├── inspect-corpus.ts              # Extract all 12 PDFs & regenerate datasets/manifest.json
│   ├── validate-dataset.ts            # Verify 100% page bounds & verbatim passage ground truth
│   ├── run-ablation.ts                # Full 8-config retrieval ablation + CIs + significance + errors
│   ├── run-latency.ts                 # Cold/warm latency across 15p, 72p, 194p, and 1,000p stress
│   ├── run-memory.ts                  # Heap/RSS/ArrayBuffer profiling across full lifecycle
│   └── run-addendum.ts                # All 5 Addendum studies (Sufficiency, Calibration, Generalization, Fidelity, Escalation)
├── results/                           # Machine-readable JSON & JSONL experiment outputs
└── reports/
    ├── RETRIEVAL_ABLATION.md          # Complete empirical research report
    └── OPTIMIZATION_ROADMAP.md        # Ranked, evidence-backed optimization proposals
```

---

## 2. Exact Reproduction Commands

All commands run offline once the 12 open-access PDFs are in `benchmarks/datasets/pdfs/` and use the already-bundled `public/models/potion-base-2M/` (`2.23 MB`) weights with **zero cloud inference** and **zero SmolLM2 downloads**.

```bash
# 1. Verify dataset integrity (100% page bounds & verbatim passage checks)
npm run benchmark:validate

# 2. Verify metric & statistical calculation unit tests
node --import tsx --test test/r24-benchmarkMetrics.test.ts

# 3. Run full 8-configuration retrieval ablation (saves ablation-summary.json & ablation-per-question.jsonl)
npm run benchmark:ablation

# 4. Run cold/warm latency breakdown across 15p, 72p, 194p & 1,000p tiled stress test
npm run benchmark:latency

# 5. Run heap/RSS memory profile (--expose-gc enabled)
npm run benchmark:memory

# 6. Regenerate the report's Section 2-3 tables from results/ablation-summary.json (--check only compares)
npm run benchmark:report

# 7. Run all 5 Addendum studies (Evidence Sufficiency, Calibration, Generalization, Structure Fidelity, Escalation)
npm run benchmark:addendum
```

---

## 3. Methodological Safeguards

- **Production Fidelity**: All adapters call `extractIndexedPage`, `extractPdfOutline`, `extractPdfPageLabels`, `locatePagesLocally`, `parseStaticModel`, `buildPageChunks`, `embedStatic`, `prepareSemanticQuery`, `scorePreparedMaxSim`, `TinyLmClient.searchHybrid`, `answerQuestionInstantly`, and `buildExtractiveAnswer` directly.
  - Exception fixed 2026-12-28: `B_semantic_potion` / `B2_semantic_maxsim` used to quantise the query to int8; they now use production's fp32 query × int8 passage score. `results/ablation-*` were rerun with it (2026-12-28); `latency-`, `memory-` and `addendum-summary.json` were not.
- **Extraction Cache Freshness**: `datasets/cache/*.json` records the `src/lib` + `src/workers` tree hash that extracted it; a cache written by other extraction code is re-extracted on the next run instead of being scored.
- **BM25 Cache Isolation**: Standard Okapi BM25 (`A0_bm25`) uses its own `WeakMap<IndexedPage[], IsolatedBm25Index>` so it never collides with production `src/lib/documentCorpus.ts :: bm25Buckets` (which caches by page identity without keying on tokenizer function — itself a verified finding documented in the report).
- **Determinism**: Fixed seed (`BENCHMARK_SEED = 42`), deterministic Mulberry32 PRNG for bootstrap CIs (`2,000` resamples) and two-sided paired permutation tests.
- **No Unapproved Large Downloads**: `HuggingFaceTB/SmolLM2-135M-Instruct` (`~146.7 MB`) is intentionally excluded from automatic downloads per Rule 13; all experiments evaluate the zero-download + `2.23 MB` `potion-base-2M` stack directly.
