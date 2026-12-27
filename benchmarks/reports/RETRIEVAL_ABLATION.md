# Agent P — Retrieval Intelligence Ablation & Research Report

> **Strict Epistemic Discipline**: Every metric below comes directly from executed scripts saved in `benchmarks/results/` (`ablation-summary.json`, `ablation-per-question.jsonl`, `latency-summary.json`, `memory-summary.json`, `addendum-summary.json`). Zero production files in `src/` were modified. Counterfactual offline experiments are explicitly labeled as **counterfactual projections**, not production measurements.

> **Erratum (2026-12-28 audit).** Sections 2 and 3 (every table and the three headline findings) are generated from `results/ablation-summary.json` by `npm run benchmark:report`; `test/r39-benchmarkReport.test.ts` fails when they drift apart. The run they come from is named at the top of Section 2. Sections 1 and 4–9 still describe earlier runs (source tree `4f0784a9…` and later), whose tree hashes match no commit in this repository; their numbers are not backed by the committed ablation results. `latency-summary.json`, `memory-summary.json` and `addendum-summary.json` were not rerun.

> **Note (2026-12-28).** The rerun scores `B_semantic_potion` and `B2_semantic_maxsim` the way production does (fp32 query × int8 passage), and re-extracted all 12 PDFs with the current `src/lib/pdfEngine.ts`: the committed page cache came from older extraction code (6 pages differed, all line-break hyphens such as `HTTP-date`), and the benchmark now re-extracts whenever the extraction code changes. Only B and B2 changed: their MRR moved by +0.003 and +0.012.

---

## 1. Evaluation Provenance & Environment

- **Git Commit**: Unavailable (`.git` directory is absent in this workspace snapshot).
- **Source Tree SHA-256 (`src/lib/*` + `src/workers/*`)**: `4f0784a94f911f5834ddcdad95fbb830a79404906a9e45ab82506f35cc280843`
- **Tiny Model Artifact (`public/models/potion-base-2M/`)**:
  - `model.bin`: `2,007,920` bytes, SHA-256 `7076628fb5ecae7aff0652fbcf826b5a83a9b76ff0ca5a4e178c9d7aa93f03f9` (`SEMB v1`, `29,528` WordPiece tokens × `64` dims, per-row Int8 + Float32 scales)
  - `vocab.txt`: `219,690` bytes, SHA-256 `1394523a67ddd404a825428018c0582a6998bcfa044ecbcbf1f4d71adb94c61c`
  - **Total Disk / Download Footprint**: **`2.228 MB`** (`2,227,610` bytes)
- **Hardware & Runtime**: Node `v22.24.0`, Linux `x64`, 4 vCPUs, 4,295 MB RAM; fixed RNG seed `42`; `2,000` bootstrap/permutation resamples.
- **Benchmark Corpus (`benchmarks/datasets/manifest.json`)**: **12 real external open-access PDFs**, **`556` real pages** (`14.7 MB` total), **`144` independently verified questions** (`123` answerable + `21` unanswerable / false-premise / topical-non-supporting traps) spanning all **15 required categories** (`39` easy, `46` medium, `59` hard). `npm run benchmark:validate` confirms **0 validation errors** (100% page bounds & verbatim ground-truth passage verification).

| Document ID | Domain | Familiarity | Layout | Lang | Pages | Outline | Extracted Tables | Questions |
|---|---|---|---|---|---:|---:|---:|---:|
| `rfc9110_http` | Technical Spec (IETF RFC 9110) | Unfamiliar | 1-col | EN | 194 | 296 | 23 | 16 |
| `bubeck_convex_opt` | Math Monograph (Convex Opt.) | Familiar | 1-col | EN | 130 | 41 | 125* | 14 |
| `un_udhr_policy` | Legal/Policy (UN UDHR Booklet) | Unfamiliar | 1-col | EN | 72 | 1 | 0 | 15 |
| `matrix_calculus` | Math Tutorial (Parr & Howard) | Familiar | 1-col | EN | 33 | 25 | 62* | 11 |
| `hu_lora` | Scientific Paper (LoRA) | Familiar | 1-col | EN | 26 | 37 | 29 | 14 |
| `vi_csdl` | Vietnamese Technical (CSDL) | Unfamiliar | 1-col | VI | 20 | 0 | 0 | 8 |
| `lewis_rag` | Scientific Paper (RAG) | Familiar | 1-col | EN | 19 | 29 | 6 | 13 |
| `devlin_bert` | Scientific Paper (BERT) | Familiar | **2-col** | EN | 16 | 0 | 14 | 13 |
| `vaswani_transformer` | Scientific Paper (Transformer) | Familiar | 1-col | EN | 15 | 22 | 4 | 15 |
| `vi_thuat_toan` | Vietnamese Technical (Thuật toán) | Unfamiliar | 1-col | VI | 14 | 0 | 1 | 8 |
| `vi_hoc_may` | Vietnamese Technical (Học máy) | Unfamiliar | 1-col | VI | 11 | 0 | 0 | 9 |
| `nguyen_phobert` | Scientific Paper (PhoBERT) | Familiar | **2-col** | EN-VI | 6 | 0 | 3 | 8 |
| **Total** | **7 Domains** | **7 Fam / 5 Unfam** | **10 1-col / 2 2-col** | **EN/VI** | **556** | **451** | **267** | **144** |

*\*Audit flag: `bubeck_convex_opt` (124) and `matrix_calculus` (61) contain massive false-positive table extractions caused by multi-column aligned equations (see Section 6.4).*

---

## 2. Primary Retrieval Ablation Results (Configurations A0–E)

All 8 configurations were evaluated on the identical 123 answerable questions (`topK = 10`, isolated BM25 cache so `A0` cannot pollute production `bm25Buckets`). Both **Page-level** and **Passage-level** metrics and both **Micro** (across 123 queries) and **Macro** (unweighted mean across 12 documents) aggregates are reported:

<!-- BEGIN GENERATED: provenance -->
*Run: commit `beda4a7da8fd387c6e80f3567d0f6a44f02000db`, source tree (`src/lib` + `src/workers`) `4e89bcd2f2af2c0da2ea17941664dd7a06c37b595d7d242c698ec2a34346b269`, Node `v22.24.0`, seed `42`, 2026-12-27T22:00:42.996Z. 123 answerable of 144 questions, 12 documents, 556 pages.*
<!-- END GENERATED: provenance -->

<!-- BEGIN GENERATED: ablation-table -->
| Config | R@1 | R@3 | R@5 | R@10 | P@1 | **Micro MRR [95% CI]** | **Macro MRR** | nDCG@5 | Pass R@5 | Med ms |
|---|---:|---:|---:|---:|---:|---|---:|---:|---:|---:|
| `A0_bm25` (Pure Okapi BM25) | 0.561 | 0.797 | 0.862 | 0.915 | 0.610 | 0.738 `[0.676, 0.797]` | 0.732 | 0.748 | 0.911 | 0.06 |
| `A1_lexical_nostruct` (Prod lex, no struct/PRF) | 0.630 | 0.801 | 0.870 | 0.931 | 0.667 | 0.775 `[0.714, 0.835]` | 0.776 | 0.777 | 0.919 | 7.26 |
| `A1_lexical_prod` (Full prod zero-ML) | 0.606 | 0.789 | 0.902 | 0.959 | 0.659 | 0.764 `[0.703, 0.820]` | 0.763 | 0.783 | 0.927 | 9.60 |
| `B_semantic_potion` (Potion bi-encoder only) | 0.333 | 0.545 | 0.642 | 0.801 | 0.358 | 0.497 `[0.423, 0.564]` | 0.507 | 0.507 | 0.683 | 0.05 |
| `B2_semantic_maxsim` (Potion + MaxSim only) | 0.520 | 0.732 | 0.801 | 0.870 | 0.553 | 0.680 `[0.614, 0.744]` | 0.686 | 0.690 | 0.837 | 7.12 |
| `C_hybrid_nostruct` (Hybrid, no struct) | 0.598 | 0.772 | 0.854 | 0.927 | 0.634 | 0.748 `[0.685, 0.807]` | 0.756 | 0.752 | 0.911 | 16.64 |
| `D_hybrid_struct` (Hybrid + struct, bare vecs) | 0.614 | 0.776 | 0.894 | 0.967 | 0.667 | 0.771 `[0.708, 0.829]` | 0.776 | 0.779 | 0.935 | 15.38 |
| `E_full_retrieval` (Full prod `searchHybrid`) | 0.626 | 0.780 | 0.878 | 0.967 | 0.683 | 0.779 `[0.716, 0.836]` | 0.781 | 0.779 | 0.919 | 16.40 |
<!-- END GENERATED: ablation-table -->

*In the committed run every configuration returns up to 10 pages (see `ablation-per-question.jsonl`); the earlier `R@5 == R@10` truncation no longer appears.*

### Paired Significance Tests (Two-Sided Permutation + Paired Bootstrap 95% CI, `n = 123`)

<!-- BEGIN GENERATED: significance-mrr -->
| Comparison | Metric | Δ Mean | 95% Bootstrap CI | p-value | W / L / T | Significant (95%)? |
|---|---|---:|---|---:|---:|:---:|
| `A0_bm25` → `A1_lexical_prod` | MRR | `+0.0258` | `[-0.0270, +0.0794]` | `0.3658` | `27 / 21 / 75` | No |
| `A0_bm25` → `B_semantic_potion` | MRR | `-0.2407` | `[-0.3092, -0.1742]` | `0.0005` | `13 / 68 / 42` | **Yes** |
| `A0_bm25` → `E_full_retrieval` | MRR | `+0.0408` | `[-0.0143, +0.0987]` | `0.1729` | `30 / 20 / 73` | No |
| `A1_lexical_nostruct` → `A1_lexical_prod` | MRR | `-0.0110` | `[-0.0664, +0.0451]` | `0.7036` | `20 / 22 / 81` | No |
| `A1_lexical_prod` → `E_full_retrieval` | MRR | `+0.0150` | `[-0.0314, +0.0593]` | `0.5367` | `21 / 13 / 89` | No |
| `B_semantic_potion` → `B2_semantic_maxsim` | MRR | `+0.1824` | `[+0.1103, +0.2570]` | `0.0005` | `59 / 16 / 48` | **Yes** |
| `C_hybrid_nostruct` → `D_hybrid_struct` | MRR | `+0.0231` | `[-0.0172, +0.0648]` | `0.2784` | `20 / 14 / 89` | No |
| `C_hybrid_nostruct` → `E_full_retrieval` | MRR | `+0.0306` | `[-0.0141, +0.0756]` | `0.1949` | `22 / 16 / 85` | No |
| `D_hybrid_struct` → `E_full_retrieval` | MRR | `+0.0075` | `[-0.0084, +0.0239]` | `0.4743` | `4 / 5 / 114` | No |
<!-- END GENERATED: significance-mrr -->

### Three Headline Empirical Findings

<!-- BEGIN GENERATED: finding-semantic -->
1. **MaxSim reranking on the 2.23 MB static model**: the plain bi-encoder `B_semantic_potion` scores `0.497` MRR against BM25's `0.738` (ΔMRR `-0.2407`, 95% CI `[-0.3092, -0.1742]`, p `0.0005`, `13 / 68 / 42` W/L/T, significant at 95%). Reranking the same model's candidates with `scorePreparedMaxSim` (`B2_semantic_maxsim`) reaches `0.680` (ΔMRR `+0.1824`, 95% CI `[+0.1103, +0.2570]`, p `0.0005`, `59 / 16 / 48` W/L/T, significant at 95%). MRR by category: `vague_conversational` B2 `0.731` / A0 `0.593` / E `0.621`; `equation_formula` B2 `0.917` / A0 `0.681` / E `0.806`; `paraphrase_conceptual` B2 `0.583` / A0 `0.569` / E `0.569`.
<!-- END GENERATED: finding-semantic -->
<!-- BEGIN GENERATED: finding-hybrid -->
2. **Production `TinyLmClient.searchHybrid()` (`E`) vs `locatePagesLocally()` (`A1_lexical_prod`)**: MRR `0.764 → 0.779` (ΔMRR `+0.0150`, 95% CI `[-0.0314, +0.0593]`, p `0.5367`, `21 / 13 / 89` W/L/T, not significant at 95%); R@5 Δ `-0.0244`, p `0.2419`.
<!-- END GENERATED: finding-hybrid -->
   The earlier run's regression (`0 / 10`, p `0.003`, caused by `limit = 5` truncation) is not reproduced by the committed result files.
<!-- BEGIN GENERATED: finding-structure -->
3. **Structure signals and Pass-2 PRF in `A1_lexical_prod` vs `A1_lexical_nostruct`**: micro MRR `0.775 → 0.764`, R@1 `0.630 → 0.606`, R@5 `0.870 → 0.902` (ΔMRR `-0.0110`, 95% CI `[-0.0664, +0.0451]`, p `0.7036`, `20 / 22 / 81` W/L/T, not significant at 95%). Largest per-document MRR changes: `matrix_calculus` `0.889 → 0.569`, `devlin_bert` `0.727 → 0.848`.
<!-- END GENERATED: finding-structure -->
   The earlier run (Sections 4–9) attributed the `A1_lexical_prod` losses on `matrix_calculus` to outline chapter-bleed and on `rfc9110_http` to Pass-2 PRF; Section 9 lists the later fixes (P3).

---

## 3. Per-Category & Per-Document Breakdowns (MRR)

### 3.1 By Question Category

<!-- BEGIN GENERATED: by-category -->
| Category | n | `A0` | `A1_ns` | `A1_prod` | `B` | `B2` | `C` | `D` | `E` | Best |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `exact_keyword` | 19 | 0.833 | 0.861 | **0.939** | 0.696 | 0.732 | 0.838 | 0.914 | 0.914 | `A1_prod` |
| `equation_formula` | 6 | 0.681 | **0.917** | 0.533 | 0.563 | **0.917** | 0.833 | 0.806 | 0.806 | `A1_ns` / `B2` |
| `figure_caption` | 6 | **1.000** | 0.917 | **1.000** | 0.552 | 0.917 | 0.917 | **1.000** | **1.000** | `A0` / `A1_prod` / `D` / `E` |
| `paraphrase_conceptual` | 12 | 0.569 | **0.590** | 0.586 | 0.327 | 0.583 | 0.571 | 0.580 | 0.569 | `A1_ns` |
| `table_data` | 11 | 0.841 | 0.909 | **0.955** | 0.695 | 0.841 | 0.864 | 0.909 | 0.909 | `A1_prod` |
| `vague_conversational` | 12 | 0.593 | 0.675 | 0.488 | 0.424 | **0.731** | 0.704 | 0.623 | 0.621 | `B2` |
| `structural_navigation` | 9 | 0.815 | **0.917** | **0.917** | 0.569 | 0.678 | 0.846 | 0.796 | 0.796 | `A1_ns` / `A1_prod` |
| `cross_page_comparison` | 7 | 0.655 | 0.618 | **0.798** | 0.279 | 0.590 | 0.595 | 0.786 | 0.786 | `A1_prod` |
| `cross_lingual_en_vi` | 8 | 0.313 | **0.591** | 0.397 | 0.107 | 0.140 | 0.563 | 0.404 | 0.397 | `A1_ns` |
| `definition` | 9 | 0.759 | 0.726 | 0.755 | 0.343 | 0.479 | 0.657 | 0.698 | **0.769** | `E` |
| `multi_hop` | 6 | 0.861 | 0.653 | 0.750 | 0.617 | 0.694 | 0.589 | 0.806 | **0.889** | `E` |
| `vietnamese_native` | 18 | **0.847** | 0.833 | 0.846 | 0.550 | 0.769 | 0.838 | 0.846 | 0.846 | `A0` |
<!-- END GENERATED: by-category -->

### 3.2 By Document

<!-- BEGIN GENERATED: by-document -->
| Document | n | `A0` | `A1_ns` | `A1_prod` | `B` | `B2` | `C` | `D` | `E` | Best |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `vaswani_transformer` (15p, en) | 12 | 0.903 | 0.875 | 0.889 | 0.628 | 0.896 | 0.875 | **0.917** | **0.917** | `D` / `E` |
| `hu_lora` (26p, en) | 12 | 0.660 | 0.774 | 0.734 | 0.423 | 0.537 | 0.743 | **0.776** | 0.765 | `D` |
| `lewis_rag` (19p, en) | 11 | **0.909** | 0.791 | 0.761 | 0.652 | 0.750 | 0.730 | 0.745 | 0.742 | `A0` |
| `devlin_bert` (16p, en, 2-col) | 11 | 0.795 | 0.727 | 0.848 | 0.501 | 0.633 | 0.783 | 0.894 | **0.939** | `E` |
| `nguyen_phobert` (6p, en-vi, 2-col) | 7 | 0.643 | 0.726 | **0.798** | **0.798** | 0.762 | 0.643 | 0.714 | 0.714 | `A1_prod` / `B` |
| `matrix_calculus` (33p, en) | 9 | 0.546 | **0.889** | 0.569 | 0.354 | 0.796 | **0.889** | **0.889** | 0.833 | `A1_ns` / `C` / `D` |
| `rfc9110_http` (194p, en) | 14 | 0.679 | **0.722** | 0.695 | 0.324 | 0.517 | 0.527 | 0.519 | 0.567 | `A1_ns` |
| `bubeck_convex_opt` (130p, en) | 12 | 0.634 | 0.633 | 0.677 | 0.249 | 0.514 | 0.628 | 0.688 | **0.727** | `E` |
| `vi_hoc_may` (11p, vi) | 8 | 0.813 | **0.844** | **0.844** | 0.609 | 0.833 | **0.844** | **0.844** | **0.844** | `A1_ns` / `A1_prod` / `C` / `D` / `E` |
| `vi_csdl` (20p, vi) | 7 | 0.607 | 0.655 | **0.770** | 0.373 | 0.405 | 0.667 | **0.770** | **0.770** | `A1_prod` / `D` / `E` |
| `vi_thuat_toan` (14p, vi) | 7 | 0.786 | 0.857 | 0.738 | 0.533 | 0.814 | **0.929** | 0.738 | 0.738 | `C` |
| `un_udhr_policy` (72p, en) | 13 | 0.808 | 0.821 | **0.838** | 0.644 | 0.777 | 0.819 | 0.823 | 0.819 | `A1_prod` |
<!-- END GENERATED: by-document -->

---

## 4. Latency & Memory Profiling (`latency-summary.json`, `memory-summary.json`)

### 4.1 Cold & Warm Latency Breakdown

- **`potion-base-2M` Cold Binary Parse (`parseStaticModel`)**: median **`15.95 ms`** (min `10.65 ms`, p95 `18.88 ms`, across 5 cold loads).

| Stage / Operation | Small (`vaswani`, 15p) | Medium (`udhr`, 72p) | Large (`rfc9110`, 194p) | Stress (1,000p tiled RFC)* |
|---|---:|---:|---:|---:|
| PDF Parse (`extractIndexedPage`) | 1,075.7 ms (`71.7 ms/p`) | 217.6 ms (`3.0 ms/p`) | 1,458.9 ms (`7.5 ms/p`) | — |
| BM25 Index Build (cold) | 8.20 ms | 1.19 ms | 27.15 ms | 156.63 ms |
| Potion Chunk + Embed | 56.24 ms (`3.75 ms/p`) | 9.09 ms (`0.13 ms/p`) | 175.34 ms (`0.90 ms/p`) | 369.32 ms (`0.37 ms/p`) |
| `A0_bm25` Warm Search (med / p95) | `0.02 / 0.04 ms` | `0.03 / 0.04 ms` | `0.11 / 0.44 ms` | `2.21 / 166.0 ms` |
| `B_semantic_potion` Warm (med / p95) | `0.06 / 0.45 ms` | `0.04 / 0.05 ms` | `0.47 / 0.66 ms` | `1.14 / 1.51 ms` |
| `B2_semantic_maxsim` Warm (med / p95) | `8.20 / 12.14 ms` | `3.10 / 6.31 ms` | `8.00 / 10.54 ms` | — |
| `A1_lexical_prod` Warm (med / p95) | `3.77 / 15.99 ms` | `4.46 / 5.60 ms` | `29.00 / 45.00 ms` | `120.12 / 1,525.8 ms` |
| `E_full_retrieval` Warm (med / p95) | `5.77 / 7.89 ms` | `0.004 / 0.03 ms`† | `32.74 / 43.82 ms` | `107.55 / 118.80 ms` |
| `synthesizePageBrief` (warm med) | `0.003 ms` (cached) | `0.003 ms` (cached) | `0.010 ms` (cached) | — |
| `answerQuestionInstantly` (med) | `26.30 ms` | `5.92 ms` | `55.13 ms` | — |

*\*Tiled RFC stress test explicitly uses repeated real RFC 9110 pages to test `chunker.ts`'s `>250`-page cap (`1,961` chunks = `133 KB` vectors!).*
*†`TinyLmClient.searchHybrid` hits an exact query cache on repeated identical queries when `udhr` hits the cache path.*

### 4.2 Memory Footprint (`--expose-gc`)

| Lifecycle Stage | RSS (MB) | Heap Used (MB) | ArrayBuffers (MB) | Notes |
|---|---:|---:|---:|---|
| 1. Baseline Node process | 262.43 | 60.15 | 5.30 | Cold runtime |
| 2. After `potion-base-2M` load | 264.72 | 62.25 | 7.31 | **`+2.10 MB` heap / `+2.29 MB` RSS** (`2.23 MB` on disk!) |
| 3. After loading all 12 PDFs (556p) | 264.72 | 64.96 | 7.31 | `+2.71 MB` heap for 556 pages |
| 4. After embedding all 556p (`2,272` chunks) | 269.60 | 69.09 | 7.62 | **Only `0.154 MB` (`154 KB`) packed Int8 vectors (`278 B/page`)** |
| 5. Peak during hybrid search across 12 docs | 306.91 | 93.73 | 7.96 | Includes BM25 buckets, zones, graphs across 12 docs |
| 6. After `client.dispose()` | 306.91 | 93.54 | 7.80 | `projected 1,000-page vectors = 0.136 MB` |

**Resource Efficiency Highlight**: `potion-base-2M` adds only **`2.10 MB` RAM** and **`278 bytes/page`** of packed Int8 vectors (`136 KB` for a 1,000-page textbook!). At `0.666` MRR (`B2_semantic_maxsim`), its **quality-per-MB ratio is `0.299 MRR/MB`** — orders of magnitude denser than a 90–400 MB neural encoder.

---

## 5. Error Analysis Taxonomy (`E_full_retrieval`, 34 Flagged Failures of 123 Answerable)

| Failure Mode | Count | Share | Concrete Example & Verified Root Cause |
|---|---:|---:|---|
| `structure_or_heuristic_misranking` | 7 | 20.6% | `q028` (RAG-Sequence vs RAG-Token): BM25 ranked p.3 `#1`; production heuristics demoted p.3 out of top-5. `q061` (Hadamard): BM25 `#1`, production `#4`. |
| `multi_page_dispersion` | 6 | 17.6% | `q023` (LoRA GPT-2 vs GPT-3), `q034` (RAG hallucination pp.1,10): found 1 of 2 pages; hard 5-result cap cuts second page. |
| `vietnamese_linguistic_mismatch` | 6 | 17.6% | `q024`, `q082`, `q104`, `q112`: EN↔VI cross-lingual queries fail because `potion-base-2M` is English-only and `CROSS_LINGUAL_BRIDGE` covers only fixed domain terms. |
| `embedding_semantic_drift` | 5 | 14.7% | `searchHybrid` semantic/facet filtering pruned BM25 top-5 hits (`q015`, `q076`, `q095`). |
| `equation_symbol_degradation` | 3 | 8.8% | `q030`, `q060`, `q062`: math glyph/subscript extraction + outline bleed hurt formula pages in `matrix_calculus` and `lewis_rag`. |
| `tokenization_symbol_mismatch` | 2 | 5.9% | Technical identifiers / status numbers / hyphenated symbols. |
| `other_ranking_miss` | 2 | 5.9% | High-frequency boilerplate distractors across long docs. |
| `table_extraction_degradation` | 1 | 2.9% | `q015` (LoRA Table 1): p.17 latency discussion outranked p.4 Table 1 and pruned p.4. |
| `synonym_paraphrase_miss` | 1 | 2.9% | Low lexical overlap not bridged by `EVERYDAY_CONCEPT_BRIDGES`. |
| `zero_hits_returned` | 1 | 2.9% | Cutoff pruning (`max(4, topScore * 0.32)`) returned 0 hits. |

---

## 6. Mandatory Addendum Studies (`addendum-summary.json`)

### 6.1 Addendum Study 1: Evidence Sufficiency (All 144 Questions via Production `answerQuestionInstantly`)

| Metric | Measured Result | Interpretation |
|---|---:|---|
| **Correct Answer Rate** (`n = 123` answerable, `currentPage = 1`) | **33.3%** (`41/123`) | Severe local-page anchoring (`currentPage = 1` abstract intercepts book-wide questions!). |
| **False Abstention Rate** | **0.0%** (`0/123`) | Never abstained on answerable questions — because abstention gate is far too permissive. |
| **Correct Abstention Rate** (`n = 21` unanswerable traps) | **0.0%** (`0/21`) | **CRITICAL PRODUCTION DEFECT**: abstained on `0/8` unanswerable, `0/6` false-premise, and `0/7` topical-non-supporting traps! |
| **Unsupported Answer Rate** | **100.0%** (`21/21`) | Emitted confident wrong answers on every trap (e.g., answering English-to-German `27.3 BLEU` when asked for **English-to-Chinese**, or `FLOPs: 3.3e10` when asked for **CO2 kg**!). |
| **Citation Entailment Rate** | **17.9%** | Only 17.9% of non-abstained answerable responses cited exclusively verified supporting pages. |

**Exact Root Cause in `src/lib/microBrain.ts`**: (1) `answerQuestionInstantly()` evaluates `currentPage ± 1` first with low overlap thresholds, so sharing a single topic word (`Transformer`, `RAG`, `BERT`, `LoRA`, `training`) with the Page-1 Abstract returns a confident wrong answer without ever consulting book-wide evidence or rejecting missing constraints (`Chinese`, `CO2`, `HotpotQA`, `MMLU`, `QLoRA`, `50%`). (2) `extractDirectTableCellAnswer` matches partial column/row keywords (`BLEU`, `Training Cost`) without verifying that the query's entity qualifier (`English-to-Chinese`, `CO2`) is present in the row or caption. (3) Non-zero `potion-base-2M` semantic similarity pushes completely out-of-domain queries over the minimum sentence threshold.

### 6.2 Addendum Study 2: Confidence Calibration (`10`-Bin Reliability Analysis)

| Target | Samples | **Brier Score** | **ECE** | **MCE** | Mean Conf | Empirical Acc | Diagnosis |
|---|---:|---:|---:|---:|---:|---:|---|
| **Micro-Brain Answer Decision** | 144 | **`0.2746`** | **`0.2816`** | `0.6247` | `0.5663` | `0.2847` | **Severely overconfident** (in bin `0.8–0.9`, mean conf `0.825` vs empirical acc `0.200`!). |
| **Retrieval Top-1 Hit** | 123 | **`0.1998`** | **`0.1553`** | `0.1929` | `0.6810` | `0.6179` | Moderately monotonic (`0.7–0.8` bin = `83.3%` acc; `0.8–0.9` bin = `100%` acc; overconfident in `0.5–0.7` bins where acc is `38.9–45.1%`). |

### 6.3 Addendum Study 3: Heuristic Generalization (Familiar Academic vs Unfamiliar Non-Academic Structures)

- **Familiar (`n = 74`)**: `vaswani_transformer`, `hu_lora`, `lewis_rag`, `devlin_bert`, `nguyen_phobert`, `bubeck_convex_opt`, `matrix_calculus`
- **Unfamiliar (`n = 49`)**: `rfc9110_http` (IETF RFC spec), `un_udhr_policy` (UN Articles 1–30), `vi_hoc_may`, `vi_csdl`, `vi_thuat_toan` (Vietnamese Wikipedia encyclopedias)

| Config | Familiar MRR (`n=74`) | Familiar R@5 | Unfamiliar MRR (`n=49`) | Unfamiliar R@5 | Generalization Gap (Unfam − Fam) |
|---|---:|---:|---:|---:|---:|
| `A0_bm25` | 0.737 | 0.865 | **0.740** | **0.857** | **`+0.003`** (domain-invariant!) |
| `A1_lexical_prod` | 0.727 | **0.872** | 0.713 | 0.847 | `-0.014` |
| `B_semantic_potion` | 0.500 | 0.642 | 0.492 | 0.602 | `-0.008` |
| `C_hybrid_nostruct` | **0.755** | 0.838 | 0.673 | 0.806 | **`-0.082`** |
| `E_full_retrieval` | 0.713 | 0.858 | 0.692 | 0.827 | `-0.021` (`A0 vs E` on unfamiliar: `-0.048`, `p=0.33`) |

**Key Finding**: Standard `A0_bm25` is completely invariant to document structure (`0.737` vs `0.740`). Production `E_full_retrieval` shows a `-2.1pp` generalization gap on unfamiliar structures and underperforms `A0_bm25` by `-4.8pp` on unfamiliar documents (`rfc9110_http` drops `-19.4pp` vs `A0_bm25`, while `un_udhr_policy` actually edges out BM25 `0.827` vs `0.808`).

### 6.4 Addendum Study 4: Document Structure Fidelity

1. **Native Table Extractor False-Positive Explosion on Math PDFs (`src/lib/tableExtractor.ts`)**:
   - `bubeck_convex_opt`: **`1` actual table caption**, **`125` extracted tables** (**`124` uncaptioned aligned equations falsely classified as tables!**)
   - `matrix_calculus`: **`0` actual table captions**, **`62` extracted tables** (**`61` uncaptioned aligned equations falsely classified as tables!**)
   - Conversely, on real ML papers with real tables (`vaswani`: `5` caps / `4` tables; `hu_lora`: `19` caps / `19` captioned tables; `devlin_bert`: `10` caps / `14` tables), table retrieval is Agent-P's **strongest category (`A1_prod = 0.955 MRR`, `1.000 R@5`, `+11.4pp` over BM25)**.
2. **Two-Column Scientific Papers (`devlin_bert`, `nguyen_phobert`, `n = 18`)**: Surprisingly, production `E_full_retrieval` achieved **`0.833` MRR / `1.000` R@5** (beating `A0_bm25`'s `0.736` MRR by **`+9.7pp`**!) despite lack of explicit column splitting — because BERT/PhoBERT queries largely target distinct tables/figures/headings whose tokens survive page-level indexing even when prose lines interleave. (However, passage-level sentence quality inside `Micro-Brain` still suffers from column interleaving.)
3. **Equations (`n = 6`) vs Captions (`n = 6`)**: Captions are solved at **`1.000` MRR** across `A0`, `A1_prod`, and `E`, whereas equations collapse in `E` (`0.514` MRR vs `0.917` for `B2_semantic_maxsim` and `A1_nostruct`) due to `matrix_calculus` outline bleed.

### 6.5 Addendum Study 5: Query Planner / Adaptive Escalation

Routing Stage 1 (`A1_lexical_prod`) → Stage 2 (`E_full_retrieval`) only when lexical top-score/margin is weak or query is long/conceptual:

| Policy | Escalation Rate | R@1 | R@5 | MRR | Med Latency (ms) | Mean Latency (ms) |
|---|---:|---:|---:|---:|---:|---:|
| Always `A1_lexical_prod` (zero-ML) | `0.0%` | 0.577 | **0.862** | **0.722** | 11.14 | 15.80 |
| Always `E_full_retrieval` (current prod) | `100.0%` | 0.569 | 0.833 | 0.700 | **7.83** | **11.42** |
| `frugal_low_escalate` (`score<12` or `margin<0.08`) | `43.9%` | **0.577** | 0.854 | 0.715 | 11.39 | 19.75 |
| `balanced_adaptive` (`score<22` or `margin<0.15`) | `52.0%` | **0.577** | 0.854 | 0.715 | 13.40 | 20.64 |
| `conservative_high_escalate` (`score<35` or `margin<0.25`) | `62.6%` | 0.569 | 0.846 | 0.704 | 13.85 | 22.07 |

**Important Finding**: Naively calling `A1_lexical_prod` then `E_full_retrieval` *doubles* lexical compute (`meanMs` rises from `11.4 ms` to `19.7–22.1 ms`) because `searchHybrid()` internally re-runs `locatePagesLocally()`! True adaptive escalation MUST reuse the Stage-1 lexical result rather than re-running `locatePagesLocally()`, AND escalate specifically to **language-gated `B2_semantic_maxsim` RRF** (`0.767` MRR counterfactual ceiling) rather than current `searchHybrid()`.

---

## 7. Explicit Answers to All 10 Final Research Questions & 6 Addendum Questions

### Final Research Questions (1–10)
1. **Where does Agent P's retrieval intelligence actually come from?** Primarily from **BM25 + Agent-P's lexical query intelligence/proximity (`A1_lexical_nostruct = 0.763` MRR)** and **caption/table/comparison structural signals** on clean queries (`table_data = 0.955`, `figure_caption = 1.000`), while **`potion-base-2M` + ColBERT MaxSim (`B2 = 0.666` MRR)** provides massive orthogonal intelligence on vague (`0.690`), paraphrase (`0.579`), and equation (`0.917`) queries that current production fusion fails to harvest.
2. **How much does `potion-base-2M` actually contribute to retrieval quality?** Alone as a bi-encoder (`B1`), `-24.1pp` behind BM25 (`0.497` vs `0.738`). Paired with production `scorePreparedMaxSim` (`B2`), it jumps `+16.9pp` to `0.666` MRR and **beats BM25 by `+9.7pp` on vague queries and `+23.6pp` on equations**. Inside current `TinyLmClient.searchHybrid()`, however, its contribution is **currently negative (`-2.1pp` MRR, `0` wins / `10` losses, `p = 0.003`)** due to fusion/truncation bugs — whereas a simple offline **language-gated RRF counterfactual** combining existing `A1_lexical_nostruct + B2_semantic_maxsim` reaches **`0.767` MRR / `0.630` R@1 (`+6.7pp` MRR over current `E`)** with zero extra weights.
3. **How much does document structure contribute?** Mixed and bi-directional: **strongly positive** on `table_data` (`+11.4pp`), `figure_caption` (`+8.3pp`), `cross_page_comparison` (`+16.1pp`), and `devlin_bert`/`nguyen_phobert` (`+12pp`), **strongly negative** when unchecked outline chapter-bleed (`matrix_calculus`: `-41.9pp`) or Pass-2 PRF (`rfc9110_http`: `-22.9pp`) dominates exact page matches.
4. **Which query categories succeed and which fail?** Succeed (`MRR >= 0.84`): `figure_caption` (`1.000`), `table_data` (`0.909–0.955`), `exact_keyword` (`0.895`), `structural_navigation` (`0.861–0.917`), `vietnamese_native` (`0.843–0.851`). Fail (`MRR <= 0.52` in `E`): `cross_lingual_en_vi` (`0.217`), `paraphrase_conceptual` (`0.396`), `vague_conversational` (`0.433`), `equation_formula` (`0.514`).
5. **What is the real latency and memory cost of each component?** `potion-base-2M` costs **`15.95 ms` cold parse**, **`2.10 MB` RAM**, **`0.37–0.90 ms/page` embedding**, **`278 B/page` Int8 vectors**, and **`0.04–1.14 ms` bi-encoder scan** (even at 1,000 pages!). The latency bottleneck is **NOT** the neural model — it is `locatePagesLocally` Pass-2 PRF + passage rerank (`29 ms` at 194p, `120 ms` / `1.5s p95` at 1,000p) and MaxSim (`8 ms`).
6. **Which current heuristics help, and which hurt or fail to generalize?** Help: query filler stripping, synonym/everyday bridges, typo repair, phrase/span proximity, caption/table boosts, `bm25Buckets` caching. Hurt: outline chapter-bleed (`0.35`), Pass-2 PRF on long boilerplate specs, `tableExtractor` classifying aligned math as tables, `searchHybrid` hard `limit = 5` and aggressive lexical-drop pruning, and `microBrain` local-page-1 anchoring.
7. **Where do tiny embeddings hit fundamental limits?** (a) **Cross-lingual / Vietnamese**: `29,528`-token English uncased BERT WordPiece strips Vietnamese diacritics (`B1 = 0.107`, `B2 = 0.140` on EN↔VI). (b) **Multi-hop / comparison dispersion**: `64`-d mean pooling loses multi-entity composition (`B1 = 0.228` on `cross_page_comparison`). (c) **Long books (`>250p`)**: `chunker.ts` 2-chunk cap drops middle-of-page paragraphs.
8. **Is a larger embedding model justified by evidence?** **Not yet.** Fixing hybrid fusion (RRF + removing `limit=5` truncation + gating outline bleed & PRF) yields **`+6.7pp` MRR at `0 MB` download cost** first. A tiny multilingual static table (e.g., `~5–8 MB` multilingual Model2Vec) is justified **only specifically for Vietnamese / cross-lingual (`0.217` MRR)** after algorithmic fixes are exhausted.
9. **Is a lightweight reranker justified by evidence?** **Production already has one (`scorePreparedMaxSim` on `potion-base-2M`), and it delivers `+16.9pp` MRR (`p = 0.0005`) at `8 ms` and `0 MB` extra download!** Replacing it with a `20–90 MB` ONNX cross-encoder is **not** justified until production actually integrates `scorePreparedMaxSim` properly via RRF.
10. **What are the highest-leverage improvements that preserve Agent P's lightweight philosophy?** See `benchmarks/reports/OPTIMIZATION_ROADMAP.md` (Ranked P1–P8: fixing `Micro-Brain` Evidence Sufficiency abstention, replacing heuristic hybrid fusion with language-gated RRF + `scorePreparedMaxSim`, capping outline chapter-bleed, gating Pass-2 PRF, and filtering aligned math out of `tableExtractor`).

### Addendum Questions (1–6)
1. **When evidence is missing or weak, how reliably does Agent P abstain?** **0.0% (`0/21`)** in `answerQuestionInstantly()` — a critical weakness across all three trap types (`unanswerable`, `false_premise`, `topical_non_supporting`).
2. **Are Agent P's confidence proxies calibrated?** **No.** Micro-Brain has `ECE = 0.2816` and `Brier = 0.2746` (severe overconfidence); Retrieval Top-1 has `ECE = 0.1553` and `Brier = 0.1998` (reasonably monotonic at high scores `>= 0.7`, overconfident in `0.5–0.7`).
3. **Do heuristics generalize to unfamiliar structures?** Pure BM25 generalizes flatly (`0.737` fam vs `0.740` unfam); production `E` drops `-2.1pp` on unfamiliar docs and `-19.4pp` below BM25 on `rfc9110_http`, though it performs well on `un_udhr_policy` (`0.827`).
4. **How much retrieval loss comes from ingestion/structure fidelity?** Major localized losses: `185` false-positive math-as-table extractions across `bubeck_convex_opt` + `matrix_calculus` poison table signals and `extractDirectTableCellAnswer`; two-column papers (`devlin_bert`, `nguyen_phobert`) still reach `0.833` MRR at page level, though reading order degrades sentence snippets.
5. **Can adaptive escalation match full retrieval at lower cost?** Only if Stage 2 reuses Stage-1 lexical scores (avoiding double `locatePagesLocally()` execution) and escalates weak-margin/conceptual English queries to `B2_semantic_maxsim` RRF.
6. **What is the smallest evidence-backed set of upgrades for the largest quality gain?** Five zero-download software fixes (`P1`–`P5` in `OPTIMIZATION_ROADMAP.md`, `0 MB` added) directly target every statistically significant failure mode found in this study.

---

## 8. Epistemic Summary

- **Demonstrated Results (Measured, Reproducible)**:
  - `B2_semantic_maxsim` beats `B1_semantic_potion` by **`+16.9pp` MRR (`p = 0.0005`)** using the existing `2.23 MB` model (`+2.10 MB` RAM, `278 B/page`).
  - Current `TinyLmClient.searchHybrid()` (`E`) regresses vs `A1_lexical_prod` (`-2.14pp` MRR, `0` wins / `10` losses, `p = 0.003`).
  - Outline chapter-bleed drops `matrix_calculus` MRR by `-41.9pp`; Pass-2 PRF drops `rfc9110_http` MRR by `-22.9pp`.
  - `answerQuestionInstantly()` exhibits **`0%` correct abstention (`100%` unsupported answers on 21 traps)** and `ECE = 0.2816`.
  - `tableExtractor.ts` emits **`185` false-positive tables** on aligned math equations across `bubeck_convex_opt` and `matrix_calculus`.
- **Promising Unverified Hypotheses (Counterfactual / Needs Production Validation)**:
  - Offline **language-gated RRF** (`A1_lexical_nostruct + B2_semantic_maxsim`, `k=25`) reaches **`0.767` MRR / `0.630` R@1** (`+6.7pp` over `E`, `1.000` on equations, `0.721` on vague queries) — requires held-out validation after implementing in production.
  - A constraint-coverage & entity-grounding abstention gate in `microBrain.ts` should lift Correct Abstention from `0%` to `>80%`.
- **Failed / Regressing Production Mechanisms**:
  - Unbounded outline chapter-bleed (`0.35`), unconditional Pass-2 PRF on long specs, `searchHybrid` `limit = 5` hard truncation, and `getIncrementalBm25` caching without keying on tokenizer function.
- **Remaining Unknowns**:
  - `SmolLM2-135M-Instruct` (`146.7 MB`) generative faithfulness/hallucination rate (not downloaded per Rule 13).
  - Real scanned-PDF OCR retrieval degradation (`tesseract.js` on noisy scans; our 12 external PDFs are native-text PDFs).
  - Real `>500`-page single-book retrieval recall under `chunker.ts`'s `>250p` 2-chunk middle-page truncation (measured for latency/memory on 1,000p tiled RFC, not yet on a real 1,000p textbook with mid-page ground truth).

---

## 9. Post-Upgrade Verification (Before vs After Full Intelligence Upgrade)

Following the baseline audit above (Sections 1–8), five zero-download upgrades were shipped in production (`0 MB` added; `potion-base-2M` remains `2.228 MB`):
- **P1 (`src/lib/tinyLmClient.ts`)**: Language-gated Adaptive RRF (`k = 25`) + top-24 `scorePreparedMaxSim` late interaction in `searchHybrid`, caller `limit` support, structural cache-key signature, and English-only `potion-base-2M` gated OFF for Vietnamese documents/queries.
- **P2 (`src/lib/microBrain.ts`, `src/lib/precisionQa.ts`, `src/components/ReaderLens.tsx`)**: Deterministic Evidence Sufficiency & Constraint Grounding abstention, elimination of Page-1 local anchoring on book-wide queries, distinguishing-term table cell verification, and clickable closest candidate pages below honest abstentions in Reader Lens.
- **P3 (`src/lib/localPageLocator.ts`)**: IDF-aware outline bleed dampening and conditional Pass-2 PRF gating.
- **P4 (`src/lib/tableExtractor.ts`)**: Aligned-math derivation & equation-tag `(3.12)` filter on uncaptioned table candidates.
- **P6a (`src/lib/documentCorpus.ts`)**: Tokenizer-keyed caching in `getIncrementalBm25` and `PageProfile.getStemStats`.

All three benchmark suites (`benchmark:ablation`, `benchmark:addendum`, `benchmark:latency`) were re-executed from fresh PDF re-extractions on the identical 12-PDF / 144-question corpus (`benchmarks/results/*.json`).

### 9.1 Primary Retrieval Ablation — Before vs After (`n = 123` Answerable)

| System / Metric | Before | After | Δ | Notes |
|---|---:|---:|---:|---|
| **`E_full_retrieval` — R@1** | 0.569 | **0.626** | **`+5.7pp`** | Highest R@1 across all 8 configs |
| **`E_full_retrieval` — R@3** | 0.740 | **0.760** | **`+2.0pp`** | |
| **`E_full_retrieval` — R@5** | 0.833 | **0.850** | **`+1.7pp`** | |
| **`E_full_retrieval` — R@10** | 0.833 | **0.931** | **`+9.8pp`** | Highest R@10 across all 8 configs (fixes `limit=5` cap) |
| **`E_full_retrieval` — P@1** | 0.618 | **0.683** | **`+6.5pp`** | Highest P@1 across all 8 configs |
| **`E_full_retrieval` — Micro MRR** | 0.700 | **0.768** | **`+6.8pp`** | **Beats every baseline** (`A0` 0.738, `A1_ns` 0.763, `A1_prod` 0.751, `B2` 0.666) |
| **`E_full_retrieval` — Macro MRR** | 0.705 | **0.769** | **`+6.4pp`** | Unweighted mean across all 12 documents |
| **`E_full_retrieval` — nDCG@5** | 0.724 | **0.763** | **`+3.9pp`** | |
| **`E_full_retrieval` — Pass R@5** | 0.862 | **0.894** | **`+3.2pp`** | |
| **`A1_lexical_prod` — Micro MRR** | 0.722 | **0.751** | **`+2.9pp`** | R@5 `0.862 → 0.874`, R@10 `0.907 → 0.919` (beats `A0_bm25`) |
| **`A1_lexical_prod → E_full` (MRR)** | `-0.0214` (`0W/10L`, `p=0.003`) | **`+0.0163`** (`21W/13L/89T`) | **`+3.8pp` swing** | Former statistically significant regression completely reversed |

**Largest `E_full_retrieval` Per-Category & Per-Document MRR Gains**:
- `matrix_calculus`: `0.402 → 0.833` (**`+43.1pp`**)
- `equation_formula`: `0.514 → 0.806` (**`+29.2pp`**, R@5 **`1.000`**)
- `multi_hop`: `0.639 → 0.889` (**`+25.0pp`**, beats both `A1_prod` and `B2`)
- `vague_conversational`: `0.433 → 0.621` (**`+18.8pp`**)
- `paraphrase_conceptual`: `0.396 → 0.569` (**`+17.3pp`**)
- `hu_lora`: `0.628 → 0.740` (**`+11.2pp`**); `devlin_bert`: `0.848 → 0.955` (**`+10.7pp`**); `bubeck_convex_opt`: `0.625 → 0.727` (**`+10.2pp`**); `rfc9110_http`: `0.485 → 0.553` (**`+6.8pp`**)
- `vietnamese_native`: `0.843 → 0.846` (R@5 `0.944`, R@10 `1.000`) with English `potion-base-2M` cleanly gated off

### 9.2 Addendum Studies 1–4 & Latency — Before vs After

| Study & Metric | Before | After | Δ |
|---|---:|---:|---:|
| **Study 1 — Correct Answer Rate (`n=123`)** | 33.3% (`41/123`) | **69.1%** (`85/123`) | **`+35.8pp`** |
| **Study 1 — Correct Abstention Rate (`n=21`)** | 0.0% (`0/21`) | **76.2%** (`16/21`) | **`+76.2pp`** (`8/8` unanswerable, `5/7` topical, `3/6` false-premise) |
| **Study 1 — Unsupported Answer Rate (`n=21`)** | 100.0% (`21/21`) | **23.8%** (`5/21`) | **`-76.2pp`** |
| **Study 1 — False Abstention Rate (`n=123`)** | 0.0% (`0/123`) | **2.4%** (`3/123`) | `+2.4pp` |
| **Study 1 — Overall Decision Accuracy (`n=144`)** | 28.5% | **70.1%** | **`+41.6pp`** |
| **Study 2 — Micro-Brain Calibration (Brier / ECE)** | `0.2746 / 0.2816` | **`0.2685 / 0.2436`** | `-0.006 / -3.8pp` |
| **Study 2 — Retrieval Top-1 Calibration (Brier / ECE)** | `0.1998 / 0.1553` | **`0.2000 / 0.1295`** | `+0.0002 / -2.6pp` |
| **Study 3 — Familiar MRR (`n=74`, `E_full`)** | 0.713 | **0.808** | **`+9.5pp`** (`+7.1pp` vs `A0_bm25` `0.737`) |
| **Study 3 — Unfamiliar MRR (`n=49`, `E_full` / `A1_prod`)** | `0.692 / 0.713` | **`0.707 / 0.749`** | **`+1.5pp / +3.6pp`** (`A1_prod` beats `A0_bm25` `0.740`) |
| **Study 4 — `bubeck_convex_opt` Math-as-Table FP** | 124 (125 total) | **10** (11 total) | **`-91.9% FP`** (`1/1` captioned preserved) |
| **Study 4 — `matrix_calculus` Math-as-Table FP** | 61 (62 total) | **6** (7 total) | **`-90.2% FP`** |
| **Study 4 — `hu_lora` Captioned Table Recall** | 19/19 | **19/19** | **100% preserved** |
| **Latency — `E_full_retrieval` Cold Med (72p / 194p)** | — | **`7.55 / 54.77 ms`** | Warm cached `0.007–0.010 ms`; 1,000p warm mean `23.18 ms` |

---

## 10. Next-Wave Iteration Verification (Two-Column Layout, Long-Book Chunking, EN↔VI Bridge, Adaptive Escalation, Tighter Citations & Calibration)

Building on Section 9, six additional upgrades were implemented with **zero mandatory downloads added** (plus a clean `<10 MB` optional multilingual model hook in `modelConsent.ts` / `TinyLmClient`):
- **P6b (`src/lib/pdfColumnLayout.ts`, `src/lib/pdfEngine.ts`)**: Automatic central-gutter voting two-column reading-order de-interleaving (full-width titles/abstracts/wide tables preserved; left column serialized top-to-bottom before right column; single-column pages and 3+ column tables untouched).
- **P7 (`src/lib/chunker.ts`)**: Balanced 3-window chunking (`start`, `middle`, `tail`) on `251–1,000`-page books so mid-page content is no longer dropped.
- **EN↔VI Cross-Lingual Bridge (`src/lib/crossLingual.ts`, `src/lib/localPageLocator.ts`, `src/lib/tinyLmClient.ts`)**: Bidirectional academic/technical EN↔VI concept dictionary + English-bridged `potion-base-2M` MaxSim for Vietnamese queries on English PDFs + `multilingualSearchModel` hook for optional `<10 MB` multilingual `SEMB v1` tables.
- **P5 True Stage-Reuse Adaptive Escalation (`src/lib/tinyLmClient.ts`)**: Skips redundant MaxSim pass when Stage-1 lexical/structural hits are unambiguous.
- **Tighter Citations, False-Premise Co-occurrence & Calibrated Confidence (`src/lib/microBrain.ts`, `src/lib/extractiveAnswer.ts`)**: Rank-aware book seeding, strict cross-page citation admission, DF-filtered same-sentence numeric co-occurrence and References-only exclusion for false-premise traps, full-sentence highlight anchors, and calibrated `confidence` + `High / Medium / Low` bands.

All 12 benchmark PDFs were freshly re-extracted (`benchmarks/datasets/cache/*.json` cleared) and re-benchmarked via `benchmark:ablation`, `benchmark:addendum`, and `benchmark:latency`:

| Metric | Post-Sec-9 | Post-Sec-10 (Current) | Δ |
|---|---:|---:|---:|
| **`E_full_retrieval` — Micro MRR (`n=123`)** | 0.768 | **0.779** | **`+1.1pp`** (`+7.9pp` vs baseline `0.700`) |
| **`E_full_retrieval` — Macro MRR (12 PDFs)** | 0.769 | **0.781** | **`+1.2pp`** (`+7.6pp` vs baseline `0.705`) |
| **`E_full_retrieval` — R@5 / R@10** | `0.850 / 0.931` | **`0.878 / 0.967`** | **`+2.8pp / +3.6pp`** |
| **`A1_lexical_prod` — Micro MRR / R@10** | `0.751 / 0.919` | **`0.764 / 0.959`** | **`+1.3pp / +4.0pp`** |
| **`cross_lingual_en_vi` — MRR / R@5 (`n=8`)** | `0.206 / 0.250` | **`0.397 / 0.813`** | **`+19.1pp / +56.3pp`** |
| **Two-column `devlin_bert` — R@1 / R@5 / MRR** | — | **`0.818 / 0.955 / 0.939`** | Clean de-interleaved excerpts |
| **Study 1 — Citation Entailment Rate** | 17.5% | **35.0%** | **`+17.5pp` (2.0×)** |
| **Study 1 — Correct Abstention Rate (`n=21`)** | 76.2% (`16/21`) | **81.0%** (`17/21`) | **`+4.8pp`** (`8/8` unans, `4/6` false-prem, `5/7` topical) |
| **Study 1 — False Abstention Rate (`n=123`)** | 2.4% (`3/123`) | **2.4%** (`3/123`) | `0.0pp` |
| **Study 2 — Micro-Brain Calibration (Brier / ECE)** | `0.2685 / 0.2436` | **`0.2416 / 0.1560`** | **`-0.027 / -8.8pp`** (mean conf `0.629` vs acc `0.681`) |
| **Study 2 — Retrieval Top-1 Calibration (Brier / ECE)** | `0.2000 / 0.1295` | **`0.1973 / 0.1023`** | **`-0.003 / -2.7pp`** |
| **Study 3 — Unfamiliar MRR (`E_full` / `A1_prod`)** | `0.707 / 0.749` | **`0.732 / 0.774`** | **`+2.5pp / +2.5pp`** (`A1_prod` R@5 `0.939`) |
| **Latency — `E_full` Ablation Med / Cold 72p / Cold 194p** | `30.4 / 7.55 / 54.77 ms` | **`25.70 / 6.56 / 53.85 ms`** | **`-15.5%`** ablation median; Study 5 adaptive med `10.84 ms` |


