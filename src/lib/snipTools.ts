import { t } from "./i18n";

export const MIN_SNIP_BOX_PX = 18;
export const MAX_SNIPS_PER_DOC = 40;
export const MAX_SNIP_DATA_URL_CHARS = 220_000;
export const DEFAULT_SPLIT_RATIO = 0.4;
export const MIN_SPLIT_RATIO = 0.26;
export const MAX_SPLIT_RATIO = 0.56;

export interface CssRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface CanvasPixelRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/**
 * Normalizes a drag marquee defined by two points into a clamped CSS-pixel box
 * inside `[0, containerW] x [0, containerH]`.
 */
export function normalizeSelectionRect(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  containerW: number,
  containerH: number
): CssRect {
  const maxW = Math.max(0, containerW);
  const maxH = Math.max(0, containerH);
  const clampX = (x: number) => Math.max(0, Math.min(maxW, x));
  const clampY = (y: number) => Math.max(0, Math.min(maxH, y));

  const x1 = clampX(startX);
  const y1 = clampY(startY);
  const x2 = clampX(endX);
  const y2 = clampY(endY);

  return {
    left: Math.min(x1, x2),
    top: Math.min(y1, y2),
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
  };
}

export function isValidSnipRect(rect: CssRect): boolean {
  return rect.width >= MIN_SNIP_BOX_PX && rect.height >= MIN_SNIP_BOX_PX;
}

/**
 * Maps a CSS-pixel selection rectangle onto physical DPR-scaled `<canvas>` backing pixels
 * so equations, subscripts, and fine figure labels stay razor-sharp.
 */
export function mapRectToCanvasPixels(
  rect: CssRect,
  cssWidth: number,
  cssHeight: number,
  canvasWidth: number,
  canvasHeight: number
): CanvasPixelRect | null {
  if (cssWidth <= 0 || cssHeight <= 0 || canvasWidth <= 0 || canvasHeight <= 0) {
    return null;
  }
  const scaleX = canvasWidth / cssWidth;
  const scaleY = canvasHeight / cssHeight;

  const sx = Math.max(0, Math.min(canvasWidth - 1, Math.round(rect.left * scaleX)));
  const sy = Math.max(0, Math.min(canvasHeight - 1, Math.round(rect.top * scaleY)));
  const ex = Math.max(sx + 1, Math.min(canvasWidth, Math.round((rect.left + rect.width) * scaleX)));
  const ey = Math.max(sy + 1, Math.min(canvasHeight, Math.round((rect.top + rect.height) * scaleY)));

  const sw = ex - sx;
  const sh = ey - sy;
  if (sw < 4 || sh < 4) return null;
  return { sx, sy, sw, sh };
}

export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return DEFAULT_SPLIT_RATIO;
  return Math.max(MIN_SPLIT_RATIO, Math.min(MAX_SPLIT_RATIO, ratio));
}

export function defaultSnipLabel(
  page: number,
  indexOnPage: number,
  printedLabel?: string
): string {
  const pageTag =
    printedLabel && printedLabel !== String(page)
      ? printedLabel
      : t("p. {n}", { n: page });
  return `${pageTag} · ${t("Snip {n}", { n: Math.max(1, indexOnPage) })}`;
}

/**
 * Crops the selected region directly from an already-rendered PDF page `<canvas>`
 * with zero extra PDF.js work, encoding as compact WebP (or PNG fallback) under storage limits.
 */
export function cropCanvasRegionToDataUrl(
  sourceCanvas: HTMLCanvasElement,
  rect: CssRect,
  cssWidth: number,
  cssHeight: number,
  maxOutputWidth = 960
): { dataUrl: string; width: number; height: number } | null {
  const px = mapRectToCanvasPixels(
    rect,
    cssWidth,
    cssHeight,
    sourceCanvas.width,
    sourceCanvas.height
  );
  if (!px) return null;

  const outScale = px.sw > maxOutputWidth ? maxOutputWidth / px.sw : 1;
  const outW = Math.max(1, Math.round(px.sw * outScale));
  const outH = Math.max(1, Math.round(px.sh * outScale));

  const out = document.createElement("canvas");
  out.width = outW;
  out.height = outH;
  const ctx = out.getContext("2d");
  if (!ctx) return null;

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(sourceCanvas, px.sx, px.sy, px.sw, px.sh, 0, 0, outW, outH);

  let dataUrl = "";
  try {
    dataUrl = out.toDataURL("image/webp", 0.88);
    if (!dataUrl.startsWith("data:image/webp")) {
      dataUrl = out.toDataURL("image/png");
    }
    if (dataUrl.length > MAX_SNIP_DATA_URL_CHARS) {
      dataUrl = out.toDataURL("image/jpeg", 0.82);
    }
  } catch {
    return null;
  } finally {
    out.width = 0;
    out.height = 0;
  }

  if (!dataUrl || dataUrl.length > MAX_SNIP_DATA_URL_CHARS) return null;
  return { dataUrl, width: outW, height: outH };
}
