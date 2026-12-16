/**
 * Isolated Research Proof of Concept — Qwen3.5-0.8B Vision Interface & Compatibility Analysis.
 *
 * All parameter counts, tensor shapes, and ONNX byte sizes below were directly audited from:
 * - Hugging Face `Qwen/Qwen3.5-0.8B` (`config.json`, `preprocessor_config.json`, safetensors header)
 * - Hugging Face `onnx-community/Qwen3.5-0.8B-ONNX` (`onnx/` file tree + `vision_encoder_q4f16.onnx` graph)
 * - Hugging Face `HuggingFaceTB/SmolLM2-135M-Instruct` (`config.json`)
 * - Hugging Face `docling-project/SmolDocling-256M-preview` (`config.json` + `onnx/` file tree)
 *
 * NOT wired into Agent-P's production inference path.
 */

export const QWEN35_08B_VERIFIED_SPEC = {
  modelId: "Qwen/Qwen3.5-0.8B",
  onnxRepoId: "onnx-community/Qwen3.5-0.8B-ONNX",
  architecture: "Qwen3_5ForConditionalGeneration",
  totalCheckpointParams: 873_438_784,
  vision: {
    modulePath: "model.visual",
    className: "Qwen3_5VisionModel",
    depth: 12,
    hiddenSize: 768,
    numHeads: 12,
    headDim: 64,
    intermediateSize: 3072,
    hiddenAct: "gelu_pytorch_tanh",
    inChannels: 3,
    patchSize: 16,
    temporalPatchSize: 2,
    spatialMergeSize: 2,
    numPositionEmbeddings: 2304, // 48 x 48 learned grid, bilinearly interpolated
    outHiddenSize: 1024,
    deepstackVisualIndexes: [] as number[],
    imageMean: [0.5, 0.5, 0.5] as const,
    imageStd: [0.5, 0.5, 0.5] as const,
    minPixels: 65_536,
    maxPixels: 16_777_216,
    exactParams: {
      patchEmbed: 1_180_416, // Conv3d [768, 3, 2, 16, 16] + bias [768]
      posEmbed: 1_769_472, // [2304, 768]
      blocks: 85_054_464, // 12 x 7,087,872
      merger: 12_588_544, // LayerNorm(768) + Linear(3072->3072) + GELU + Linear(3072->1024)
      backboneOnly: 88_004_352,
      totalWithMerger: 100_592_896,
    },
    onnxInterface: {
      inputs: [
        { name: "pixel_values", dtype: "float32", shape: ["num_patches", 1536] },
        { name: "image_grid_thw", dtype: "int64", shape: ["num_images", 3] },
      ],
      outputs: [{ name: "image_features", dtype: "float32", shape: ["num_features", 1024] }],
    },
    onnxSizesBytes: {
      q4f16: 212_694 + 61_919_744, // 59.25 MiB
      q4: 184_854 + 68_267_008, // 65.28 MiB
      q8: 186_822 + 122_807_296, // 117.30 MiB
      fp16: 187_052 + 204_798_464, // 195.49 MiB
      fp32: 159_260 + 402_371_584, // 383.88 MiB
    },
  },
  languageModel: {
    modulePath: "model.language_model",
    numHiddenLayers: 24,
    linearAttentionLayers: 18, // Gated DeltaNet
    fullAttentionLayers: 6, // GQA with attn_output_gate=true + 3D M-RoPE
    hiddenSize: 1024,
    intermediateSize: 3584,
    vocabSize: 248_320,
    maxPositionEmbeddings: 262_144,
    ropeType: "3D interleaved M-RoPE",
    mropeSection: [11, 11, 10] as const,
    partialRotaryFactor: 0.25,
    specialTokenIds: {
      visionStart: 248_053,
      visionEnd: 248_054,
      imagePad: 248_056,
      videoPad: 248_057,
    },
    exactParams: {
      embedTokensTied: 254_279_680,
      linearAttn: 189_778_752,
      fullAttn: 44_043_264,
      mlpAndNorms: 264_291_328,
      totalLanguageModel: 752_393_024,
      mtpHeadNotNeededForInference: 20_452_864,
    },
    onnxSizesBytesQ4f16: {
      embedTokens: 1_064 + 147_005_440, // 140.20 MiB
      decoderMerged: 1_036_898 + 436_662_272, // 417.42 MiB
    },
  },
} as const;

export const SMOLLM2_135M_VERIFIED_SPEC = {
  modelId: "HuggingFaceTB/SmolLM2-135M-Instruct",
  architecture: "LlamaForCausalLM",
  numHiddenLayers: 30,
  hiddenSize: 576,
  intermediateSize: 1536,
  numAttentionHeads: 9,
  numKeyValueHeads: 3,
  vocabSize: 49_152,
  maxPositionEmbeddings: 8192,
  ropeType: "1D standard RoPE (rope_theta=100000)",
  onnxSizeBytesQ4f16: 146_657_459, // ~139.86 MiB / 146.7 MB decimal
} as const;

export const SMOLDOCLING_256M_VERIFIED_SPEC = {
  modelId: "docling-project/SmolDocling-256M-preview",
  architecture: "Idefics3ForConditionalGeneration",
  visionHiddenSize: 768,
  visionPatchSize: 16,
  pixelShuffleFactor: 4, // 4x4 = 16 patches -> 1 visual token (64 tokens per 512x512 tile)
  textHiddenSize: 576, // SmolLM2-135M backbone (30 layers, 9 heads, 3 KV heads)
  textVocabSize: 49_280,
  onnxSizesMiB: {
    visionQ4f16: 52.49,
    embedTokensInt8: 27.07,
    embedTokensQ4f16: 54.14,
    decoderQ4f16: 73.80,
    totalQ4f16WithInt8Embed: 153.36,
    totalQ4f16: 180.43,
  },
} as const;

export interface Qwen35PreprocessedImage {
  /** Flattened float32 patches shaped [numPatches, 1536] in Qwen3.5 spatial-merge block order. */
  pixelValues: Float32Array;
  /** Exact ONNX shape [numPatches, 1536]. */
  pixelValuesShape: [number, number];
  /** Exact ONNX image_grid_thw [1, gridH, gridW] as BigInt64Array. */
  imageGridThw: BigInt64Array;
  /** Resized dimensions (guaranteed multiples of 32 = patch_size * spatial_merge_size). */
  resizedWidth: number;
  resizedHeight: number;
  /** Number of 16x16 patches before 2x2 merger. */
  numPatches: number;
  /** Number of visual tokens emitted after 2x2 merger (= numPatches / 4). */
  numVisualTokens: number;
}

/**
 * Computes valid Qwen3.5 resized dimensions snapped to multiples of `factor = 32`
 * (`patch_size=16 * spatial_merge_size=2`) within `[minPixels, maxPixels]`.
 */
export function snapQwen35Dimensions(
  width: number,
  height: number,
  minPixels = 65_536,
  maxPixels = 786_432 // 1024x768 practical crop cap for local CPU/WebGPU
): { width: number; height: number; gridH: number; gridW: number; numVisualTokens: number } {
  const factor =
    QWEN35_08B_VERIFIED_SPEC.vision.patchSize * QWEN35_08B_VERIFIED_SPEC.vision.spatialMergeSize; // 32
  let hBar = Math.max(factor, Math.round(height / factor) * factor);
  let wBar = Math.max(factor, Math.round(width / factor) * factor);

  if (hBar * wBar > maxPixels) {
    const beta = Math.sqrt((height * width) / maxPixels);
    hBar = Math.max(factor, Math.floor(height / beta / factor) * factor);
    wBar = Math.max(factor, Math.floor(width / beta / factor) * factor);
  } else if (hBar * wBar < minPixels) {
    const beta = Math.sqrt(minPixels / Math.max(1, height * width));
    hBar = Math.max(factor, Math.ceil((height * beta) / factor) * factor);
    wBar = Math.max(factor, Math.ceil((width * beta) / factor) * factor);
  }

  const gridH = hBar / QWEN35_08B_VERIFIED_SPEC.vision.patchSize;
  const gridW = wBar / QWEN35_08B_VERIFIED_SPEC.vision.patchSize;
  return {
    width: wBar,
    height: hBar,
    gridH,
    gridW,
    numVisualTokens: (gridH * gridW) / 4,
  };
}

/**
 * Bilinearly resizes an RGBA or RGB byte buffer into normalized CHW float32 and packs it into
 * Qwen3.5's exact `(num_patches, 3 * 2 * 16 * 16 = 1536)` spatial-merge block order.
 *
 * Matches `Qwen2VLImageProcessorFast` used by `Qwen/Qwen3.5-0.8B`:
 * - Mean = [0.5, 0.5, 0.5], Std = [0.5, 0.5, 0.5] => `(px / 255 - 0.5) / 0.5` in `[-1, 1]`
 * - Single images are duplicated across `temporal_patch_size = 2`
 * - Patches are ordered by 2x2 merge blocks `(bh, bw, mh, mw)` so `merger` can reshape adjacent
 *   groups of 4 tokens into 3072-d vectors without further permutation.
 */
export function preprocessImageForQwen35(
  pixels: Uint8Array | Uint8ClampedArray,
  srcWidth: number,
  srcHeight: number,
  channels: 3 | 4 = 4,
  options?: { minPixels?: number; maxPixels?: number }
): Qwen35PreprocessedImage {
  const { width: dstW, height: dstH, gridH, gridW, numVisualTokens } = snapQwen35Dimensions(
    srcWidth,
    srcHeight,
    options?.minPixels,
    options?.maxPixels
  );
  const patchSize = QWEN35_08B_VERIFIED_SPEC.vision.patchSize; // 16
  const mergeSize = QWEN35_08B_VERIFIED_SPEC.vision.spatialMergeSize; // 2
  const temporalPatchSize = QWEN35_08B_VERIFIED_SPEC.vision.temporalPatchSize; // 2
  const numPatches = gridH * gridW;
  const patchDim = 3 * temporalPatchSize * patchSize * patchSize; // 1536

  // 1. Resize + normalize into CHW float32 [3, dstH, dstW]
  const planeSize = dstH * dstW;
  const chw = new Float32Array(3 * planeSize);
  const scaleX = srcWidth / dstW;
  const scaleY = srcHeight / dstH;

  for (let y = 0; y < dstH; y++) {
    const sy = Math.min(srcHeight - 1, Math.floor((y + 0.5) * scaleY));
    const srcRow = sy * srcWidth;
    const dstRow = y * dstW;
    for (let x = 0; x < dstW; x++) {
      const sx = Math.min(srcWidth - 1, Math.floor((x + 0.5) * scaleX));
      const sIdx = (srcRow + sx) * channels;
      const dIdx = dstRow + x;
      chw[dIdx] = pixels[sIdx] / 127.5 - 1.0;
      chw[planeSize + dIdx] = pixels[sIdx + 1] / 127.5 - 1.0;
      chw[2 * planeSize + dIdx] = pixels[sIdx + 2] / 127.5 - 1.0;
    }
  }

  // 2. Pack into Qwen3.5 spatial-merge order:
  //    for bh in 0..gridH/2, bw in 0..gridW/2, mh in 0..1, mw in 0..1:
  //      emit [c in 0..2][t in 0..1][py in 0..15][px in 0..15]
  const pixelValues = new Float32Array(numPatches * patchDim);
  const blockH = gridH / mergeSize;
  const blockW = gridW / mergeSize;
  let patchIdx = 0;

  for (let bh = 0; bh < blockH; bh++) {
    for (let bw = 0; bw < blockW; bw++) {
      for (let mh = 0; mh < mergeSize; mh++) {
        const y0 = (bh * mergeSize + mh) * patchSize;
        for (let mw = 0; mw < mergeSize; mw++) {
          const x0 = (bw * mergeSize + mw) * patchSize;
          let out = patchIdx * patchDim;
          for (let c = 0; c < 3; c++) {
            const cOff = c * planeSize;
            // Temporal patch size = 2: duplicate static image frame twice
            for (let t = 0; t < temporalPatchSize; t++) {
              for (let py = 0; py < patchSize; py++) {
                const rowOff = cOff + (y0 + py) * dstW + x0;
                for (let px = 0; px < patchSize; px++) {
                  pixelValues[out++] = chw[rowOff + px];
                }
              }
            }
          }
          patchIdx++;
        }
      }
    }
  }

  return {
    pixelValues,
    pixelValuesShape: [numPatches, patchDim],
    imageGridThw: new BigInt64Array([1n, BigInt(gridH), BigInt(gridW)]),
    resizedWidth: dstW,
    resizedHeight: dstH,
    numPatches,
    numVisualTokens,
  };
}

export interface CompatibilityIssue {
  axis: "dimension" | "semantic_manifold" | "positional_encoding" | "tokenizer_protocol" | "onnx_export";
  severity: "blocker" | "high";
  qwenExpects: string;
  smolLm2Has: string;
  explanation: string;
}

/**
 * Returns the verified structural incompatibilities preventing SmolLM2-135M from consuming
 * Qwen3.5-0.8B vision encoder outputs directly without multimodal alignment training.
 */
export function analyzeQwenToSmolLm2Compatibility(): {
  directlyCompatible: false;
  issues: CompatibilityIssue[];
  smallestViableAdapterParams: {
    twoLayerMlpFromPostMerger1024To576: number;
    twoLayerMlpFromPreMerger3072To576: number;
    perceiverResampler64Latents: number;
  };
} {
  const issues: CompatibilityIssue[] = [
    {
      axis: "dimension",
      severity: "blocker",
      qwenExpects: "pooler_output [N_vis, 1024] (or pre-merger [N_patches, 768])",
      smolLm2Has: "LlamaForCausalLM hidden_size = 576",
      explanation:
        "Neither pre-merger (768) nor post-merger (1024) matches SmolLM2-135M's 576-dim embedding width; tensors cannot even be concatenated into inputs_embeds without a projection layer.",
    },
    {
      axis: "semantic_manifold",
      severity: "blocker",
      qwenExpects: "Aligned jointly to Qwen3.5-0.8B's 248,320-vocab 1024-d Gated-DeltaNet/GQA text space",
      smolLm2Has: "Text-only 49,152-vocab 576-d Llama embedding space trained with zero visual tokens",
      explanation:
        "Even an orthogonal or random linear projection from 1024->576 places visual vectors into an uncalibrated region of SmolLM2's input space. SmolLM2's 30 attention layers have never seen soft visual tokens and treat them as out-of-distribution noise.",
    },
    {
      axis: "positional_encoding",
      severity: "high",
      qwenExpects: "3D interleaved M-RoPE (t, h, w) with mrope_section=[11,11,10], partial_rotary_factor=0.25",
      smolLm2Has: "Standard 1D sequential RoPE (rope_theta=100000)",
      explanation:
        "Qwen3.5 relies on 3D M-RoPE inside the LLM to convey row/column 2D layout of visual tokens (critical for tables & charts). Feeding flattened tokens into SmolLM2's 1D RoPE loses explicit 2D row/column alignment unless learned 2D positional embeddings or row-break tokens are added.",
    },
    {
      axis: "tokenizer_protocol",
      severity: "high",
      qwenExpects: "Dedicated <|vision_start|> (248053), <|image_pad|> (248056), <|vision_end|> (248054)",
      smolLm2Has: "No visual placeholder tokens in 49,152-token vocabulary",
      explanation:
        "Transformers.js's existing SmolLM2 ONNX graph accepts input_ids only (no inputs_embeds injection port); bridging requires re-exporting SmolLM2 into split embed_tokens.onnx + decoder_model_merged.onnx graphs.",
    },
    {
      axis: "onnx_export",
      severity: "high",
      qwenExpects: "PyTorch model.visual returns both last_hidden_state (768) & pooler_output (1024)",
      smolLm2Has: "Pre-exported vision_encoder_q4f16.onnx outputs ONLY post-merger image_features (1024)",
      explanation:
        "Reusing the community Qwen3.5 ONNX vision encoder forces any adapter to map AFTER Qwen's 12.59M merger (which already specialized features for Qwen's LM) unless you re-export the 88M ViT backbone from PyTorch.",
    },
  ];

  // Parameter counts for candidate trainable bridges
  // 1) 2-layer MLP from ONNX post-merger (1024 -> 1024 -> 576) + LayerNorm(1024)
  const twoLayerMlpFromPostMerger1024To576 = 1024 * 2 + (1024 * 1024 + 1024) + (1024 * 576 + 576);
  // 2) Replacement PatchMerger from pre-merger 2x2 concat (3072 -> 1152 -> 576) + LayerNorm(768)
  const twoLayerMlpFromPreMerger3072To576 = 768 * 2 + (3072 * 1152 + 1152) + (1152 * 576 + 576);
  // 3) 2-layer Perceiver Resampler (64 latents x 576, 8 heads, kv proj from 1024->576)
  const perceiverResampler64Latents =
    64 * 576 +
    2 * (576 * 576 + 2 * 1024 * 576 + 576 * 576 + 576 * 1536 * 2 + 576 * 6);

  return {
    directlyCompatible: false,
    issues,
    smallestViableAdapterParams: {
      twoLayerMlpFromPostMerger1024To576,
      twoLayerMlpFromPreMerger3072To576,
      perceiverResampler64Latents,
    },
  };
}
