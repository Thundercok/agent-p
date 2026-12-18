# Agent P — Evidence-Backed Optimization Roadmap

> **Constraint Compliance**: Per Non-Negotiable Rule 6 and Phase Zero guidelines, **zero production files in `src/` were modified**. Each proposal below is derived directly from measured regressions and failure modes in `benchmarks/reports/RETRIEVAL_ABLATION.md` and `benchmarks/results/*.json`, ranked by expected user impact per unit of complexity and runtime cost.

---

## Priority Matrix Summary

| Rank | Proposal | Target Files | Est. Quality Gain | Latency Impact | Memory / Download | Complexity | Confidence |
|---|---|---|---|---|---|---|---|
| **P1** | Fix `searchHybrid()` Fusion with Language-Gated RRF + `MaxSim` & Respect `limit` | `src/lib/tinyLmClient.ts` | **`+5.9 to +6.7pp` MRR** (`+19–40pp` on vague/paraphrase/eq) | Neutral (`~8 ms` warm) | **`0 B` / `0 MB`** | Low | **High** (offline counterfactual measured) |
| **P2** | Evidence Sufficiency & Constraint-Grounding Abstention Gate in Micro-Brain | `src/lib/microBrain.ts`, `src/lib/precisionQa.ts` | **Abstention `0% → >80%`**, Answer Acc `33% → >70%`, ECE `<0.12` | `< +1 ms` | **`0 B` / `0 MB`** | Medium | **High** (21/21 traps diagnosed) |
| **P3** | Dampen Outline Chapter-Bleed & Gate Pass-2 PRF by Entropy/Doc-Length | `src/lib/localPageLocator.ts` | **`+4.1pp` overall MRR** (`+41.9pp` math, `+22.9pp` RFC) | **`-35% to -60%` faster** on large docs! | **`0 B` / `0 MB`** | Low | **High** (micro-ablation verified) |
| **P4** | Filter Aligned Math Equations Out of Native Table Extractor | `src/lib/tableExtractor.ts` | Eliminates **`185` false-positive tables** on math PDFs | Slightly faster ingestion | Smaller index cache | Low | **High** (124+61 FP measured) |
| **P5** | True Stage-Reuse Adaptive Escalation Planner + Confidence Calibration | `src/lib/tinyLmClient.ts`, `src/App.tsx` | Matches RRF quality; cuts `~45%` MaxSim calls on clear exact queries | **`-30% to -50%` warm latency** | **`0 B` / `0 MB`** | Low–Med | **Medium–High** |
| **P6** | Key `getIncrementalBm25` Cache by Tokenizer + Multi-Column Line De-Interleaving | `src/lib/documentCorpus.ts`, `src/lib/pdfEngine.ts` | Prevents cache collision; cleaner 2-column passage snippets | Neutral | Neutral | Medium | **High** (cache bug observed live) |
| **P7** | Selective Middle-Page Windowing for `>250p` Chunking | `src/lib/chunker.ts` | Restores mid-page semantic recall on 300–1,000p textbooks | `+0.2 ms/p` embed | `+64 B/p` (`+64 KB`/1,000p) | Low | **Medium** |
| **P8** | Optional Compact Multilingual Static Embedding Table for VI / EN↔VI | `public/models/`, `src/lib/staticEmbedder.ts` | Targets **`0.217` MRR** on `cross_lingual_en_vi` | Same (`~1 ms` scan) | **`+4–8 MB` optional download** | Medium | **Medium** (untested model) |

---

## Detailed Engineering Proposals

### P1 — Replace Heuristic Hybrid Fusion with Language-Gated RRF + `scorePreparedMaxSim` (Highest ROI)
- **Measured Problem**: Adding `TinyLmClient.searchHybrid()` to `locatePagesLocally()` currently causes a statistically significant regression (`ΔMRR = -0.0214`, `0` wins / `10` losses, `p = 0.0030`) because: (1) it hard-caps results at 5 ignoring `options.limit`; (2) aggressive semantic/facet filtering drops valid lexical winners (`q015`, `q076`, `q095`); and (3) `B2_semantic_maxsim` (`0.690` MRR on vague, `0.917` on equations) is never given rank-fusion authority to promote missed conceptual pages.
- **Proposed Change (`src/lib/tinyLmClient.ts`)**:
  1. Honor `options.limit` cleanly (default 5 in UI, up to 10+ for API/Micro-Brain callers).
  2. Never discard top-3 lexical hits via heuristic semantic filtering unless exact-quote mode requires it.
  3. Fuse lexical rank list (`L`) and `potion-base-2M` bi-encoder+MaxSim rank list (`S`, top-20 bi-encoder candidates reranked by `scorePreparedMaxSim`) via **Reciprocal Rank Fusion**:
     `score(p) = w_L / (k + rank_L(p)) + w_S / (k + rank_S(p))` with `k = 25`, `w_L = 1.0`, and `w_S = 0.0` when `documentLooksVietnamese(pages)` or query contains Vietnamese diacritics (preventing English-only WordPiece drift), `w_S = 0.85` on English queries.
- **Measured Counterfactual Evidence**: On the 123-query benchmark, this exact offline formula lifts MRR from **`0.700` → `0.759–0.767` (`+5.9 to +6.7pp`)**, R@1 from `0.569` → `0.630`, `vague_conversational` from `0.433` → `0.721`, and `equation_formula` from `0.514` → `1.000` — at **`0 MB`** additional download.

### P2 — Evidence Sufficiency & Constraint-Grounding Gate in Micro-Brain (Critical Trust Fix)
- **Measured Problem**: `answerQuestionInstantly()` achieved **`0.0%` (`0/21`) correct abstention** (`100%` unsupported answers on unanswerable, false-premise, and topical-non-supporting traps) and only `33.3%` correct answer rate when `currentPage = 1` (Abstract anchoring), with `ECE = 0.2816`.
- **Proposed Change (`src/lib/microBrain.ts`, `src/lib/precisionQa.ts`)**:
  1. **Require Distinguishing Qualifier Coverage**: Extract rare/high-IDF query facets (proper nouns, numbers, units like `CO2`, `Chinese`, `HotpotQA`, `MMLU`, `QLoRA`, `50%`, `PostgreSQL 17`). If a query contains `>= 1` distinctive entity/constraint term that has **0% occurrence** across the top candidate pages (and isn't bridged by an alias), **abstain immediately** (`return null`) instead of answering from a shared topic word (`Transformer`, `RAG`, `BERT`).
  2. **Stop Local-Page-1 Interception on Whole-Book Questions**: Only restrict to `currentPage ± 1` when the query contains explicit deictic cues (`this page`, `here`, `above`, `this equation`, `trang này`) OR when the local page covers `>= 75%` of query content terms at high IDF. Otherwise, score book-wide top-5 retrieval pages first.
  3. **Bind `extractDirectTableCellAnswer` to Row/Caption Qualifiers**: Require both metric AND entity/condition terms from the query to appear in the table's caption, row label, or column header before emitting a direct numeric fact (prevents answering `27.3 BLEU` for English-to-Chinese or `FLOPs` for `CO2`).
  4. **Calibrate Abstention Threshold**: Fit a lightweight 2-parameter logistic confidence calibrator `(facetCoverage, normalizedMargin)` on a held-out split so Micro-Brain emits calibrated reliability bands (`High / Medium / Insufficient`).

### P3 — Cap Outline Chapter-Bleed & Gate Pass-2 PRF (`src/lib/localPageLocator.ts`)
- **Measured Problem**: Controlled micro-ablation proved that `outline` chapter-bleed dropped `matrix_calculus` MRR by **`-41.9pp`** (`0.815 → 0.396`), and unconditional Pass-2 PRF dropped `rfc9110_http` MRR by **`-22.9pp`** (`0.740 → 0.511`) while inflating 194p warm latency from `<8 ms` to `29 ms` (and `120 ms` / `1.5 s p95` at 1,000p).
- **Proposed Change**:
  1. **Cap Outline Boost by Term Specificity**: Only apply outline title / chapter-bleed boost when the matched outline token has high document IDF (`df / N < 0.20`) and cap the outline additive bonus to `<= 25%` of the page's BM25 score so section-start pages cannot override exact body matches.
  2. **Gate Pass-2 PRF**: Run Pass-2 PRF **only** when Pass-1 top-1 BM25 coverage is weak (`< 50%` of core query stems matched) OR top-1 margin is flat — skipping PRF on clear lexical hits (which simultaneously eliminates the `-22.9pp` RFC drift AND cuts 194p/1,000p search latency by `35–60%`).

### P4 — Reject Aligned Math Equations in Native Table Extractor (`src/lib/tableExtractor.ts`)
- **Measured Problem**: `extractTablesFromSpans()` extracted **`124` uncaptioned false-positive tables** on `bubeck_convex_opt` and **`61`** on `matrix_calculus` (aligned multi-line derivations and equation numbers `(3.12)`).
- **Proposed Change**: Reject candidate uncaptioned tables when `>= 40%` of cells contain mathematical operators/symbols (`=`, `≤`, `≥`, `∑`, `∫`, `∂`, `∇`, `∈`, `→`, `‖`, `∀`, `∃`) OR when the candidate has `<= 2` columns with an equation tag `(\d+(\.\d+)?)` in the rightmost column. Preserve captioned tables unconditionally.

### P5 — True Stage-Reuse Adaptive Escalation Planner (`src/lib/tinyLmClient.ts`)
- **Measured Problem**: Calling `A1` then `E` redundantly re-executes `locatePagesLocally()`.
- **Proposed Change**: Compute Stage 1 (`locatePagesLocally` lightweight, `~4–6 ms`) once. If top-1 stem coverage `>= 0.85` AND `(s1 - s2)/s1 >= 0.30` AND query length `< 7` words (clear exact/navigation query), return immediately (`0 ms` MaxSim cost). Otherwise, pass Stage-1 results directly into Stage-2 `B2_semantic_maxsim` RRF without re-running lexical search.

### P6 — Fix `getIncrementalBm25` Tokenizer Cache Key & Add Column-Gutter Reading Order
- **Measured Problem**: `src/lib/documentCorpus.ts :: findMatchingBucket` caches by `IndexedPage` reference without checking `stemTokenizer` identity (caught live during benchmark execution). Separately, `extractIndexedPage` merges same-Y spans across two-column gutters (`devlin_bert`, `nguyen_phobert`), degrading sentence excerpts.
- **Proposed Change**: Include `stemTokenizer` reference in `Bm25Bucket` match check (2-line fix). For two-column PDFs, detect bimodal X-gap gutters (`gap > 18pt` consistent across `>= 40%` of body lines) in `pdfEngine.ts` and serialize left column before right column.

### P7 — Balanced 3-Window Chunking for `>250`-Page Books (`src/lib/chunker.ts`)
- **Measured Problem**: Above 250 pages, `buildPageChunks` retains only first + last window (2 chunks/page), dropping middle-of-page concepts from vector search while vector RAM for 1,000 pages is only `0.136 MB`.
- **Proposed Change**: Allow 3 windows/page (start, middle, tail) up to `600` pages (`~0.20 MB` total for 1,000 pages — still `< 0.5%` of the `48 MB` budget).

### P8 — Optional Lightweight Multilingual Static Table for Vietnamese & Cross-Lingual Retrieval
- **Measured Problem**: `cross_lingual_en_vi` is the weakest category across all configs (`0.217` MRR in `E`, `0.140` in `B2`) because `potion-base-2M` is English-only.
- **Proposed Change**: Only **after** shipping P1–P4 (zero-download fixes), benchmark an optional compact multilingual Model2Vec static table (`minishlab/potion-multilingual-128M` distilled/pruned or quantized `~6–12 MB` vocab subset) gated behind the existing consent flow when Vietnamese or non-Latin text is detected.

---

## Recommended Execution Sequence

1. **Sprint 1 (Zero-Download High-Impact Fixes)**: Implement **P1 + P3 + P4** (`tinyLmClient.ts`, `localPageLocator.ts`, `tableExtractor.ts`), re-run `npm run benchmark:ablation && npm run benchmark:latency && npm run benchmark:addendum`, and verify statistically significant gains (`p < 0.05`) on BOTH the current 12-doc benchmark AND a freshly held-out set of unseen PDFs (to prevent benchmark overfitting!).
2. **Sprint 2 (Trust & Calibration)**: Implement **P2 + P5 + P6** (`microBrain.ts`, `precisionQa.ts`, `documentCorpus.ts`, `pdfEngine.ts`), targeting `>80%` Correct Abstention, `<0.12` ECE, and `>70%` Answer Accuracy on `benchmark:addendum`.
3. **Sprint 3 (Scale & Multilingual)**: Evaluate **P7 + P8** on real `>400`-page textbooks and Vietnamese/cross-lingual PDFs before deciding whether any additional model bytes are warranted.
