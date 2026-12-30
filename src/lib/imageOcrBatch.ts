import type { LocalOcrClient, OcrLangCode } from "./ocrEngine";

export const MAX_IMAGE_OCR_DIM = 2200;

/**
 * Loads an image Blob/File onto a normalized offscreen canvas for crisp local Tesseract OCR.
 * Applies mild grayscale + contrast boost to improve photos of books, slides, and screenshots.
 */
export async function renderImageFileForOcr(file: File | Blob): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode image file"));
      el.src = url;
    });

    const natW = Math.max(1, img.naturalWidth || img.width);
    const natH = Math.max(1, img.naturalHeight || img.height);
    const scale = Math.min(1, MAX_IMAGE_OCR_DIM / Math.max(natW, natH));
    const width = Math.max(1, Math.round(natW * scale));
    const height = Math.max(1, Math.round(natH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Canvas 2D context unavailable");

    // White backing in case the image is a transparent PNG screenshot.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    try {
      const frame = ctx.getImageData(0, 0, width, height);
      const d = frame.data;
      for (let i = 0; i < d.length; i += 4) {
        const gray = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
        const stretched = Math.max(0, Math.min(255, (gray - 128) * 1.18 + 130));
        d[i] = stretched;
        d[i + 1] = stretched;
        d[i + 2] = stretched;
      }
      ctx.putImageData(frame, 0, 0);
    } catch {
      // Keep raw canvas draw if getImageData fails.
    }

    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function runLocalImageOcr(
  client: LocalOcrClient,
  file: File,
  lang: OcrLangCode
): Promise<{ text: string; confidence: number }> {
  const canvas = await renderImageFileForOcr(file);
  try {
    return await client.recognizeCanvas(canvas, lang);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
