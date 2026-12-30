import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import {
  ArrowLeftRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  Minus,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Scissors,
  Trash2,
  X,
} from "lucide-react";
import type { SavedSnip } from "../types";
import { effectiveRotation } from "../lib/viewerLayout";
import { resolvePageInput } from "../lib/pageInput";
import {
  clampSplitRatio,
  cropCanvasRegionToDataUrl,
  DEFAULT_SPLIT_RATIO,
  isValidSnipRect,
  normalizeSelectionRect,
  type CssRect,
} from "../lib/snipTools";
import { friendlyModelError } from "../lib/aiText";
import { FormulaReader } from "../lib/formulaReader";
import { getModelConsent, setModelConsent } from "../lib/modelConsent";
import { t, useLang } from "../lib/i18n";
import { SnipFormulaBar, type FormulaJob } from "./SnipFormulaBar";

export type SplitPaneTab = "page" | "snips";

export interface SplitReferencePaneProps {
  open: boolean;
  tab: SplitPaneTab;
  pdfProxy: PDFDocumentProxy;
  referencePage: number;
  mainPage: number;
  pageLabels: string[];
  rotation: number;
  nightPaper: boolean;
  snips: SavedSnip[];
  snipMode: boolean;
  splitRatio: number;
  onChangeTab: (tab: SplitPaneTab) => void;
  onChangeReferencePage: (page: number) => void;
  onSwapWithMain: () => void;
  onJumpMainToPage: (page: number) => void;
  onSyncFromMain: () => void;
  onToggleSnipMode: () => void;
  onCaptureSnip: (page: number, dataUrl: string, width: number, height: number) => void;
  onRenameSnip: (id: string, label: string) => void;
  onTogglePinSnip: (id: string) => void;
  onDeleteSnip: (id: string) => void;
  onCopySnipFeedback: (copied: boolean) => void;
  onSaveSnipLatex: (id: string, latex: string) => void;
  onCopyLatexFeedback: (copied: boolean) => void;
  onResizeRatio: (ratio: number) => void;
  onClose: () => void;
}

const MIN_REF_ZOOM = 0.55;
const MAX_REF_ZOOM = 2.6;

async function copyDataUrlImage(dataUrl: string): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.clipboard) return false;
  try {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    const CItem = (window as unknown as { ClipboardItem?: typeof ClipboardItem }).ClipboardItem;
    if (CItem && navigator.clipboard.write) {
      // Clipboard API requires image/png on most browsers; convert if WebP/JPEG
      let pngBlob = blob;
      if (blob.type !== "image/png") {
        const img = new Image();
        const loaded = new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error("img load failed"));
        });
        img.src = dataUrl;
        await loaded;
        const c = document.createElement("canvas");
        c.width = img.naturalWidth || 1;
        c.height = img.naturalHeight || 1;
        const ctx = c.getContext("2d");
        if (ctx) {
          ctx.drawImage(img, 0, 0);
          const converted = await new Promise<Blob | null>((resolve) =>
            c.toBlob((b) => resolve(b), "image/png")
          );
          if (converted) pngBlob = converted;
        }
        c.width = 0;
        c.height = 0;
      }
      await navigator.clipboard.write([new CItem({ "image/png": pngBlob })]);
      return true;
    }
  } catch {
    // Fallback below
  }
  return false;
}

export const SplitReferencePane: React.FC<SplitReferencePaneProps> = ({
  open,
  tab,
  pdfProxy,
  referencePage,
  mainPage,
  pageLabels,
  rotation,
  nightPaper,
  snips,
  snipMode,
  splitRatio,
  onChangeTab,
  onChangeReferencePage,
  onSwapWithMain,
  onJumpMainToPage,
  onSyncFromMain,
  onToggleSnipMode,
  onCaptureSnip,
  onRenameSnip,
  onTogglePinSnip,
  onDeleteSnip,
  onCopySnipFeedback,
  onSaveSnipLatex,
  onCopyLatexFeedback,
  onResizeRatio,
  onClose,
}) => {
  useLang();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pageBoxRef = useRef<HTMLDivElement | null>(null);

  const [refZoom, setRefZoom] = useState<number>(1);
  const [autoFit, setAutoFit] = useState<boolean>(true);
  const [pageInput, setPageInput] = useState<string>(String(referencePage));
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({ w: 360, h: 480 });
  const [baseDims, setBaseDims] = useState<{ w: number; h: number }>({ w: 612, h: 792 });
  const [isResizing, setIsResizing] = useState(false);

  // Snip marquee state when user drags directly on the split reference page
  const [dragRect, setDragRect] = useState<CssRect | null>(null);
  const dragOriginRef = useRef<{ x: number; y: number } | null>(null);

  // Inline snip rename & copied confirmation state
  const [editingSnipId, setEditingSnipId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState<string>("");
  const [copiedSnipId, setCopiedSnipId] = useState<string | null>(null);
  const [expandedSnipId, setExpandedSnipId] = useState<string | null>(null);

  const [formulaJob, setFormulaJob] = useState<FormulaJob | null>(null);
  const formulaReaderRef = useRef<FormulaReader | null>(null);

  const cancelFormula = useCallback(() => {
    formulaReaderRef.current?.cancel();
    setFormulaJob(null);
  }, []);

  // Never keep reading out of sight: stop when the pane closes, or the snip or its document goes away.
  const formulaSnipGone = formulaJob !== null && (!open || !snips.some((s) => s.id === formulaJob.snipId));
  useEffect(() => {
    if (formulaSnipGone) cancelFormula();
  }, [formulaSnipGone, cancelFormula]);
  useEffect(() => () => formulaReaderRef.current?.cancel(), []);

  const copyLatex = async (latex: string) => {
    try {
      await navigator.clipboard.writeText(latex);
      onCopyLatexFeedback(true);
    } catch {
      onCopyLatexFeedback(false);
    }
  };

  const readSnipFormula = async (snip: SavedSnip) => {
    const snipId = snip.id;
    const reader = (formulaReaderRef.current ??= new FormulaReader());
    setFormulaJob({ snipId, phase: "load" });
    try {
      const latex = await reader.read(snip.dataUrl, (p) => setFormulaJob({ snipId, ...p }));
      if (latex === null) return;
      if (!latex) {
        setFormulaJob({ snipId, phase: "error", error: t("No formula found in this snip.") });
        return;
      }
      setFormulaJob(null);
      onSaveSnipLatex(snipId, latex);
      await copyLatex(latex);
    } catch (err) {
      setFormulaJob({ snipId, phase: "error", error: friendlyModelError(err) });
    }
  };

  const startSnipFormula = (snip: SavedSnip) => {
    if (snip.latex) void copyLatex(snip.latex);
    else if (getModelConsent("formula") === "yes") void readSnipFormula(snip);
    else setFormulaJob({ snipId: snip.id, phase: "ask" });
  };

  const totalPages = pdfProxy.numPages;
  const clampedPage = Math.max(1, Math.min(totalPages, referencePage));
  const printedLabel = pageLabels[clampedPage - 1];

  useEffect(() => {
    setPageInput(
      printedLabel && printedLabel !== String(clampedPage)
        ? printedLabel
        : String(clampedPage)
    );
  }, [clampedPage, printedLabel]);

  // Fit reference page width cleanly inside the split pane whenever resized or opened
  const computeFitZoom = useCallback(
    (pageW: number, pageH: number): number => {
      const container = scrollRef.current;
      if (!container) return 1;
      const availW = Math.max(180, container.clientWidth - 28);
      const isSideways = rotation % 180 !== 0;
      const logicalW = isSideways ? pageH : pageW;
      if (logicalW <= 0) return 1;
      return Math.max(MIN_REF_ZOOM, Math.min(MAX_REF_ZOOM, availW / logicalW));
    },
    [rotation]
  );

  useEffect(() => {
    if (!open || tab !== "page" || !autoFit) return;
    const container = scrollRef.current;
    if (!container) return;
    const update = () => {
      const next = computeFitZoom(baseDims.w, baseDims.h);
      setRefZoom((prev) => (Math.abs(prev - next) < 0.02 ? prev : next));
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(container);
    return () => ro.disconnect();
  }, [open, tab, autoFit, baseDims.w, baseDims.h, computeFitZoom]);

  // Render the pinned reference page cleanly (double-buffered DPR canvas)
  useEffect(() => {
    if (!open || tab !== "page") return;
    let cancelled = false;
    let renderTask: RenderTask | null = null;

    async function renderRefPage() {
      const canvas = canvasRef.current;
      if (!canvas) return;
      try {
        const page = await pdfProxy.getPage(clampedPage);
        if (cancelled) return;

        const baseVp = page.getViewport({ scale: 1, rotation: effectiveRotation(page.rotate, rotation) });
        setBaseDims((prev) =>
          Math.abs(prev.w - baseVp.width) < 1 && Math.abs(prev.h - baseVp.height) < 1
            ? prev
            : { w: baseVp.width, h: baseVp.height }
        );

        const activeScale = autoFit ? computeFitZoom(baseVp.width, baseVp.height) : refZoom;
        const viewport = page.getViewport({
          scale: activeScale,
          rotation: effectiveRotation(page.rotate, rotation),
        });

        const w = Math.max(1, Math.floor(viewport.width));
        const h = Math.max(1, Math.floor(viewport.height));
        setCanvasSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));

        const dpr = Math.min(window.devicePixelRatio || 1, 2.25);
        const targetW = Math.floor(viewport.width * dpr);
        const targetH = Math.floor(viewport.height * dpr);
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;

        const hasPrev = canvas.width > 0 && canvas.height > 0;
        const drawCanvas = hasPrev ? document.createElement("canvas") : canvas;
        drawCanvas.width = targetW;
        drawCanvas.height = targetH;

        const ctx = drawCanvas.getContext("2d");
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, viewport.width, viewport.height);

        renderTask = page.render({ canvasContext: ctx, viewport });
        await renderTask.promise;
        if (cancelled) return;

        if (hasPrev && drawCanvas !== canvas) {
          canvas.width = targetW;
          canvas.height = targetH;
          const vCtx = canvas.getContext("2d");
          if (vCtx) {
            vCtx.setTransform(1, 0, 0, 1, 0, 0);
            vCtx.clearRect(0, 0, targetW, targetH);
            vCtx.drawImage(drawCanvas, 0, 0);
          }
          drawCanvas.width = 0;
          drawCanvas.height = 0;
        }
      } catch {
        // Ignore cancelled renders on rapid page stepping
      }
    }

    renderRefPage();
    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [open, tab, pdfProxy, clampedPage, refZoom, autoFit, rotation, computeFitZoom]);

  // Horizontal resize handle drag on desktop
  const handleStartResize = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      const parent = e.currentTarget.parentElement?.parentElement;
      if (!parent) return;
      const parentRect = parent.getBoundingClientRect();
      if (parentRect.width <= 0) return;
      setIsResizing(true);

      const onMove = (ev: PointerEvent) => {
        const rightWidth = parentRect.right - ev.clientX;
        onResizeRatio(clampSplitRatio(rightWidth / parentRect.width));
      };
      const onUp = () => {
        setIsResizing(false);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [onResizeRatio]
  );

  // Marquee snip interaction directly on the reference page canvas
  const handleRefSnipPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!snipMode || e.button !== 0) return;
    const box = pageBoxRef.current;
    if (!box) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = box.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    dragOriginRef.current = { x, y };
    setDragRect({ left: x, top: y, width: 0, height: 0 });
  };

  const handleRefSnipPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    const box = pageBoxRef.current;
    if (!snipMode || !origin || !box) return;
    const rect = box.getBoundingClientRect();
    const next = normalizeSelectionRect(
      origin.x,
      origin.y,
      e.clientX - rect.left,
      e.clientY - rect.top,
      rect.width,
      rect.height
    );
    setDragRect(next);
  };

  const handleRefSnipPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    const box = pageBoxRef.current;
    const canvas = canvasRef.current;
    dragOriginRef.current = null;
    if (!snipMode || !origin || !box || !canvas) {
      setDragRect(null);
      return;
    }
    const rect = box.getBoundingClientRect();
    const finalRect = normalizeSelectionRect(
      origin.x,
      origin.y,
      e.clientX - rect.left,
      e.clientY - rect.top,
      rect.width,
      rect.height
    );
    setDragRect(null);
    if (!isValidSnipRect(finalRect)) return;
    const cropped = cropCanvasRegionToDataUrl(canvas, finalRect, rect.width, rect.height);
    if (cropped) {
      onCaptureSnip(clampedPage, cropped.dataUrl, cropped.width, cropped.height);
    }
  };

  const orderedSnips = useMemo(() => {
    return [...snips].sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      return b.createdAt - a.createdAt;
    });
  }, [snips]);

  const pinnedSnips = useMemo(() => orderedSnips.filter((s) => s.pinned).slice(0, 2), [orderedSnips]);

  if (!open) return null;

  const formulaBusy = formulaJob !== null && formulaJob.phase !== "ask" && formulaJob.phase !== "error";

  const commitPageInput = () => {
    const resolved = resolvePageInput(pageInput, totalPages, pageLabels);
    if (resolved !== null) {
      onChangeReferencePage(resolved);
    } else {
      setPageInput(
        printedLabel && printedLabel !== String(clampedPage)
          ? printedLabel
          : String(clampedPage)
      );
    }
  };

  const widthPct = `${Math.round(clampSplitRatio(splitRatio) * 100)}%`;

  return (
    <aside
      aria-label={t("Split reference view")}
      style={{ width: widthPct }}
      className={`split-pane-enter relative flex h-full shrink-0 flex-col border-l border-[#e4e4e7] bg-[#f8f8f9] dark:border-[#27272a] dark:bg-[#13151a] max-md:fixed max-md:inset-y-0 max-md:right-0 max-md:z-30 max-md:!w-[min(92vw,420px)] max-md:shadow-2xl ${
        isResizing ? "select-none" : ""
      }`}
    >
      {/* Desktop resize handle */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t("Resize reference pane")}
        onPointerDown={handleStartResize}
        onDoubleClick={() => onResizeRatio(DEFAULT_SPLIT_RATIO)}
        title={t("Drag to resize · double-click to reset")}
        className="group absolute inset-y-0 -left-1.5 z-20 hidden w-3 cursor-col-resize items-center justify-center md:flex"
      >
        <span className="h-10 w-1 rounded-full bg-transparent transition-colors group-hover:bg-[#2563eb]/50 dark:group-hover:bg-[#60a5fa]/50" />
      </div>

      {/* Top compact header */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-[#e4e4e7] bg-[#ffffff] px-2.5 dark:border-[#252830] dark:bg-[#181a20]">
        <div className="inline-flex items-center rounded-md bg-[#f4f4f5] p-0.5 dark:bg-[#111317]">
          <button
            type="button"
            onClick={() => onChangeTab("page")}
            aria-pressed={tab === "page"}
            className={`h-6 rounded px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
              tab === "page"
                ? "bg-[#ffffff] text-[#18181b] shadow-xs dark:bg-[#272a33] dark:text-[#f4f4f5]"
                : "text-[#52525b] hover:text-[#18181b] dark:text-[#a1a1aa] dark:hover:text-[#f4f4f5]"
            }`}
          >
            {t("Reference page")}
          </button>
          <button
            type="button"
            onClick={() => onChangeTab("snips")}
            aria-pressed={tab === "snips"}
            className={`h-6 rounded px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
              tab === "snips"
                ? "bg-[#ffffff] text-[#18181b] shadow-xs dark:bg-[#272a33] dark:text-[#f4f4f5]"
                : "text-[#52525b] hover:text-[#18181b] dark:text-[#a1a1aa] dark:hover:text-[#f4f4f5]"
            }`}
          >
            {snips.length > 0
              ? t("Snips ({n})", { n: snips.length })
              : t("Snips")}
          </button>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={onToggleSnipMode}
            aria-pressed={snipMode}
            title={t("Snip figure or equation (C)")}
            aria-label={t("Snip figure or equation")}
            className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
              snipMode
                ? "bg-[#2563eb] text-white dark:bg-[#3b82f6]"
                : "text-[#52525b] hover:bg-[#f4f4f5] hover:text-[#18181b] dark:text-[#a1a1aa] dark:hover:bg-[#252830] dark:hover:text-[#f4f4f5]"
            }`}
          >
            <Scissors className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden sm:inline">{t("Snip")}</span>
          </button>

          {tab === "page" && (
            <button
              type="button"
              onClick={onSwapWithMain}
              title={t("Swap with main page")}
              aria-label={t("Swap with main page")}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#52525b] transition-colors hover:bg-[#f4f4f5] hover:text-[#18181b] dark:text-[#a1a1aa] dark:hover:bg-[#252830] dark:hover:text-[#f4f4f5]"
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            title={t("Close split view (V)")}
            aria-label={t("Close split view")}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#71717a] transition-colors hover:bg-[#f4f4f5] hover:text-[#18181b] dark:text-[#a1a1aa] dark:hover:bg-[#252830] dark:hover:text-[#f4f4f5]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Reference Page Mode */}
      {tab === "page" ? (
        <>
          {/* Compact page & zoom sub-bar */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-[#ececef] bg-[#fafafa] px-2.5 py-1.5 text-[11px] dark:border-[#23262e] dark:bg-[#15171d]">
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={clampedPage <= 1}
                onClick={() => onChangeReferencePage(clampedPage - 1)}
                aria-label={t("Previous reference page")}
                className="inline-flex h-6 w-6 items-center justify-center rounded text-[#52525b] hover:bg-[#ebebef] disabled:opacity-35 dark:text-[#a1a1aa] dark:hover:bg-[#23262f]"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  commitPageInput();
                }}
                className="flex items-center gap-1"
              >
                <input
                  type="text"
                  value={pageInput}
                  onChange={(e) => setPageInput(e.target.value)}
                  onBlur={commitPageInput}
                  aria-label={t("Reference page number")}
                  className="font-code h-6 w-12 rounded border border-[#d4d4d8] bg-[#ffffff] px-1.5 text-center text-[11px] font-medium text-[#18181b] focus:border-[#2563eb] focus:outline-none dark:border-[#323642] dark:bg-[#1b1e26] dark:text-[#f4f4f5] dark:focus:border-[#60a5fa]"
                />
                <span className="font-code text-[#71717a] dark:text-[#8a909e]">
                  / {totalPages}
                </span>
              </form>
              <button
                type="button"
                disabled={clampedPage >= totalPages}
                onClick={() => onChangeReferencePage(clampedPage + 1)}
                aria-label={t("Next reference page")}
                className="inline-flex h-6 w-6 items-center justify-center rounded text-[#52525b] hover:bg-[#ebebef] disabled:opacity-35 dark:text-[#a1a1aa] dark:hover:bg-[#23262f]"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setAutoFit(false);
                  setRefZoom((z) => Math.max(MIN_REF_ZOOM, Number((z - 0.15).toFixed(2))));
                }}
                aria-label={t("Zoom out")}
                className="inline-flex h-6 w-6 items-center justify-center rounded text-[#52525b] hover:bg-[#ebebef] dark:text-[#a1a1aa] dark:hover:bg-[#23262f]"
              >
                <Minus className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => setAutoFit(true)}
                title={t("Fit page to width")}
                className={`font-code h-6 rounded px-1.5 text-[11px] font-medium transition-colors ${
                  autoFit
                    ? "bg-[#eff6ff] text-[#2563eb] dark:bg-[#1e3a8a]/35 dark:text-[#93c5fd]"
                    : "text-[#52525b] hover:bg-[#ebebef] dark:text-[#a1a1aa] dark:hover:bg-[#23262f]"
                }`}
              >
                {Math.round(refZoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => {
                  setAutoFit(false);
                  setRefZoom((z) => Math.min(MAX_REF_ZOOM, Number((z + 0.15).toFixed(2))));
                }}
                aria-label={t("Zoom in")}
                className="inline-flex h-6 w-6 items-center justify-center rounded text-[#52525b] hover:bg-[#ebebef] dark:text-[#a1a1aa] dark:hover:bg-[#23262f]"
              >
                <Plus className="h-3 w-3" />
              </button>

              {clampedPage !== mainPage && (
                <>
                  <span className="mx-0.5 h-3.5 w-px bg-[#e4e4e7] dark:bg-[#2c303a]" aria-hidden="true" />
                  <button
                    type="button"
                    onClick={onSyncFromMain}
                    title={t("Sync to current page")}
                    aria-label={t("Sync to current page")}
                    className="inline-flex h-6 w-6 items-center justify-center rounded text-[#52525b] hover:bg-[#ebebef] hover:text-[#18181b] dark:text-[#a1a1aa] dark:hover:bg-[#23262f] dark:hover:text-[#f4f4f5]"
                  >
                    <RefreshCw className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onJumpMainToPage(clampedPage)}
                    title={t("Jump main reader here")}
                    aria-label={t("Jump main reader here")}
                    className="inline-flex h-6 w-6 items-center justify-center rounded text-[#52525b] hover:bg-[#ebebef] hover:text-[#18181b] dark:text-[#a1a1aa] dark:hover:bg-[#23262f] dark:hover:text-[#f4f4f5]"
                  >
                    <ExternalLink className="h-3 w-3" />
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Optional pinned snips quick peek above reference page */}
          {pinnedSnips.length > 0 && (
            <div className="shrink-0 space-y-1.5 border-b border-[#e4e4e7] bg-[#ffffff] px-2.5 py-2 dark:border-[#242730] dark:bg-[#171920]">
              {pinnedSnips.map((snip) => (
                <div
                  key={snip.id}
                  className="overflow-hidden rounded-lg border border-[#e4e4e7] bg-[#fafafa] dark:border-[#2b2f3a] dark:bg-[#1e2129]"
                >
                  <div className="flex items-center justify-between gap-2 px-2 py-1 text-[10.5px] text-[#52525b] dark:text-[#a1a1aa]">
                    <span className="truncate font-medium text-[#18181b] dark:text-[#f4f4f5]">
                      {snip.label}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onChangeReferencePage(snip.page)}
                        className="font-code text-[#2563eb] hover:underline dark:text-[#93c5fd]"
                      >
                        {t("p. {n}", { n: snip.page })}
                      </button>
                      <button
                        type="button"
                        onClick={() => onTogglePinSnip(snip.id)}
                        title={t("Unpin snip")}
                        aria-label={t("Unpin snip")}
                        className="rounded p-0.5 hover:bg-[#ebebef] dark:hover:bg-[#2b2f3a]"
                      >
                        <PinOff className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  <div className="max-h-28 overflow-auto border-t border-[#ececef] bg-white p-1.5 dark:border-[#2b2f3a] dark:bg-[#1c1c1c]">
                    <img
                      src={snip.dataUrl}
                      alt={snip.label}
                      className={`mx-auto max-w-full rounded-xs ${nightPaper ? "pdf-night-canvas" : ""}`}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Reference page canvas scroll viewport */}
          <div
            ref={scrollRef}
            className="flex-1 overflow-auto p-3.5"
          >
            <div className="flex min-w-max justify-center pb-12">
              <div
                ref={pageBoxRef}
                style={{ width: canvasSize.w, height: canvasSize.h }}
                onPointerDown={handleRefSnipPointerDown}
                onPointerMove={handleRefSnipPointerMove}
                onPointerUp={handleRefSnipPointerUp}
                className={`relative shrink-0 pdf-page-shadow ${
                  nightPaper ? "bg-[#1c1c1c]" : "bg-white"
                } ${snipMode ? "cursor-crosshair select-none ring-2 ring-[#2563eb]/60" : ""}`}
              >
                <canvas
                  ref={canvasRef}
                  className={`block ${nightPaper ? "pdf-night-canvas" : ""}`}
                />
                {snipMode && dragRect && dragRect.width > 2 && dragRect.height > 2 && (
                  <div
                    style={{
                      left: dragRect.left,
                      top: dragRect.top,
                      width: dragRect.width,
                      height: dragRect.height,
                    }}
                    className="pointer-events-none absolute z-10 border-2 border-dashed border-[#2563eb] bg-[#2563eb]/12 dark:border-[#60a5fa] dark:bg-[#60a5fa]/15"
                  />
                )}
              </div>
            </div>
          </div>
        </>
      ) : (
        /* Saved Figure & Equation Snips Tray */
        <div className="flex-1 overflow-y-auto p-3">
          {orderedSnips.length === 0 ? (
            <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-3 px-4 text-center">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#e4e4e7] bg-[#ffffff] text-[#52525b] dark:border-[#2a2e38] dark:bg-[#1c1f26] dark:text-[#a1a1aa]">
                <Scissors className="h-4 w-4" />
              </div>
              <div className="space-y-1">
                <p className="text-xs font-semibold text-[#18181b] dark:text-[#f4f4f5]">
                  {t("No figure or equation snips yet")}
                </p>
                <p className="max-w-[240px] text-[11.5px] leading-relaxed text-[#71717a] dark:text-[#9ca3af]">
                  {t("Drag over any figure, equation, or table on a page to keep it pinned while you read.")}
                </p>
              </div>
              <button
                type="button"
                onClick={onToggleSnipMode}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#18181b] px-3.5 text-xs font-medium text-white transition-colors hover:bg-[#27272a] dark:bg-[#f4f4f5] dark:text-[#18181b] dark:hover:bg-[#e4e4e7]"
              >
                <Scissors className="h-3.5 w-3.5" />
                <span>{t("Start snipping")}</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3 pb-10">
              {orderedSnips.map((snip) => {
                const isEditing = editingSnipId === snip.id;
                const isExpanded = expandedSnipId === snip.id;
                const isCopied = copiedSnipId === snip.id;
                return (
                  <article
                    key={snip.id}
                    className="overflow-hidden rounded-xl border border-[#e4e4e7] bg-[#ffffff] dark:border-[#2a2e38] dark:bg-[#181a20]"
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-[#f0f0f2] px-2.5 py-1.5 dark:border-[#242832]">
                      {isEditing ? (
                        <form
                          className="flex flex-1 items-center gap-1"
                          onSubmit={(e) => {
                            e.preventDefault();
                            const trimmed = editingLabel.trim();
                            if (trimmed) onRenameSnip(snip.id, trimmed);
                            setEditingSnipId(null);
                          }}
                        >
                          <input
                            type="text"
                            autoFocus
                            value={editingLabel}
                            onChange={(e) => setEditingLabel(e.target.value)}
                            onBlur={() => {
                              const trimmed = editingLabel.trim();
                              if (trimmed) onRenameSnip(snip.id, trimmed);
                              setEditingSnipId(null);
                            }}
                            aria-label={t("Snip label")}
                            className="h-6 flex-1 rounded border border-[#2563eb] bg-transparent px-1.5 text-[11.5px] font-medium text-[#18181b] focus:outline-none dark:border-[#60a5fa] dark:text-[#f4f4f5]"
                          />
                        </form>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSnipId(snip.id);
                            setEditingLabel(snip.label);
                          }}
                          title={t("Click to rename snip")}
                          className="truncate text-left text-[11.5px] font-medium text-[#18181b] hover:text-[#2563eb] dark:text-[#f4f4f5] dark:hover:text-[#93c5fd]"
                        >
                          {snip.label}
                        </button>
                      )}

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => onJumpMainToPage(snip.page)}
                          title={t("Go to page {n}", { n: snip.page })}
                          className="font-code rounded bg-[#eff6ff] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#1d4ed8] transition-colors hover:bg-[#dbeafe] dark:bg-[#172554]/60 dark:text-[#93c5fd]"
                        >
                          {t("p. {n}", { n: snip.page })}
                        </button>
                        <button
                          type="button"
                          onClick={() => onTogglePinSnip(snip.id)}
                          aria-pressed={Boolean(snip.pinned)}
                          title={snip.pinned ? t("Unpin snip") : t("Pin above reference page")}
                          aria-label={snip.pinned ? t("Unpin snip") : t("Pin above reference page")}
                          className={`inline-flex h-6 w-6 items-center justify-center rounded transition-colors ${
                            snip.pinned
                              ? "text-[#2563eb] bg-[#eff6ff] dark:text-[#93c5fd] dark:bg-[#1e3a8a]/35"
                              : "text-[#71717a] hover:bg-[#f4f4f5] hover:text-[#18181b] dark:text-[#a1a1aa] dark:hover:bg-[#252830]"
                          }`}
                        >
                          {snip.pinned ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await copyDataUrlImage(snip.dataUrl);
                            if (ok) {
                              setCopiedSnipId(snip.id);
                              window.setTimeout(() => setCopiedSnipId((cur) => (cur === snip.id ? null : cur)), 1400);
                            }
                            onCopySnipFeedback(ok);
                          }}
                          title={t("Copy snip image")}
                          aria-label={t("Copy snip image")}
                          className="inline-flex h-6 w-6 items-center justify-center rounded text-[#71717a] transition-colors hover:bg-[#f4f4f5] hover:text-[#18181b] dark:text-[#a1a1aa] dark:hover:bg-[#252830]"
                        >
                          {isCopied ? (
                            <Check className="h-3 w-3 text-[#16a34a]" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteSnip(snip.id)}
                          title={t("Delete snip")}
                          aria-label={t("Delete snip")}
                          className="inline-flex h-6 w-6 items-center justify-center rounded text-[#71717a] transition-colors hover:bg-[#fee2e2] hover:text-[#dc2626] dark:text-[#a1a1aa] dark:hover:bg-[#450a0a]/50 dark:hover:text-[#f87171]"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setExpandedSnipId((cur) => (cur === snip.id ? null : snip.id))}
                      title={isExpanded ? t("Shrink preview") : t("Expand preview")}
                      className="block w-full cursor-zoom-in bg-[#ffffff] p-2 text-left dark:bg-[#1c1c1c]"
                    >
                      <img
                        src={snip.dataUrl}
                        alt={snip.label}
                        className={`mx-auto w-auto max-w-full rounded-xs object-contain transition-all ${
                          isExpanded ? "max-h-[420px]" : "max-h-44"
                        } ${nightPaper ? "pdf-night-canvas" : ""}`}
                      />
                    </button>

                    <SnipFormulaBar
                      latex={snip.latex}
                      job={formulaJob?.snipId === snip.id ? formulaJob : null}
                      disabled={formulaBusy}
                      onStart={() => startSnipFormula(snip)}
                      onAccept={() => {
                        setModelConsent("formula", "yes");
                        void readSnipFormula(snip);
                      }}
                      onCancel={cancelFormula}
                      onEditLatex={(nextLatex) => onSaveSnipLatex(snip.id, nextLatex)}
                    />
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}
    </aside>
  );
};
