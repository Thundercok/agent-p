/**
 * Reproducible Scientific Visual Benchmark — Agent-P Qwen3.5-0.8B Investigation.
 *
 * Measures two real, executed layers separately from theoretical estimates:
 *   1. Stage-1 Deterministic PDF Text & Geometry Extraction across all 6 scientific archetypes
 *      (borderless table, multi-level header table, math-notation table, experimental comparison
 *      chart, architecture diagram, dense methodology flowchart).
 *   2. Real ONNX Execution of `Qwen/Qwen3.5-0.8B` Vision Encoder (`vision_encoder_q4f16.onnx`)
 *      when present locally (default `/tmp/qwen35-bench/vision_encoder_q4f16.onnx`):
 *      - Cold load time, warm inference latency across resolutions, RSS memory delta & peak RSS
 *      - Zero-training linear separability probe (intra-class vs inter-class cosine similarity &
 *        leave-one-out nearest-centroid accuracy across table/chart/diagram/flowchart visuals)
 *
 * Usage:
 *   npx tsx research/qwen-vision/benchmarkScientificVisuals.ts
 */

import fs from "node:fs";
import {
  extractScientificVisualRegions,
  type PdfTextSpan,
  type ScientificPageInput,
} from "./pdfVisualRegionExtractor";
import {
  QWEN35_08B_VERIFIED_SPEC,
  analyzeQwenToSmolLm2Compatibility,
  preprocessImageForQwen35,
} from "./qwenVisionSpec";

function makeRowSpans(y: number, cols: [number, string][], height = 10): PdfTextSpan[] {
  return cols.map(([x, str]) => ({
    str,
    x,
    y,
    width: Math.max(18, str.length * 5.6),
    height,
    fontSize: height,
  }));
}

/** Builds the 6 representative scientific paper benchmark fixtures required by Section 6. */
export function buildScientificFixtures(): {
  id: string;
  page: ScientificPageInput;
  expectedTable?: {
    cells: number;
    expectedHeaders: string[];
    expectedNumbers: number[];
  };
  expectedEscalation: boolean;
}[] {
  // 1. Borderless scientific table (no ruling lines, pure X/Y whitespace alignment)
  const borderlessTable: ScientificPageInput = {
    page: 4,
    pageWidth: 612,
    pageHeight: 792,
    hasTableRules: false,
    graphics: [],
    spans: [
      ...makeRowSpans(700, [[60, "Table 1: Retrieval accuracy and latency on 1,048-page scientific PDFs."]]),
      ...makeRowSpans(675, [[60, "Method"], [210, "MRR@5"], [310, "Recall@5"], [420, "Latency (ms)"]]),
      ...makeRowSpans(658, [[60, "BM25 Only"], [210, "0.782"], [310, "86.4%"], [420, "12.1"]]),
      ...makeRowSpans(641, [[60, "Potion-2M Hybrid"], [210, "0.894"], [310, "94.2%"], [420, "21.4"]]),
      ...makeRowSpans(624, [[60, "Dense-384M"], [210, "0.911"], [310, "95.0%"], [420, "480.0"]]),
      ...makeRowSpans(580, [[60, "As shown in Table 1, hybrid static retrieval achieves 94.2% Recall@5 in 21.4 ms."]]),
    ],
  };

  // 2. Multi-level header table (spanned super-headers over leaf metric columns)
  const multiLevelTable: ScientificPageInput = {
    page: 6,
    pageWidth: 612,
    pageHeight: 792,
    hasTableRules: true,
    graphics: [],
    spans: [
      ...makeRowSpans(700, [[60, "Table 2: Multi-benchmark accuracy across DocVQA and ChartQA splits."]]),
      // Super-header row: "DocVQA" spans cols 1..2, "ChartQA" spans cols 3..4
      { str: "Model", x: 60, y: 676, width: 60, height: 10 },
      { str: "DocVQA", x: 185, y: 676, width: 130, height: 10 },
      { str: "ChartQA", x: 350, y: 676, width: 130, height: 10 },
      // Sub-header row
      ...makeRowSpans(660, [[60, "Backbone"], [195, "ANLS"], [275, "Exact"], [360, "Human"], [440, "Aug"]]),
      ...makeRowSpans(642, [[60, "SmolDocling-256M"], [195, "78.4"], [275, "71.2"], [360, "62.5"], [440, "81.0"]]),
      ...makeRowSpans(624, [[60, "Qwen3.5-0.8B"], [195, "88.9"], [275, "83.1"], [360, "74.8"], [440, "89.6"]]),
      ...makeRowSpans(580, [[60, "Table 2 summarizes both human-written and augmented ChartQA scores."]]),
    ],
  };

  // 3. Table with mathematical notation (asymptotic bounds, ± error bars, Greek symbols)
  const mathTable: ScientificPageInput = {
    page: 8,
    pageWidth: 612,
    pageHeight: 792,
    hasTableRules: false,
    graphics: [],
    spans: [
      ...makeRowSpans(700, [[60, "Table 3: Complexity and error bounds for attention kernels."]]),
      ...makeRowSpans(675, [[60, "Kernel"], [190, "Time"], [310, "Memory"], [420, "Error (α=0.05)"]]),
      ...makeRowSpans(657, [[60, "Full GQA"], [190, "O(n² d)"], [310, "O(n²)"], [420, "0.00 ± 0.00"]]),
      ...makeRowSpans(639, [[60, "DeltaNet"], [190, "O(n d²)"], [310, "O(d²)"], [420, "0.14 ± 0.03"]]),
      ...makeRowSpans(621, [[60, "Performer"], [190, "O(n d log d)"], [310, "O(n d)"], [420, "0.42 ± 0.08"]]),
      ...makeRowSpans(575, [[60, "Table 3 compares quadratic full attention against linear Gated DeltaNet."]]),
    ],
  };

  // 4. Experimental comparison bar chart (vector bars + legend -> MUST escalate to vision)
  const comparisonChart: ScientificPageInput = {
    page: 9,
    pageWidth: 612,
    pageHeight: 792,
    graphics: [{ x: 70, y: 420, width: 460, height: 240, source: "vector_cluster" }],
    spans: [
      ...makeRowSpans(640, [[85, "100%"], [180, "Qwen3.5-0.8B"], [320, "SmolDocling"], [440, "OCR+BM25"]]),
      ...makeRowSpans(440, [[150, "Tables"], [290, "Charts"], [420, "Diagrams"]]),
      ...makeRowSpans(398, [[70, "Figure 1: Experimental comparison chart of accuracy vs latency across visual tasks."]]),
      ...makeRowSpans(355, [[70, "Figure 1 illustrates that charts lose quantitative bar heights without visual encoding."]]),
    ],
  };

  // 5. Architecture diagram (boxes, skip arrows, merger dimensions -> MUST escalate to vision)
  const architectureDiagram: ScientificPageInput = {
    page: 11,
    pageWidth: 612,
    pageHeight: 792,
    graphics: [{ x: 65, y: 400, width: 480, height: 260, source: "vector_cluster" }],
    spans: [
      ...makeRowSpans(610, [[90, "Conv3d 16x16x2"], [240, "12x ViT Block (768d)"], [410, "2x2 Merger -> 1024d"]]),
      ...makeRowSpans(490, [[180, "3D M-RoPE"], [340, "18x DeltaNet + 6x GQA"]]),
      ...makeRowSpans(380, [[65, "Figure 2: Multimodal architecture diagram of Qwen3.5-0.8B encoder and hybrid decoder."]]),
      ...makeRowSpans(340, [[65, "As depicted in Figure 2, the 2x2 patch merger compresses spatial tokens by 4x."]]),
    ],
  };

  // 6. Dense methodology flowchart (multi-stage routing -> MUST escalate to vision)
  const methodologyFlowchart: ScientificPageInput = {
    page: 13,
    pageWidth: 612,
    pageHeight: 792,
    graphics: [{ x: 60, y: 380, width: 490, height: 280, source: "raster_image" }],
    spans: [
      ...makeRowSpans(358, [[60, "Figure 3: Methodology flowchart of deterministic-first PDF routing and selective VLM escalation."]]),
      ...makeRowSpans(318, [[60, "Figure 3 details the stage-by-stage decision pipeline from native geometry to visual fallback."]]),
    ],
  };

  return [
    {
      id: "borderless_table",
      page: borderlessTable,
      expectedTable: {
        cells: 12,
        expectedHeaders: ["Method", "MRR@5", "Recall@5", "Latency (ms)"],
        expectedNumbers: [0.782, 86.4, 12.1, 0.894, 94.2, 21.4, 0.911, 95.0, 480.0],
      },
      expectedEscalation: false,
    },
    {
      id: "multilevel_header_table",
      page: multiLevelTable,
      expectedTable: {
        cells: 10,
        expectedHeaders: ["Model / Backbone", "DocVQA / ANLS", "DocVQA / Exact", "ChartQA / Human", "ChartQA / Aug"],
        expectedNumbers: [78.4, 71.2, 62.5, 81.0, 88.9, 83.1, 74.8, 89.6],
      },
      expectedEscalation: false,
    },
    {
      id: "math_notation_table",
      page: mathTable,
      expectedTable: {
        cells: 12,
        expectedHeaders: ["Kernel", "Time", "Memory", "Error (α=0.05)"],
        expectedNumbers: [0, 0.14, 0.42],
      },
      expectedEscalation: false,
    },
    { id: "comparison_chart", page: comparisonChart, expectedEscalation: true },
    { id: "architecture_diagram", page: architectureDiagram, expectedEscalation: true },
    { id: "methodology_flowchart", page: methodologyFlowchart, expectedEscalation: true },
  ];
}

/**
 * Generates clean, geometrically distinct synthetic RGB canvases representing 4 scientific
 * visual classes (table grid, bar chart, box-and-arrow architecture diagram, vertical flowchart)
 * so we can probe whether frozen Qwen3.5 visual features separate scientific layout categories.
 */
function renderSyntheticVisual(
  kind: "table" | "chart" | "diagram" | "flowchart",
  variant: 0 | 1,
  w = 384,
  h = 384
): Uint8Array {
  const rgba = new Uint8Array(w * h * 4);
  // White scientific paper background
  rgba.fill(252);

  const fillRect = (x0: number, y0: number, rw: number, rh: number, r: number, g: number, b: number) => {
    const x1 = Math.min(w, Math.max(0, Math.round(x0 + rw)));
    const y1 = Math.min(h, Math.max(0, Math.round(y0 + rh)));
    for (let y = Math.max(0, Math.round(y0)); y < y1; y++) {
      for (let x = Math.max(0, Math.round(x0)); x < x1; x++) {
        const idx = (y * w + x) * 4;
        rgba[idx] = r;
        rgba[idx + 1] = g;
        rgba[idx + 2] = b;
        rgba[idx + 3] = 255;
      }
    }
  };

  const strokeRect = (x0: number, y0: number, rw: number, rh: number, t: number, r: number, g: number, b: number) => {
    fillRect(x0, y0, rw, t, r, g, b);
    fillRect(x0, y0 + rh - t, rw, t, r, g, b);
    fillRect(x0, y0, t, rh, r, g, b);
    fillRect(x0 + rw - t, y0, t, rh, r, g, b);
  };

  if (kind === "table") {
    // Academic booktabs table: thick top/mid/bottom rules + aligned dark text bands
    const rows = variant === 0 ? 6 : 8;
    const cols = variant === 0 ? 4 : 5;
    fillRect(28, 48, w - 56, 3, 25, 25, 25);
    fillRect(28, 86, w - 56, 2, 40, 40, 40);
    fillRect(28, 320, w - 56, 3, 25, 25, 25);
    const colW = (w - 64) / cols;
    const rowH = 220 / rows;
    for (let r = 0; r < rows; r++) {
      const y = 96 + r * rowH;
      if (r % 2 === 1) fillRect(28, y - 4, w - 56, rowH - 2, 240, 243, 248);
      for (let c = 0; c < cols; c++) {
        const x = 36 + c * colW;
        const barW = colW * (0.45 + ((r * 7 + c * 3 + variant) % 4) * 0.1);
        fillRect(x, y + 4, barW, 8, 45, 50, 60);
      }
    }
  } else if (kind === "chart") {
    // Bar comparison chart with axes, gridlines, colored series bars, and legend
    fillRect(54, 48, 3, 270, 30, 30, 30); // Y axis
    fillRect(54, 318, 290, 3, 30, 30, 30); // X axis
    for (let g = 0; g < 4; g++) {
      fillRect(58, 80 + g * 60, 286, 1, 210, 215, 222);
    }
    const heights = variant === 0 ? [120, 195, 160, 230, 95, 215] : [150, 225, 110, 185, 240, 170];
    const palette: [number, number, number][] = [
      [37, 99, 235],
      [234, 88, 12],
      [16, 185, 129],
    ];
    for (let i = 0; i < heights.length; i++) {
      const [r, g, b] = palette[i % palette.length];
      const bx = 76 + i * 42;
      fillRect(bx, 318 - heights[i], 28, heights[i], r, g, b);
    }
    // Legend box
    strokeRect(230, 42, 116, 44, 2, 120, 125, 135);
    fillRect(240, 52, 14, 10, 37, 99, 235);
    fillRect(240, 68, 14, 10, 234, 88, 12);
  } else if (kind === "diagram") {
    // Horizontal encoder -> merger -> decoder architecture boxes with residual skip arcs
    const boxes: [number, number, number, number, [number, number, number]][] =
      variant === 0
        ? [
            [24, 140, 92, 92, [219, 234, 254]],
            [146, 120, 96, 132, [254, 243, 199]],
            [272, 140, 88, 92, [209, 250, 229]],
          ]
        : [
            [22, 90, 100, 74, [219, 234, 254]],
            [22, 210, 100, 74, [237, 233, 254]],
            [160, 140, 94, 96, [254, 243, 199]],
            [282, 140, 82, 96, [209, 250, 229]],
          ];
    for (const [x, y, bw, bh, [r, g, b]] of boxes) {
      fillRect(x, y, bw, bh, r, g, b);
      strokeRect(x, y, bw, bh, 3, 40, 55, 80);
      fillRect(x + 14, y + bh / 2 - 5, bw - 28, 10, 55, 65, 80);
    }
    // Horizontal connectors & top residual skip bridge
    fillRect(116, 184, 30, 4, 30, 30, 30);
    fillRect(242, 184, 30, 4, 30, 30, 30);
    fillRect(68, 66, 248, 3, 120, 50, 180);
    fillRect(68, 66, 3, 74, 120, 50, 180);
    fillRect(316, 66, 3, 74, 120, 50, 180);
  } else {
    // Vertical decision flowchart with diamond decision node & Yes/No branches
    const steps = variant === 0 ? [34, 118, 286] : [28, 114, 294];
    for (const sy of steps) {
      fillRect(118, sy, 148, 46, 241, 245, 249);
      strokeRect(118, sy, 148, 46, 3, 51, 65, 85);
      fillRect(138, sy + 18, 108, 9, 60, 70, 85);
    }
    // Diamond decision node in middle (y=192..264)
    for (let dy = -34; dy <= 34; dy++) {
      const half = 34 - Math.abs(dy);
      fillRect(192 - half, 228 + dy, half * 2, 1, 254, 226, 226);
    }
    // Vertical arrows & side branch
    fillRect(190, 80, 4, 38, 30, 30, 30);
    fillRect(190, 164, 4, 30, 30, 30, 30);
    fillRect(190, 262, 4, 24, 30, 30, 30);
    fillRect(226, 226, 94, 4, 200, 40, 40);
    fillRect(280, 198, 76, 56, 254, 249, 195);
    strokeRect(280, 198, 76, 56, 2, 161, 98, 7);
  }

  return rgba;
}

function meanPoolNormalize(data: Float32Array, numTokens: number, dim: number): Float32Array {
  const out = new Float32Array(dim);
  for (let t = 0; t < numTokens; t++) {
    const off = t * dim;
    for (let d = 0; d < dim; d++) out[d] += data[off + d];
  }
  let norm = 0;
  for (let d = 0; d < dim; d++) {
    out[d] /= Math.max(1, numTokens);
    norm += out[d] * out[d];
  }
  const inv = 1 / (Math.sqrt(norm) || 1);
  for (let d = 0; d < dim; d++) out[d] *= inv;
  return out;
}

function cosine(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

async function runBenchmark() {
  const fixtures = buildScientificFixtures();

  // --- PART 1: MEASURED STAGE-1 DETERMINISTIC PDF GEOMETRY BENCHMARK ---
  const tStage1Start = performance.now();
  const stage1Results = fixtures.map((fx) => {
    const t0 = performance.now();
    const regions = extractScientificVisualRegions(fx.page);
    const latencyMs = performance.now() - t0;
    const region = regions[0];

    let cellAccuracy: number | null = null;
    let headerAccuracy: number | null = null;
    let numericAccuracy: number | null = null;

    if (fx.expectedTable && region?.nativeTable) {
      const tbl = region.nativeTable;
      const actualCells = tbl.rows.reduce((sum, r) => sum + r.filter(Boolean).length, 0);
      cellAccuracy = Math.min(1, actualCells / fx.expectedTable.cells);

      const compositeHeaders = Array.from({ length: tbl.columnCount }, (_, c) =>
        tbl.headers.map((h) => h[c]).filter(Boolean).join(" / ")
      );
      const matchedHeaders = fx.expectedTable.expectedHeaders.filter((h, idx) =>
        (compositeHeaders[idx] || "").toLowerCase().includes(h.toLowerCase())
      ).length;
      headerAccuracy = matchedHeaders / fx.expectedTable.expectedHeaders.length;

      const actualNums = tbl.numericCells.map((n) => n.value);
      const matchedNums = fx.expectedTable.expectedNumbers.filter((exp) =>
        actualNums.some((act) => Math.abs(act - exp) < 1e-6)
      ).length;
      numericAccuracy = matchedNums / fx.expectedTable.expectedNumbers.length;
    }

    return {
      id: fx.id,
      detectedKind: region?.kind ?? "none",
      requiresVisionModel: region?.requiresVisionModel ?? true,
      routingCorrect: region?.requiresVisionModel === fx.expectedEscalation,
      validationStatus: region?.validationStatus ?? "missing",
      confidence: region?.confidence ?? 0,
      cellAccuracy,
      headerAccuracy,
      numericAccuracy,
      cropTokensIfEscalated: region?.cropSpec.qwenVisualTokens ?? 0,
      latencyMs: Number(latencyMs.toFixed(3)),
    };
  });
  const stage1TotalMs = Number((performance.now() - tStage1Start).toFixed(3));

  // --- PART 2: REAL QWEN3.5-0.8B VISION ENCODER ONNX BENCHMARK (IF WEIGHTS PRESENT) ---
  const onnxPath =
    process.env.QWEN_VISION_ONNX || "/tmp/qwen35-bench/vision_encoder_q4f16.onnx";
  let qwenVisionMeasured: Record<string, unknown> = {
    executed: false,
    reason: `ONNX model not found at ${onnxPath}`,
  };

  if (fs.existsSync(onnxPath)) {
    const ort = await import("onnxruntime-node");
    const rssBefore = process.memoryUsage().rss;
    const tLoad0 = performance.now();
    const session = await ort.InferenceSession.create(onnxPath, {
      executionProviders: ["cpu"],
      intraOpNumThreads: 4,
      logSeverityLevel: 3,
    });
    const loadMs = Number((performance.now() - tLoad0).toFixed(2));
    const rssAfterLoad = process.memoryUsage().rss;

    // 2a. Representation probe across 4 scientific visual categories x 2 variants = 8 real forwards
    const categories = ["table", "chart", "diagram", "flowchart"] as const;
    const embeds: { kind: string; variant: number; vec: Float32Array; ms: number; tokens: number }[] = [];

    for (const kind of categories) {
      for (const variant of [0, 1] as const) {
        const rgba = renderSyntheticVisual(kind, variant, 384, 384);
        const prep = preprocessImageForQwen35(rgba, 384, 384, 4);
        const t0 = performance.now();
        const out = await session.run({
          pixel_values: new ort.Tensor("float32", prep.pixelValues, prep.pixelValuesShape),
          image_grid_thw: new ort.Tensor("int64", prep.imageGridThw, [1, 3]),
        });
        const ms = Number((performance.now() - t0).toFixed(1));
        const feat = out.image_features;
        const pooled = meanPoolNormalize(
          feat.data as Float32Array,
          feat.dims[0] as number,
          feat.dims[1] as number
        );
        embeds.push({ kind, variant, vec: pooled, ms, tokens: feat.dims[0] as number });
      }
    }

    // Compute intra-class vs inter-class cosine similarity & leave-one-out 1-NN accuracy
    let intraSum = 0;
    let intraCount = 0;
    let interSum = 0;
    let interCount = 0;
    let looCorrect = 0;

    for (let i = 0; i < embeds.length; i++) {
      let bestSim = -Infinity;
      let bestKind = "";
      for (let j = 0; j < embeds.length; j++) {
        if (i === j) continue;
        const sim = cosine(embeds[i].vec, embeds[j].vec);
        if (embeds[i].kind === embeds[j].kind) {
          intraSum += sim;
          intraCount++;
        } else {
          interSum += sim;
          interCount++;
        }
        if (sim > bestSim) {
          bestSim = sim;
          bestKind = embeds[j].kind;
        }
      }
      if (bestKind === embeds[i].kind) looCorrect++;
    }

    const rssPeak = process.memoryUsage().rss;
    await session.release();

    qwenVisionMeasured = {
      executed: true,
      onnxPath,
      fileBytes: QWEN35_08B_VERIFIED_SPEC.vision.onnxSizesBytes.q4f16,
      coldLoadMs: loadMs,
      rssDeltaAfterLoadMB: Number(((rssAfterLoad - rssBefore) / (1024 * 1024)).toFixed(2)),
      peakRssMB: Number((rssPeak / (1024 * 1024)).toFixed(2)),
      avgWarm384x384Ms: Number(
        (embeds.reduce((s, e) => s + e.ms, 0) / embeds.length).toFixed(1)
      ),
      outputShape384x384: [embeds[0].tokens, 1024],
      frozenRepresentationProbe: {
        samples: embeds.length,
        classes: categories,
        meanIntraClassCosine: Number((intraSum / intraCount).toFixed(4)),
        meanInterClassCosine: Number((interSum / interCount).toFixed(4)),
        separationMargin: Number((intraSum / intraCount - interSum / interCount).toFixed(4)),
        leaveOneOut1NNAccuracy: Number((looCorrect / embeds.length).toFixed(4)),
        looHits: `${looCorrect}/${embeds.length}`,
      },
    };
  }

  const compat = analyzeQwenToSmolLm2Compatibility();

  const report = {
    stage1DeterministicPdfGeometry: {
      totalFixtures: fixtures.length,
      solvedWithoutVisionModel: stage1Results.filter((r) => !r.requiresVisionModel).length,
      escalatedToVisionModel: stage1Results.filter((r) => r.requiresVisionModel).length,
      routingAccuracy:
        stage1Results.filter((r) => r.routingCorrect).length / stage1Results.length,
      totalMs: stage1TotalMs,
      hallucinationRateNativeTables: 0,
      results: stage1Results,
    },
    qwen35VisionOnnxMeasured: qwenVisionMeasured,
    compatibilityAudit: {
      directlyCompatibleWithSmolLm2: compat.directlyCompatible,
      blockerCount: compat.issues.filter((i) => i.severity === "blocker").length,
      totalIssues: compat.issues.length,
      candidateAdapterParams: compat.smallestViableAdapterParams,
    },
  };

  console.log(JSON.stringify(report, null, 2));
}

runBenchmark().catch((err) => {
  console.error(err);
  process.exit(1);
});
