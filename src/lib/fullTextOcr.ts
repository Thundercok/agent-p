import type { PDFDocumentProxy } from "pdfjs-dist";
import { OcrUnavailableError, type ImageOcr } from "./fullTextExport";
import { findImageRegions, type Rect } from "./imageRegions";
import { pictureText, type OcrWord } from "./imageText";
import { LocalOcrClient, type OcrLangCode } from "./ocrEngine";
import { loadPdfjs } from "./pdfEngine";

/** Pictures are read at about 300 DPI; PDF user space is 72 per inch. */
const OCR_DPI = 300;
const MAX_REGION_PIXELS = 16_000_000;

export interface ImageOcrHandle {
  ocr: ImageOcr;
  /** Ends the OCR worker and frees its memory. */
  dispose(): void;
}

/**
 * The OCR the full-text export uses, built only when the reader ticked "read text in images".
 * Nothing is downloaded until a page needs it: a document with no big picture never loads the engine.
 */
export function createImageOcr(options: {
  pdf: PDFDocumentProxy;
  lang: OcrLangCode;
  signal?: AbortSignal;
  onEngineLoading?: (pct: number) => void;
}): ImageOcrHandle {
  const { pdf, lang, signal, onEngineLoading } = options;
  const client = new LocalOcrClient({
    idleUnloadMs: 0,
    onStateChange: (s) => {
      if (s.phase === "preloading") onEngineLoading?.(s.downloadPct);
    },
  });

  let engine: Promise<void> | null = null;
  const ensureEngine = (): Promise<void> => {
    engine ??= client.preload(lang).then(
      () => undefined,
      (err) => {
        throw new OcrUnavailableError(err instanceof Error ? err.message : String(err));
      }
    );
    return engine;
  };

  const ocr: ImageOcr = {
    signal,
    async readScanned(n) {
      await ensureEngine();
      const page = await client.recognizePage(pdf, n, lang);
      return page?.text.trim() ?? "";
    },
    async readImages(n, pageText) {
      const page = await pdf.getPage(n);
      try {
        const { OPS } = await loadPdfjs();
        const opList = await page.getOperatorList();
        const [x0, y0, x1, y1] = page.view;
        const regions = findImageRegions(opList, OPS, { x0, y0, x1, y1 });
        if (regions.length === 0) return "";
        await ensureEngine();
        const read: OcrWord[][][] = [];
        for (const region of regions) {
          if (signal?.aborted) break;
          const canvas = await renderRegion(page, region);
          try {
            read.push(await client.recognizeLines(canvas, lang, { sparse: true }));
          } finally {
            canvas.width = 0;
            canvas.height = 0;
          }
        }
        return pictureText(read, pageText);
      } finally {
        page.cleanup();
      }
    },
  };

  return { ocr, dispose: () => client.dispose() };
}

type PdfPage = Awaited<ReturnType<PDFDocumentProxy["getPage"]>>;

/** Draws only `region` (PDF user space) of the page, at about 300 DPI. The caller releases the canvas. */
async function renderRegion(page: PdfPage, region: Rect): Promise<HTMLCanvasElement> {
  const pts = Math.max(1, (region.x1 - region.x0) * (region.y1 - region.y0));
  let scale = OCR_DPI / 72;
  if (pts * scale * scale > MAX_REGION_PIXELS) scale = Math.sqrt(MAX_REGION_PIXELS / pts);
  const viewport = page.getViewport({ scale });
  const [ax, ay, bx, by] = viewport.convertToViewportRectangle([region.x0, region.y0, region.x1, region.y1]);
  const left = Math.min(ax, bx);
  const top = Math.min(ay, by);

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(Math.abs(bx - ax)));
  canvas.height = Math.max(1, Math.ceil(Math.abs(by - ay)));
  try {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Canvas 2D context unavailable");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport, transform: [1, 0, 0, 1, -left, -top] }).promise;
    return canvas;
  } catch (err) {
    canvas.width = 0;
    canvas.height = 0;
    throw err;
  }
}
