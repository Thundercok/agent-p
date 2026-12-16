import { test } from "node:test";
import assert from "node:assert/strict";
import {
  QWEN35_08B_VERIFIED_SPEC,
  SMOLLM2_135M_VERIFIED_SPEC,
  analyzeQwenToSmolLm2Compatibility,
  preprocessImageForQwen35,
  snapQwen35Dimensions,
} from "../research/qwen-vision/qwenVisionSpec";
import { extractScientificVisualRegions } from "../research/qwen-vision/pdfVisualRegionExtractor";
import { buildScientificFixtures } from "../research/qwen-vision/benchmarkScientificVisuals";

test("verified Qwen3.5-0.8B parameter breakdown reconciles to exact safetensors totals", () => {
  const v = QWEN35_08B_VERIFIED_SPEC.vision.exactParams;
  const lm = QWEN35_08B_VERIFIED_SPEC.languageModel.exactParams;

  assert.equal(v.patchEmbed + v.posEmbed + v.blocks, v.backboneOnly);
  assert.equal(v.backboneOnly + v.merger, v.totalWithMerger);
  assert.equal(v.totalWithMerger, 100_592_896);

  assert.equal(
    lm.embedTokensTied + lm.linearAttn + lm.fullAttn + lm.mlpAndNorms,
    lm.totalLanguageModel
  );
  assert.equal(
    v.totalWithMerger + lm.totalLanguageModel + lm.mtpHeadNotNeededForInference,
    QWEN35_08B_VERIFIED_SPEC.totalCheckpointParams
  );
  assert.equal(SMOLLM2_135M_VERIFIED_SPEC.hiddenSize, 576);
  assert.notEqual(
    QWEN35_08B_VERIFIED_SPEC.vision.outHiddenSize,
    SMOLLM2_135M_VERIFIED_SPEC.hiddenSize
  );
});

test("Qwen3.5 image preprocessor snaps dimensions to multiples of 32 and emits exact [N, 1536] + grid_thw", () => {
  const snapped = snapQwen35Dimensions(500, 330);
  assert.equal(snapped.width % 32, 0);
  assert.equal(snapped.height % 32, 0);
  assert.equal(snapped.numVisualTokens, (snapped.gridH * snapped.gridW) / 4);

  // Constant mid-gray RGBA pixel (127.5 ~ 128) normalizes near 0; white (255) normalizes to +1; black (0) to -1
  const w = 64;
  const h = 64;
  const rgba = new Uint8Array(w * h * 4);
  rgba.fill(255);
  // Make top-left 16x16 patch black (0,0,0)
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const idx = (y * w + x) * 4;
      rgba[idx] = 0;
      rgba[idx + 1] = 0;
      rgba[idx + 2] = 0;
    }
  }

  const out = preprocessImageForQwen35(rgba, w, h, 4, { minPixels: 4096, maxPixels: 65_536 });
  assert.equal(out.resizedWidth, 64);
  assert.equal(out.resizedHeight, 64);
  assert.deepEqual(out.pixelValuesShape, [16, 1536]); // (64/16)*(64/16) = 16 patches
  assert.deepEqual(Array.from(out.imageGridThw), [1n, 4n, 4n]);
  assert.equal(out.numVisualTokens, 4); // 16 / (2*2)

  // Patch 0 is top-left (all -1.0); Patch 1 is top-right of first 2x2 merge block (all +1.0)
  assert.equal(out.pixelValues[0], -1.0);
  assert.equal(out.pixelValues[1535], -1.0);
  assert.equal(out.pixelValues[1536], 1.0);
});

test("Stage-1 deterministic extractor solves native borderless, multi-level, and math tables without vision calls", () => {
  const fixtures = buildScientificFixtures();
  const tableFixtures = fixtures.filter((f) => !f.expectedEscalation);
  assert.equal(tableFixtures.length, 3);

  for (const fx of tableFixtures) {
    const regions = extractScientificVisualRegions(fx.page);
    assert.equal(regions.length, 1, `${fx.id} should produce 1 region`);
    const r = regions[0];
    assert.equal(r.kind, "table");
    assert.equal(r.requiresVisionModel, false, `${fx.id} must NOT invoke a vision model`);
    assert.equal(r.validationStatus, "validated_native");
    assert.ok(r.nativeTable, `${fx.id} must include structured nativeTable`);
    assert.ok(r.caption.length > 0 && r.surroundingText.length > 0 && r.page === fx.page.page);
    assert.ok(r.bbox.width > 0 && r.bbox.height > 0);
  }

  // Verify multi-level super-header association ("DocVQA / ANLS", "ChartQA / Aug")
  const multi = extractScientificVisualRegions(fixtures[1].page)[0].nativeTable!;
  assert.equal(multi.headers.length, 2);
  assert.ok(
    multi.numericCells.some((c) => c.header === "DocVQA / ANLS" && c.value === 88.9),
    `expected DocVQA / ANLS = 88.9, got ${JSON.stringify(multi.numericCells)}`
  );
  assert.ok(
    multi.numericCells.some((c) => c.header === "ChartQA / Aug" && c.value === 89.6),
    `expected ChartQA / Aug = 89.6`
  );

  // Verify math notation preserved in Table 3
  const mathTbl = extractScientificVisualRegions(fixtures[2].page)[0].nativeTable!;
  assert.equal(mathTbl.hasMathNotation, true);
  assert.ok(mathTbl.rows.some((r) => r.includes("O(n² d)")));
});

test("Stage-1 escalates charts, architecture diagrams, and flowcharts with full provenance and snapped cropSpec", () => {
  const fixtures = buildScientificFixtures();
  const visualFixtures = fixtures.filter((f) => f.expectedEscalation);
  assert.equal(visualFixtures.length, 3);

  const expectedKinds = ["chart", "architecture_diagram", "methodology_flowchart"];
  visualFixtures.forEach((fx, idx) => {
    const regions = extractScientificVisualRegions(fx.page);
    assert.equal(regions.length, 1);
    const r = regions[0];
    assert.equal(r.kind, expectedKinds[idx]);
    assert.equal(r.requiresVisionModel, true);
    assert.equal(r.validationStatus, "needs_vision_fallback");
    assert.equal(r.cropSpec.renderWidth % 32, 0);
    assert.equal(r.cropSpec.renderHeight % 32, 0);
    assert.ok(r.cropSpec.qwenVisualTokens > 0);
    assert.ok(r.caption.includes(`Figure ${idx + 1}`));
  });
});

test("compatibility audit proves SmolLM2-135M cannot directly consume Qwen3.5 visual tokens", () => {
  const compat = analyzeQwenToSmolLm2Compatibility();
  assert.equal(compat.directlyCompatible, false);
  const axes = new Set(compat.issues.map((i) => i.axis));
  assert.ok(axes.has("dimension"));
  assert.ok(axes.has("semantic_manifold"));
  assert.ok(axes.has("positional_encoding"));
  assert.ok(axes.has("tokenizer_protocol"));
  assert.ok(compat.smallestViableAdapterParams.twoLayerMlpFromPostMerger1024To576 > 1_600_000);
});
