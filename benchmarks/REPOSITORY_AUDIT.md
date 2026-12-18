# Agent P — Phase Zero Repository Audit

> **Audit Basis**: Direct inspection of running TypeScript/JavaScript source code and on-disk model binaries. No README claims or prior reports were assumed accurate without code verification.
> **Workspace Snapshot Identity**:
> - **Git Commit**: Unavailable (`.git` directory is absent in this workspace snapshot; `git rev-parse HEAD` exits with code 128 `fatal: not a git repository`).
> - **Source Tree SHA-256 Fingerprint (`src/lib/*` + `src/workers/*`)**: `d6c9251d334f364064a33626349c7f59c917a47ef0acac76e7f358c58c04a922`
> - **Model Artifact SHA-256**:
>   - `public/models/potion-base-2M/model.bin`: `7076628fb5ecae7aff0652fbcf826b5a83a9b76ff0ca5a4e178c9d7aa93f03f9` (`2,007,920` bytes)
>   - `public/models/potion-base-2M/vocab.txt`: `1394523a67ddd404a825428018c0582a6998bcfa044ecbcbf1f4d71adb94c61c` (`219,690` bytes)
> - **Runtime Environment**: Node `v22.24.0`, Linux `x64`, 4 vCPUs, 4,295 MB RAM (`pdfjs-dist@4.10.38`, `@huggingface/transformers@4.3.2`, `tesseract.js@7.0.0`, `tsx@4.19.3`).

---

## 1. Actual System Architecture & Data Flow

Agent P is a browser-first React + Vite PDF reader (`src/App.tsx`, 4,368 lines) whose intelligence stack is organized into five strictly layered tiers:

```text
PDF Bytes (local file / URL / IndexedDB)
  │
  ▼ [1] Ingestion & Structure Extraction (src/lib/pdfEngine.ts, pageIndexer.ts, tableExtractor.ts, ocrEngine.ts)
  │     pdfjs-dist getTextContent() ──► span-geometry line join + de-hyphenation (pageText.ts)
  │                                 ──► heading & caption extraction (font-size >= 1.14x median + regex)
  │                                 ──► deterministic X/Y table extractor (tableExtractor.ts)
  │                                 ──► PageSignals classifier (pageSignals.ts)
  │                                 ──► optional fallback OCR via Tesseract.js (ocrEngine.ts, ~7.2 MB)
  │     Output: IndexedPage[], OutlineItem[], pageLabels: string[]
  │     Persistence: IndexedDB (pdfStorage.ts: pages, index checkpoints, LRU-bounded page_vectors_v2)
  │
  ▼ [2] Corpus Precomputation & Graph Layer (lazy WeakMap caches keyed by IndexedPage[] / IndexedPage)
  │     ├── documentCorpus.ts: folded text, token/stem caches, incremental Okapi BM25 index (k1=1.4, b=0.72)
  │     ├── documentZones.ts: DocumentZoneGraph (TOC/outline + sparse page probes + Zone-Intent Compatibility Matrix)
  │     └── documentGraph.ts: bidirectional Acronym/Alias resolver + 1-hop Concept Co-Occurrence Graph
  │
  ▼ [3] Retrieval Pipeline
  │     ├── Fast Path: exactFind.ts (quoted exact phrase) / isPageJumpQuery (direct page/label jumps)
  │     ├── Non-Neural Lexical+Structure Engine: localPageLocator.ts :: locatePagesLocally()
  │     │     Query Intelligence (queryIntelligence.ts) + Typo Repair (deepReasoning.ts)
  │     │     + Alias/Graph Expansion (documentGraph.ts) + Cross-Lingual/Synonym/Intent Rules
  │     │     + Okapi BM25 + Outline/Heading/Caption/Span-Proximity/Facet/Zone-Prior Scoring
  │     │     + Pass-2 Document-Internal PRF + Progressive Relaxation + 2-Sentence Passage Reranker (precisionQa.ts)
  │     ├── Tiny Learned Embedding Engine (2.23 MB): staticEmbedder.ts + chunker.ts + tinyLmClient.ts
  │     │     WordPiece lookup -> Int8 per-row scaled 64-d vectors -> packed FlatVectorIndex (Int8Array)
  │     │     Bi-encoder cosine scan + specificity-weighted ColBERT MaxSim reranker (scorePreparedMaxSim)
  │     └── Hybrid Orchestrator: TinyLmClient.searchHybrid()
  │           Fuses locatePagesLocally() + FlatVectorIndex bi-encoder + MaxSim + multi-facet verification
  │
  ▼ [4] Zero-Download Micro-Brain & Extractive Synthesis (microBrain.ts, extractiveAnswer.ts, precisionQa.ts, deepReasoning.ts)
  │     ├── synthesizePageBrief(): damped TextRank (8 iters, d=0.85) + heading/pedagogy priors + optional Potion scorer
  │     ├── answerQuestionInstantly(): cross-ref/ordinal -> 2-hop graph bridge -> local ±1 -> book fallback
  │     │     -> table superlative / direct fact / claim verifier -> returns null (abstains) on low evidence
  │     └── buildExtractiveAnswer(): X-vs-Y comparison, pros/cons tradeoffs, MMR top-3 citations across top-4 pages
  │
  ▼ [5] Optional Generative Fallback (src/workers/tinyLmWorker.ts)
        HuggingFaceTB/SmolLM2-135M-Instruct (~146.7 MB, q4f16 WebGPU -> WASM -> q8 WASM)
        Only triggered when user grants consent AND explicitly taps "Rewrite with AI" or deterministic path returns null.
```

---

## 2. Exact File Paths & Production Function Map

| Subsystem | Source File | Key Exported Production Functions / Classes |
|---|---|---|
| PDF Parsing & Extraction | `src/lib/pdfEngine.ts` | `loadPdfjs`, `extractIndexedPage`, `extractPdfOutline`, `extractPdfPageLabels`, `getPdfPageCount` |
| Line Joining & Dehyphenation | `src/lib/pageText.ts` | `joinPageLines`, `extractExcerpt` |
| Structural Page Signals | `src/lib/pageSignals.ts` | `detectPageSignals` |
| Native Span Table Extractor | `src/lib/tableExtractor.ts` | `extractTablesFromSpans` |
| Progressive Indexing | `src/lib/pageIndexer.ts` | `indexPagesProgressively` |
| Fallback OCR | `src/lib/ocrEngine.ts` | `detectPageNeedsOcr`, `ocrPdfPage`, `disposeOcrWorker`, `OCR_MODEL_BYTES` |
| Storage & LRU Cache | `src/lib/pdfStorage.ts` | `savePageIndex`, `loadPageIndex`, `savePageVectors`, `loadPageVectors` (`page_vectors_v2`, 8 docs / 48 MB) |
| Corpus & BM25 Engine | `src/lib/documentCorpus.ts` | `getCorpusIndex`, `getPageProfile`, `foldText`, `foldExact`, `stemWord`, `tokenizeText` |
| Document Zones & Probing | `src/lib/documentZones.ts` | `buildDocumentZoneGraph`, `classifyQueryZoneIntent`, `scoreZoneCompatibility`, `probeZoneWithBinarySearch` |
| Knowledge Graph & Aliases | `src/lib/documentGraph.ts` | `getDocumentKnowledgeGraph`, `resolveQueryAliases`, `expandQueryViaConceptGraph`, `findConceptBridgePath` |
| Query Intelligence | `src/lib/queryIntelligence.ts` | `analyzeComplexQuery`, `alignQueryToDocumentVocabulary`, `expandEverydayConcepts`, `stripConversationalFiller` |
| Lexical + Structure Locator | `src/lib/localPageLocator.ts` | `locatePagesLocally`, `isPageJumpQuery`, `resolvePageJump` |
| Precision QA & Passage Rerank | `src/lib/precisionQa.ts` | `rerankCandidatePagesByPassage`, `extractDirectAnswerFact`, `extractDirectTableCellAnswer`, `extractEnumeratedListAnswer`, `answerTableSuperlativeQuery` |
| Deep Reasoning & Verification | `src/lib/deepReasoning.ts` | `repairQueryTyposAgainstDocument`, `verifyClaimAgainstPdf`, `synthesizeTradeoffs`, `detectTemporalOrSequentialQuery` |
| Exact Quoted Search | `src/lib/exactFind.ts` | `exactFind`, `quotedPhrase`, `countOccurrences` |
| Static Tiny Embedder | `src/lib/staticEmbedder.ts` | `parseStaticModel`, `tokenizeWordPiece`, `embedStatic`, `embedStaticWeighted`, `prepareMaxSimQuery`, `scorePreparedMaxSim`, `scorePreparedHybrid`, `maxSimScore`, `toInt8`, `cosineInt8`, `l2Normalize` |
| Page Chunker | `src/lib/chunker.ts` | `buildPageChunks` |
| Hybrid Client & Flat Index | `src/lib/tinyLmClient.ts` | `TinyLmClient` (`init`, `embedDocument`, `searchHybrid`, `getTopSemanticPages`, `getSemanticScorer`, `reclaimMemory`, `streamExplain`, `streamFollowUp`) |
| Micro-Brain | `src/lib/microBrain.ts` | `synthesizePageBrief`, `explainSelectionInstantly`, `answerQuestionInstantly`, `findEarlierPrerequisites`, `generateQuizCards` |
| Extractive Synthesis | `src/lib/extractiveAnswer.ts` | `buildExtractiveAnswer`, `sectionTitleForPage` |
| Semantic Query Clustering | `src/lib/semanticClusters.ts` | `buildSemanticQueryClusters` |
| Document Insights | `src/lib/documentInsights.ts` | `extractDocumentMap`, `findRelatedPages` |
| Memory Pressure Monitor | `src/lib/memoryMonitor.ts` | `MemoryPressureMonitor`, `evaluateMemoryPressure`, `readBrowserMemorySnapshot` |
| Generative Worker | `src/workers/tinyLmWorker.ts` | Web Worker wrapping `@huggingface/transformers` `pipeline("text-generation", "HuggingFaceTB/SmolLM2-135M-Instruct")` |

---

## 3. Detailed Component Audit

### 3.1 Document Ingestion (`pdfEngine.ts`, `pageIndexer.ts`, `tableExtractor.ts`, `ocrEngine.ts`)
- **PDF Parsing**: Lazy `pdfjs-dist@4.10.38`. `extractIndexedPage` groups text items by Y-coordinate delta (`|Δy| <= 4` PDF units), merges touching horizontal spans (`|x - prevEndX| <= max(0.5, fontSize * 0.12)`), and normalizes line breaks and hyphenated words via `joinPageLines`.
- **Headings & Captions**: Computes median body font size per page; lines with `fontSize >= 1.14 * median` or matching numbered/standalone heading patterns are captured in `page.headings`. Captions matching `Table|Figure|Fig.|Algorithm|Listing|Bảng|Hình` are stored in `page.captions`.
- **Native Table Extraction**: `extractTablesFromSpans` clusters X-positions deterministically to detect structured tables (including borderless tables and multi-level headers) while filtering out 2-column prose using column-width/sentence heuristics.
- **Page Metadata (`PageSignals`)**: Regex-driven structural flags (`hasAbstract`, `hasIntro`, `hasMethod`, `hasExperiments`, `hasConclusion`, `hasLimitations`, `hasRelatedWork`, `hasReferences`, `hasAppendix`, `tableCount`, `figureCount`, `equationScore`, `citationCount`).
- **Progressive Indexing & Caching**: `indexPagesProgressively` processes 12-page batches radiating from `priorityPage` (radius 24) plus `extraPriorityRange` (e.g., detected Answer Keys), checkpoints every 120 pages to IndexedDB, and triggers React UI snapshots sparsely via `shouldCommitIndexedSnapshot`.
- **OCR Fallback**: Strictly on-demand (`tesseract.js@7.0.0`, `langPath: https://tessdata.projectnaptha.com/4.0.0_fast`, ~7.2 MB budget). Triggered only when `text.length < 38` or `< 24` alphanumeric chars AND PDF operator list `fnArray.length >= 12` (skips blank pages). Worker auto-terminates after 90s idle.

### 3.2 Retrieval Pipeline (`localPageLocator.ts`, `tinyLmClient.ts`)
- **Critical Finding**: Agent P's production non-neural search (`locatePagesLocally`) is **not** a bare BM25 retriever. It combines:
  1. Direct page/label jumps (`p. 42`, `A75`, `iv`, `last page`) and front-matter shortcuts.
  2. Typo repair (`repairQueryTyposAgainstDocument`, Damerau-Levenshtein `<= 2` against document BM25 vocabulary).
  3. Query expansion: 17 `INTENT_RULES` (with positional/signal priors), EN↔VI `CROSS_LINGUAL_BRIDGE`, `CONCEPT_SYNONYMS`, `EVERYDAY_CONCEPT_BRIDGES` (`queryIntelligence.ts`), document-local vocabulary alignment, and `documentGraph.ts` alias + 1-hop co-occurrence expansion.
  4. Incremental Okapi BM25 (`k1 = 1.4, b = 0.72`; `coreStems` weight `1.0`, expanded stems `0.25`) + outline boost (with `0.35` chapter bleed) + heading/caption boosts + exact-phrase & span proximity + comparison/relational synergy + multi-facet conjunction + `DocumentZoneGraph` Zone-Intent Compatibility Matrix (`documentZones.ts`).
  5. Pass-2 Document-Internal Pseudo-Relevance Feedback (PRF): extracts top-8 high-IDF stems from top-2 lexical seeds and re-scores pages.
  6. Progressive Relaxation Fallback (prefix/substring) when BM25 returns 0 hits.
  7. Late-Interaction 2-Sentence Passage Reranker (`rerankCandidatePagesByPassage` over top 16 candidate pages).
  8. Score pruning (`max(4, topScore * 0.32)`, default `limit = 5`).
- **Hybrid Fusion (`TinyLmClient.searchHybrid`)**:
  - Runs `locatePagesLocally` for lexical candidates, runs `FlatVectorIndex` Int8 cosine scan over all document chunks (`embedStatic`), pools candidates, and reranks with **specificity-weighted ColBERT MaxSim** (`scorePreparedMaxSim`).
  - **Important architectural detail**: `TinyLmClient.searchHybrid` fuses lexical and semantic scores via heuristic additive/weighted combination with gating rules (e.g., direct page jumps bypass semantic search; quoted exact phrases bypass neural drift; Vietnamese documents skip offering the English-only search model in `src/App.tsx`).

### 3.3 Tiny Learned Model (`potion-base-2M`)
Verified directly from `public/models/potion-base-2M/model.bin` binary header and `src/lib/staticEmbedder.ts`:
- **Model Artifact**: `minishlab/potion-base-2M` (Model2Vec static embedding table distilled from `BAAI/bge-base-en-v1.5`), converted via `scripts/build-static-model.mjs`.
- **Exact On-Disk / Download Size**: `model.bin` (`2,007,920` bytes) + `vocab.txt` (`219,690` bytes) = **`2,227,610` bytes (`2.12 MiB` / `2.23 MB`)**. (`SEARCH_MODEL_BYTES` constant in `modelConsent.ts` reflects this).
- **Binary Format (`"SEMB"` v1)**: 16-byte header (`magic="SEMB"`, `version=1`, `vocab=29,528`, `dim=64`), followed by `29,528 × Float32` per-row scales (`118,112` bytes) and `29,528 × 64 × Int8` weights (`1,889,792` bytes). `16 + 118,112 + 1,889,792 = 2,007,920` bytes exact.
- **Quantization**: Symmetric per-row Int8 (`scale = maxAbs / 127`, `w_q = round(w / scale)`).
- **Tokenization**: Pure TypeScript BERT uncased WordPiece (`bertBasicTokens` lowercases, strips accents via NFD + `\p{Mn}`, splits punctuation/CJK, greedy longest-match subword splitting up to `200` chars).
- **Pooling & Normalization**:
  - Document chunks (`embedDocument` -> `embedStatic`): unweighted mean of token embedding rows -> L2 normalization -> Int8 quantization (`[-127, 127]`) stored in `FlatVectorIndex`.
  - Sentence/passage scoring (`scorePreparedHybrid` used by Micro-Brain): `0.4 * SIF-weighted cosine (embedStaticWeighted) + 0.6 * specificity-weighted MaxSim (scorePreparedMaxSim)`.
- **Execution Path & Threading**: Pure TypeScript on the **main thread** (no ONNX, no WASM, no Web Worker). Uses cooperative slicing (`SLICE_BUDGET_MS = 8`, `MAX_SLICE_CHUNKS = 32`, `setTimeout(0)` yield) during `embedDocument` so UI stays responsive.
- **Loading & Caching**: Lazy (loaded on search consent/activation); chunk vectors cached in IndexedDB (`page_vectors_v2`, bounded at 8 docs / 48 MB) and evicted under memory pressure via `MemoryPressureMonitor` (`reclaimMemory`).
- **Long-Document Behavior (`chunker.ts`)**: `<= 680` chars/chunk, `110` overlap, max 6 chunks/page; switches automatically to `<= 820` chars/chunk, **max 2 chunks/page** (first window + last window/trailing captions) when `pages.length > 250`. **Critical implication**: on >250-page books, middle paragraphs of dense pages are omitted from vector chunks (though still indexed by BM25).

### 3.4 Micro-Brain Dependency Map (`microBrain.ts`, `extractiveAnswer.ts`, `precisionQa.ts`, `deepReasoning.ts`)

| Micro-Brain Operation | Mechanism | Deterministic / Heuristic | Uses `potion-base-2M`? | Uses `SmolLM2`? | Uses Doc Metadata? |
|---|---|---|---|---|---|
| `synthesizePageBrief` | Damped TextRank (8 iters, `d=0.85`) + heading/pedagogy priors | Primary | Optional (`semanticScore` boost) | No | Headings, outline, earlier pages |
| `findEarlierPrerequisites` | Regex term extraction + earlier-page definition scan | 100% deterministic/regex | No | No | Earlier pages, headings |
| `generateQuizCards` | Regex extraction of Definition/Theorem/Formula sentences | 100% deterministic/regex | No | No | Page text |
| `answerQuestionInstantly` | Cross-ref/ordinal -> 2-hop graph -> local ±1 -> book fallback -> direct fact / claim verifier | Primary | Optional (`semanticPageHints` + `semanticScore`) | No (returns `null` on low evidence) | Outline, tables, `PageSignals`, prior Qs |
| `buildExtractiveAnswer` | Comparison (`X vs Y`), tradeoffs, MMR top-3 sentences across top-4 pages, direct facts | Primary | Optional (`semanticScore`) | No | Outline, headings, tables |
| `verifyClaimAgainstPdf` | Polarity + negation + quantitative contradiction regex/BM25 scoring | 100% deterministic/heuristic | No | No | Pages, tables |
| `buildSemanticQueryClusters` | Concept token clustering over retrieved matches | Deterministic + lexical/cluster heuristics | Indirect (via retrieved matches) | No | Outline, section titles |

- **Insufficient Evidence Handling**: `answerQuestionInstantly` returns `null` when top evidence fails minimum overlap/score gates; `src/App.tsx` then displays an explicit refusal (`insufficientEvidence: true`, *"This PDF does not appear to contain enough information to answer that question."*) rather than invoking `SmolLM2` automatically unless `forceAi` is requested.

### 3.5 Generative Model (`src/workers/tinyLmWorker.ts`)
- **Model**: `HuggingFaceTB/SmolLM2-135M-Instruct` via `@huggingface/transformers@4.3.2`.
- **Quantization & Runtime Fallback**: `q4f16` on WebGPU -> `q4f16` on WASM -> `q8` on WASM.
- **Download Footprint**: `EXPLAIN_MODEL_BYTES = 146,660,000` (~146.7 MB).
- **Context Packing & Grounding**: `packMicroLmContext` caps prompt context to ~760–1,050 chars; `cleanMicroLmOutput` strips conversational preambles, deduplicates sentences, and computes a lexical `groundingScore`.
- **Lifecycle**: Runs in an isolated Web Worker with `InterruptableStoppingCriteria`; idle-unloads after 3 min (60s on `<= 4 GB` RAM, 15s when tab hidden); hard-terminated on `critical` memory pressure.
- **Benchmark Constraint (Rule 13)**: `SmolLM2-135M-Instruct` weights are **not** cached locally in this workspace. Per Rule 13 (no large unapproved downloads), our benchmark evaluates retrieval (`A0`–`E`) and zero-download Micro-Brain/extractive QA directly without downloading the 147 MB generator, and leaves SmolLM2 evaluation explicitly isolated behind an opt-in flag.

---

## 4. Audit of Existing Tests & Benchmarks

| Artifact | Location | Classification | Ground Truth / Evidence Assessment |
|---|---|---|---|
| Unit & Regression Suite (`284` tests) | `test/*.test.ts` (`r2`–`r23`) | **Unit tests & synthetic fixture assertions** | Verifies functional regressions (hyphen join, storage, tables, zones, split-view, snipping). Does **not** measure IR ranking metrics (MRR, nDCG, Recall@k) on a benchmark corpus. |
| Real-PDF Smoke Suite | `test/r16-vagueRealPdf.test.ts` | **Conditional real-PDF spot checks (skipped in CI)** | Hardcodes paths in `~/Downloads/` (`on-tap-trac-nghiem-hanh-vi-to-chuc-hvtchvtc.pdf`, `precalculus-2e.pdf`, `MA1521Chap6-2.pdf`). Automatically skipped whenever those files are absent; only 13 queries total, no ablation, no CI/significance. |
| Intelligence Perf Script | `scripts/bench-intelligence.ts` | **Synthetic microbenchmark + 12 binary checks** | Useful for measuring `potion-base-2M` parse/embed/search latency on a generated 1,048-page synthetic book, **but** all 6 documents are hardcoded synthetic text generators with planted anchor pages (e.g., `p=740` Photosynthesis inside a CS textbook). Cannot measure realistic retrieval difficulty, lexical distractors, or generalization. |
| Ad-hoc CLI Probes | `scripts/hybrid-probe.ts`, `vague-probe.ts`, `grep-probe.ts` | **Manual debugging scripts** | Prints top-3 pages for CLI args against a user-supplied PDF; no ground truth, no metrics. |
| Vision Feasibility Study | `research/qwen-vision/` | **Isolated vision encoder PoC** | Evaluates `Qwen3.5-0.8B` visual encoder vs native PDF table geometry; unrelated to text/hybrid retrieval ablation. |

**Conclusion**: No reproducible, multi-document, ablated retrieval benchmark with verified ground truth, confidence intervals, calibration analysis, or error taxonomy currently exists in the repository.

---

## 5. Known Architectural Limitations Identified During Audit

1. **Multi-Column Reading Order Interleaving (`pdfEngine.ts`)**: `extractIndexedPage` groups items by `|Δy| <= 4` across the full page width without column-gutter splitting. In two-column scientific papers (e.g., IEEE/ACM/arXiv 2-col), lines from left and right columns at the same Y-coordinate can merge into one line, degrading sentence segmentation, phrase matching, and MaxSim/extractive snippets.
2. **Middle-Page Truncation in Long-Book Chunking (`chunker.ts`)**: For documents `> 250` pages, `buildPageChunks` retains at most 2 chunks/page (`<= 820` chars from start + tail/captions), making middle-of-page concepts invisible to `potion-base-2M` semantic search.
3. **English-Only WordPiece Vocabulary (`potion-base-2M` / `staticEmbedder.ts`)**: `bertBasicTokens` strips Vietnamese diacritics (`NFD` + `\p{Mn}`), and the 29,528-token English BERT WordPiece table fragments Vietnamese/non-English words into meaningless subword pieces. Production `App.tsx` disables the search model offer for Vietnamese PDFs, leaving Vietnamese retrieval 100% dependent on lexical/heuristic rules.
4. **Heavy Bundling Inside `locatePagesLocally`**: Lexical BM25, 17 intent regexes, everyday concept bridges, typo repair, document graph expansion, document zone compatibility, Pass-2 PRF, and 2-sentence passage reranking are tightly coupled in one function. While fast, this makes isolating individual signal gains impossible without structured ablation adapters.
5. **BM25 Incremental Bucket Cap (`documentCorpus.ts`)**: `getIncrementalBm25` cleverly avoids `[...pages]` shallow-copy thrashing via `bm25Buckets` anchored on the first non-empty `IndexedPage` identity, capped at `MAX_BOOK_BUCKETS = 4` (evicting older cached books in multi-document sessions).
6. **No Cross-Page Table or Theorem Continuation Stitching**: Tables or proofs spanning a page break are indexed strictly per page.
7. **Heuristic Score Scale Calibration**: Retrieval scores from `locatePagesLocally` and `searchHybrid` are arbitrary uncalibrated additive/heuristic magnitudes (e.g. `4` to `300+`), not calibrated probabilities — risking overconfident answers or suboptimal abstention thresholds.

---

## 6. Proposed Isolated Benchmark Interfaces

All benchmark code will live strictly under `benchmarks/` and invoke production modules directly without modifying `src/`:

- `benchmarks/config/`: Deterministic seed (`42`), ablation variants (`A0_bm25`, `A1_lexical_prod`, `B_semantic_potion`, `B2_semantic_maxsim`, `C_hybrid_nostruct`, `D_hybrid_struct`, `E_full_retrieval`), latency/memory measurement parameters.
- `benchmarks/adapters/`:
  - `document.adapter.ts`: Runs real `pdfjs-dist` + `extractIndexedPage` + `extractPdfOutline` + `extractPdfPageLabels` on local PDFs in `benchmarks/datasets/pdfs/` and caches verified `IndexedPage[]` snapshots for deterministic reruns.
  - `lexical.adapter.ts`: Pure Okapi BM25 baseline (`A0`) using production `tokenizeText`/`stemWord` (explicitly labeled as standard BM25 reference baseline) + production `locatePagesLocally` (`A1`, with `lightweight` and structure-stripped controls).
  - `semantic.adapter.ts`: Loads real `public/models/potion-base-2M/` via `parseStaticModel`, embeds via `buildPageChunks` + `embedStatic` + `toInt8`, ranks pages via production cosine (`B`) and `scorePreparedMaxSim` (`B2`).
  - `hybrid.adapter.ts`: Invokes production `TinyLmClient.searchHybrid` directly with injected local `StaticModel` loader, toggling outline/signals/zones to isolate `C` (hybrid without structure), `D` (hybrid + structure), and `E` (full production retrieval).
  - `microbrain.adapter.ts`: Invokes production `answerQuestionInstantly` and `buildExtractiveAnswer` directly for Evidence Sufficiency, Confidence Calibration, and Adaptive Escalation studies.
- `benchmarks/metrics/` & `benchmarks/analysis/`: Page-level and passage-level Recall@1/3/5/10, MRR, nDCG@5/10, Precision@k; cold/warm latency percentiles; heap/RSS memory profiling; paired bootstrap 95% CIs & permutation tests; macro-by-document vs micro-by-question aggregation; ECE/Brier calibration; automated 12-category error taxonomy.
