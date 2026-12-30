import { releasePageBitmaps } from "../lib/canvasMemory";
import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { PDFDocumentProxy, RenderTask, TextLayer } from "pdfjs-dist";
import type {
  HighlightColor,
  LayoutElementType,
  LayoutRegion,
  NormalizedBBox,
  PageLayoutSnapshot,
  PageMatch,
  SavedHighlight,
} from "../types";
import { loadPdfjs, resolveDestPage } from "../lib/pdfEngine";
import { findAllHighlightSpans, findHighlightSpans, normalizeForMatch, type SpanRange } from "../lib/spanMatch";
import { ZOOM_MIN } from "../lib/zoom";
import { effectiveRotation, shouldScrollToMatch } from "../lib/viewerLayout";
import { SELECTION_MAX_CHARS, clampBarX, pinchStep, selectionVerdict, shouldApplyFit, isPanPress, movedFrom } from "../lib/touchUi";
import {
  buildPageLayoutFromTextContent,
  createPdfSelection,
  type PdfSelectionController,
  type RegisteredPageHandle,
} from "textglide";
import "textglide/styles.css";
import {
  cropCanvasRegionToDataUrl,
  isValidSnipRect,
  normalizeSelectionRect,
  type CssRect,
} from "../lib/snipTools";
import { t, tk, useLang } from "../lib/i18n";


export interface ContinuousPdfViewerHandle {
  scrollToPage: (page: number, smooth?: boolean) => void;
  scrollByViewport: (deltaY: number) => void;
  getFitWidthZoom: (spreadOverride?: boolean) => number;
  getFitPageZoom: (spreadOverride?: boolean) => number;
  highlightCurrentSelection: (color?: HighlightColor) => boolean;
}

interface ContinuousPdfViewerProps {
  pdfProxy: PDFDocumentProxy;
  zoom: number;
  rotation: number;
  nightPaper: boolean;
  twoPageSpread: boolean;
  initialPage: number;
  highlightPage: number | null;
  highlightPhrase: string;
  highlightSeq: number;
  focusedHighlightId?: string | null;
  /** Simultaneous search matches across pages for multi-match highlighting & cascading entrance. */
  searchMatches?: PageMatch[];
  /** Active search query used to reveal repeated occurrences on matched pages. */
  searchQuery?: string;
  savedHighlights: SavedHighlight[];
  preferredHighlightColor?: HighlightColor;
  onVisiblePageChange: (page: number) => void;
  onInternalLinkJump?: (targetPage: number) => void;
  onWheelZoom?: (delta: number) => void;
  onAddHighlight?: (page: number, text: string, color: HighlightColor, endPage?: number) => void;
  onRecolorHighlight?: (id: string, color: HighlightColor) => void;
  onDeleteHighlight?: (id: string) => void;
  onEditHighlightNote?: (highlightId: string) => void;
  onAddNoteFromSelection?: (page: number, text: string) => void;
  onCopiedText?: () => void;
  /** While true, the viewer keeps the zoom at fit-to-width as the window or phone rotates. */
  autoFitWidth?: boolean;
  onAutoFitZoom?: (zoom: number) => void;
  onExplainSelection?: (page: number, selectedText: string) => void;
  onFindDefinition?: (page: number, selectedText: string) => void;
  onSearchSelection?: (selectedText: string) => void;
  /** Optional OXR bounding-box grounding target highlighted as a hairline frame on its source page. */
  groundedRegion?: {
    page: number;
    bbox: NormalizedBBox;
    type?: LayoutElementType;
    seq: number;
  } | null;
  /** When true, displays subtle hairline borders for all detected layout regions on visible pages. */
  showLayoutBoxes?: boolean;
  /** Pre-extracted page layout snapshots indexed by 1-based page number (only read when showLayoutBoxes is true). */
  pageLayouts?: Map<number, PageLayoutSnapshot>;
  /** When true, dragging over any rendered PDF page snips that figure/equation directly from the canvas. */
  snipMode?: boolean;
  onCaptureSnip?: (page: number, dataUrl: string, width: number, height: number) => void;
  onCancelSnipMode?: () => void;
}

type PdfLinkBox =
  | {
      kind: "internal";
      id: string;
      left: number;
      top: number;
      width: number;
      height: number;
      targetPage: number;
    }
  | {
      kind: "external";
      id: string;
      left: number;
      top: number;
      width: number;
      height: number;
      url: string;
      hostLabel: string;
    };

interface PdfPageSlotProps {
  registerTextPage: (handle: RegisteredPageHandle) => () => void;
  pdfProxy: PDFDocumentProxy;
  pageNumber: number;
  zoom: number;
  rotation: number;
  nightPaper: boolean;
  inView: boolean;
  fallbackWidth: number;
  fallbackHeight: number;
  isActiveTarget: boolean;
  highlightPhrase: string;
  highlightSeq: number;
  focusedHighlightId?: string | null;
  secondaryPhrases: string[];
  searchQueryFallback: string;
  cascadeBaseIndex: number;
  hasMultiPageMatches: boolean;
  groundedBbox: NormalizedBBox | null;
  groundedType?: LayoutElementType;
  groundedSeq: number;
  layoutRegions: LayoutRegion[] | null;
  snipMode: boolean;
  pageHighlights: SavedHighlight[];
  registerNode: (page: number, el: HTMLDivElement | null) => void;
  onInternalLinkJump?: (targetPage: number) => void;
  onCaptureSnip?: (page: number, dataUrl: string, width: number, height: number) => void;
}

const EMPTY_HIGHLIGHTS: SavedHighlight[] = [];
const EMPTY_PHRASES: string[] = [];

function rotateNormalizedBBox(bbox: NormalizedBBox, rotationDeg: number): NormalizedBBox {
  const norm = ((rotationDeg % 360) + 360) % 360;
  const [x0, y0, x1, y1] = bbox;
  if (norm === 90) return [1 - y1, x0, 1 - y0, x1];
  if (norm === 180) return [1 - x1, 1 - y1, 1 - x0, 1 - y0];
  if (norm === 270) return [y0, 1 - x1, y1, 1 - x0];
  return bbox;
}

function layoutRegionStyleClass(type: LayoutElementType): string {
  if (type === "table" || type === "formula") {
    return "border border-[#2563eb]/45 bg-[#2563eb]/[0.03] dark:border-[#60a5fa]/45 dark:bg-[#60a5fa]/[0.05]";
  }
  if (type === "header_footer") {
    return "border border-dashed border-[#a1a1aa]/50 dark:border-[#52525b]/50";
  }
  if (type === "code") {
    return "border border-[#52525b]/55 bg-[#71717a]/[0.04] dark:border-[#a1a1aa]/45";
  }
  return "border border-[#71717a]/40 dark:border-[#a1a1aa]/35";
}
const ALL_HL_CLASSES = [
  "pdf-match-span",
  "pdf-match-span-secondary",
  "pdf-match-cascade",
  "pdf-jump-pulse",
  "pdf-hl-yellow",
  "pdf-hl-green",
  "pdf-hl-blue",
  "pdf-hl-rose",
];

export function computeCascadeDelayMs(index: number, stepMs = 55, maxDelayMs = 550): number {
  return Math.min(Math.max(0, index) * stepMs, maxDelayMs);
}

/**
 * Rejoins soft line-break hyphens from PDF.js TextLayer selections
 * (e.g. "mathemat-\nical" -> "mathematical") without touching real compound words.
 */
function cleanPdfSelectionText(raw: string): string {
  return raw
    .replace(/([A-Za-zÀ-ỹ]{2,})-\s*\n+\s*([a-zà-ỹ]{2,})/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

function parseSafeExternalUrl(raw: unknown): { url: string; hostLabel: string } | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return {
      url: parsed.toString(),
      hostLabel: parsed.hostname.replace(/^www\./, ""),
    };
  } catch {
    return null;
  }
}

/**
 * Locates the best contiguous cluster of TextLayer spans matching `phrase`,
 * applies `cssClass` (and optional `highlightId` for on-page click popovers),
 * and returns the first matched span element.
 */
function markBestSpanCluster(
  spans: HTMLElement[],
  normSpans: string[],
  phrase: string,
  cssClass: string,
  highlightId?: string
): HTMLElement[] {
  if (!phrase.trim() || spans.length === 0) return [];
  const hit = findHighlightSpans(normSpans, phrase);
  if (!hit) return [];
  const matched: HTMLElement[] = [];
  for (let k = hit.start; k <= hit.end; k++) {
    if (!normSpans[k]) continue;
    spans[k].classList.add(cssClass);
    if (highlightId) spans[k].dataset.hlId = highlightId;
    matched.push(spans[k]);
  }
  return matched;
}

function triggerJumpPulse(targetSpans: HTMLElement[]): void {
  if (targetSpans.length === 0) return;
  for (const el of targetSpans) {
    el.classList.remove("pdf-jump-pulse");
  }
  // Schedule on next animation frame so CSS restarts the fade-in pulse cleanly even on same-page repeat jumps
  if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
    window.requestAnimationFrame(() => {
      for (const el of targetSpans) {
        if (el.isConnected) el.classList.add("pdf-jump-pulse");
      }
    });
  } else {
    for (const el of targetSpans) {
      el.classList.add("pdf-jump-pulse");
    }
  }
}

function triggerCascadeEntrance(
  clusters: HTMLElement[][],
  baseIndex = 0
): void {
  if (clusters.length === 0) return;
  for (const cluster of clusters) {
    for (const el of cluster) {
      el.classList.remove("pdf-match-cascade", "pdf-jump-pulse");
    }
  }
  const apply = () => {
    for (let i = 0; i < clusters.length; i++) {
      const delayMs = computeCascadeDelayMs(baseIndex + i);
      const cluster = clusters[i];
      for (const el of cluster) {
        if (!el.isConnected) continue;
        el.style.setProperty("--match-cascade-delay", `${delayMs}ms`);
        el.classList.add("pdf-match-cascade");
      }
    }
  };
  if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
    window.requestAnimationFrame(apply);
  } else {
    apply();
  }
}

function rangesOverlap(a: SpanRange, b: SpanRange): boolean {
  return a.start <= b.end && b.start <= a.end;
}

function applyAllHighlights(
  container: HTMLElement,
  activePhrase: string,
  focusedHighlightId: string | null | undefined,
  secondaryPhrases: string[],
  searchQueryFallback: string,
  cascadeBaseIndex: number,
  hasMultiPageMatches: boolean,
  pageHighlights: SavedHighlight[],
  takeScroll: () => boolean,
  takePulse: () => boolean,
  takeCascade: () => boolean
): void {
  // Tagged PDFs wrap text spans in a "markedContent" span; only the text spans themselves count.
  const spans = Array.from(container.querySelectorAll<HTMLElement>("span:not(.markedContent)"));
  if (spans.length === 0) return;

  for (const span of spans) {
    span.classList.remove(...ALL_HL_CLASSES);
    span.style.removeProperty("--match-cascade-delay");
    delete span.dataset.hlId;
  }

  const hasSearchWork =
    activePhrase.trim().length > 0 ||
    secondaryPhrases.length > 0 ||
    searchQueryFallback.trim().length > 0;
  if (!hasSearchWork && pageHighlights.length === 0) return;

  // Strip line-break hyphens from span text too so de-hyphenated highlights still match cleanly
  const normSpans = spans.map((s) =>
    normalizeForMatch((s.textContent || "").replace(/-\s*$/, "")).trim()
  );

  // 1. Apply persistent user highlights (tagged with data-hl-id for direct click popover)
  let focusedHlSpans: HTMLElement[] = [];
  for (const hl of pageHighlights) {
    const cluster = markBestSpanCluster(spans, normSpans, hl.text, `pdf-hl-${hl.color}`, hl.id);
    if (focusedHighlightId && hl.id === focusedHighlightId && cluster.length > 0) {
      focusedHlSpans = cluster;
    }
  }

  // 2. Apply primary active match + all simultaneous secondary matches on this page
  let jumpTargetSpans: HTMLElement[] = focusedHlSpans;
  const collectedRanges: Array<{ range: SpanRange; primary: boolean }> = [];

  if (focusedHlSpans.length === 0) {
    if (activePhrase.trim()) {
      const primaryRange = findHighlightSpans(normSpans, activePhrase);
      if (primaryRange) {
        collectedRanges.push({ range: primaryRange, primary: true });
      }
    }

    const candidatePhrases: string[] = [];
    const seenPhrase = new Set<string>();
    const addCandidate = (p: string) => {
      const trimmed = p.trim();
      if (!trimmed) return;
      const key = trimmed.toLowerCase();
      if (seenPhrase.has(key)) return;
      seenPhrase.add(key);
      candidatePhrases.push(trimmed);
    };
    if (activePhrase.trim()) addCandidate(activePhrase);
    for (const sp of secondaryPhrases) addCandidate(sp);
    if (searchQueryFallback.trim()) addCandidate(searchQueryFallback);

    for (const phrase of candidatePhrases) {
      if (collectedRanges.length >= 10) break;
      const allHits = findAllHighlightSpans(normSpans, phrase, 10);
      for (const hit of allHits) {
        if (collectedRanges.length >= 10) break;
        if (collectedRanges.some((prev) => rangesOverlap(prev.range, hit))) continue;
        collectedRanges.push({ range: hit, primary: false });
      }
    }

    // Sort all rendered match clusters in visual top-to-bottom reading order for cascading entrance
    collectedRanges.sort((a, b) => a.range.start - b.range.start);

    const renderedClusters: HTMLElement[][] = [];
    for (const entry of collectedRanges) {
      const cls = entry.primary ? "pdf-match-span" : "pdf-match-span-secondary";
      const clusterEls: HTMLElement[] = [];
      for (let k = entry.range.start; k <= entry.range.end; k++) {
        if (!normSpans[k]) continue;
        spans[k].classList.add(cls);
        clusterEls.push(spans[k]);
      }
      if (clusterEls.length > 0) {
        renderedClusters.push(clusterEls);
        if (entry.primary && jumpTargetSpans.length === 0) {
          jumpTargetSpans = clusterEls;
        }
      }
    }

    const isSimultaneousMultiMatch =
      renderedClusters.length >= 2 || (renderedClusters.length >= 1 && hasMultiPageMatches);

    if (isSimultaneousMultiMatch && takeCascade()) {
      triggerCascadeEntrance(renderedClusters, cascadeBaseIndex);
    } else if (jumpTargetSpans.length > 0 && takePulse()) {
      triggerJumpPulse(jumpTargetSpans);
    }
  } else if (takePulse()) {
    triggerJumpPulse(focusedHlSpans);
  }

  if (jumpTargetSpans.length > 0) {
    const firstMatchEl = jumpTargetSpans[0];
    // Ask only once the match is on the page, so an early call (text layer not drawn yet)
    // doesn't use up this jump's scroll.
    if (takeScroll()) {
      const rect = firstMatchEl.getBoundingClientRect();
      const outOfView = rect.top < 72 || rect.bottom > window.innerHeight - 160;
      if (outOfView) {
        firstMatchEl.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
  }
}

interface RawLinkAnnotation {
  subtype?: string;
  dest?: string | unknown[] | null;
  url?: string;
  unsafeUrl?: string;
  rect?: number[];
}

const PdfPageSlot: React.FC<PdfPageSlotProps> = React.memo(
  ({
    pdfProxy,
    pageNumber,
    zoom,
    rotation,
    nightPaper,
    inView,
    fallbackWidth,
    fallbackHeight,
    isActiveTarget,
    highlightPhrase,
    highlightSeq,
    focusedHighlightId,
    secondaryPhrases,
    searchQueryFallback,
    cascadeBaseIndex,
    hasMultiPageMatches,
    groundedBbox,
    groundedType,
    groundedSeq,
    layoutRegions,
    snipMode,
    pageHighlights,
    registerNode,
    onInternalLinkJump,
    onCaptureSnip,
    registerTextPage,
  }) => {
    useLang();
    const slotRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const textLayerRef = useRef<HTMLDivElement | null>(null);
    const groundedBoxRef = useRef<HTMLDivElement | null>(null);
    const groundedScrolledSeqRef = useRef<number | null>(null);
    const [links, setLinks] = useState<PdfLinkBox[]>([]);
    const [snipDragRect, setSnipDragRect] = useState<CssRect | null>(null);
    const snipOriginRef = useRef<{ x: number; y: number } | null>(null);
    /** A page that failed to draw shows a message and a retry, not a blank sheet. */
    const [renderFailed, setRenderFailed] = useState(false);
    const [renderAttempt, setRenderAttempt] = useState(0);

    const isRotatedSideways = rotation % 180 !== 0;
    const estW = Math.round((isRotatedSideways ? fallbackHeight : fallbackWidth) * zoom);
    const estH = Math.round((isRotatedSideways ? fallbackWidth : fallbackHeight) * zoom);

    const [size, setSize] = useState<{ w: number; h: number }>({ w: estW, h: estH });

    const highlightRef = useRef<{
      active: boolean;
      phrase: string;
      focusedHlId: string | null | undefined;
      secondary: string[];
      queryFallback: string;
      cascadeBase: number;
      multiPage: boolean;
      saved: SavedHighlight[];
    }>({
      active: isActiveTarget,
      phrase: highlightPhrase,
      focusedHlId: focusedHighlightId,
      secondary: secondaryPhrases,
      queryFallback: searchQueryFallback,
      cascadeBase: cascadeBaseIndex,
      multiPage: hasMultiPageMatches,
      saved: pageHighlights,
    });
    highlightRef.current = {
      active: isActiveTarget,
      phrase: highlightPhrase,
      focusedHlId: focusedHighlightId,
      secondary: secondaryPhrases,
      queryFallback: searchQueryFallback,
      cascadeBase: cascadeBaseIndex,
      multiPage: hasMultiPageMatches,
      saved: pageHighlights,
    };

    // The search/highlight jump this page last scrolled, pulsed, or cascaded for, so unrelated re-renders don't replay it.
    const scrolledSeqRef = useRef<number | null>(null);
    const pulsedSeqRef = useRef<number | null>(null);
    const cascadedSeqRef = useRef<number | null>(null);
    const seqRef = useRef(highlightSeq);
    seqRef.current = highlightSeq;
    const takeScrollToMatch = useCallback((): boolean => {
      const { active, phrase, focusedHlId } = highlightRef.current;
      const effectivePhrase = phrase || (focusedHlId ? focusedHlId : "");
      if (!shouldScrollToMatch(scrolledSeqRef.current, seqRef.current, active, effectivePhrase)) return false;
      scrolledSeqRef.current = seqRef.current;
      return true;
    }, []);
    const takePulseToMatch = useCallback((): boolean => {
      const { active, phrase, focusedHlId } = highlightRef.current;
      const effectivePhrase = phrase || (focusedHlId ? focusedHlId : "");
      if (!shouldScrollToMatch(pulsedSeqRef.current, seqRef.current, active, effectivePhrase)) return false;
      pulsedSeqRef.current = seqRef.current;
      return true;
    }, []);
    const takeCascadeToMatches = useCallback((): boolean => {
      const { active, phrase, secondary, queryFallback } = highlightRef.current;
      const hasAnySearch =
        (active && phrase.trim().length > 0) ||
        secondary.length > 0 ||
        queryFallback.trim().length > 0;
      if (!hasAnySearch || cascadedSeqRef.current === seqRef.current) return false;
      cascadedSeqRef.current = seqRef.current;
      return true;
    }, []);

    useEffect(() => {
      setSize({ w: estW, h: estH });
    }, [estW, estH]);

    useEffect(() => {
      const el = slotRef.current;
      registerNode(pageNumber, el);
      return () => {
        registerNode(pageNumber, null);
      };
    }, [pageNumber, registerNode]);

    // Canvas + TextLayer + Clickable Internal & External Link Annotations
    useEffect(() => {
      if (!inView) {
        setLinks([]);
        return;
      }

      let cancelled = false;
      let renderTask: RenderTask | null = null;
      let textLayerInstance: TextLayer | null = null;
      let unregisterTextPage: (() => void) | null = null;
      let scratchCanvas: HTMLCanvasElement | null = null;
      // React clears canvasRef before this effect's cleanup when the canvas unmounts, so keep it here.
      const canvasEl = canvasRef.current;

      async function render() {
        const canvas = canvasRef.current;
        const textContainer = textLayerRef.current;
        if (!canvas || !textContainer) return;

        try {
          setRenderFailed(false);
          const page = await pdfProxy.getPage(pageNumber);
          if (cancelled) return;

          const viewport = page.getViewport({ scale: zoom, rotation: effectiveRotation(page.rotate, rotation) });
          const w = Math.floor(viewport.width);
          const h = Math.floor(viewport.height);
          setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));

          const dpr = Math.min(window.devicePixelRatio || 1, 2.25);
          const targetW = Math.floor(viewport.width * dpr);
          const targetH = Math.floor(viewport.height * dpr);
          canvas.style.width = `${w}px`;
          canvas.style.height = `${h}px`;

          // Double-buffer when repainting an already-visible page (e.g. zoom change)
          // so the previous crisp bitmap scales smoothly with zero white/black flash.
          const hasExistingFrame = canvas.width > 0 && canvas.height > 0;
          const drawCanvas = hasExistingFrame ? document.createElement("canvas") : canvas;
          if (drawCanvas !== canvas) scratchCanvas = drawCanvas;
          drawCanvas.width = targetW;
          drawCanvas.height = targetH;

          const ctx = drawCanvas.getContext("2d");
          if (!ctx) return;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, viewport.width, viewport.height);

          renderTask = page.render({ canvasContext: ctx, viewport });
          await renderTask.promise;
          if (cancelled) return;

          if (hasExistingFrame && drawCanvas !== canvas) {
            canvas.width = targetW;
            canvas.height = targetH;
            const visibleCtx = canvas.getContext("2d");
            if (visibleCtx) {
              visibleCtx.setTransform(1, 0, 0, 1, 0, 0);
              visibleCtx.clearRect(0, 0, targetW, targetH);
              visibleCtx.drawImage(drawCanvas, 0, 0);
            }
            drawCanvas.width = 0;
            drawCanvas.height = 0;
            scratchCanvas = null;
          }

          // Native selectable PDF.js TextLayer
          textContainer.innerHTML = "";
          textContainer.style.setProperty("--scale-factor", String(zoom));
          const [textContent, { TextLayer }] = await Promise.all([page.getTextContent(), loadPdfjs()]);
          if (cancelled) return;

          textLayerInstance = new TextLayer({
            textContentSource: textContent,
            container: textContainer,
            viewport,
          });
          await textLayerInstance.render();
          if (cancelled) return;
          if (slotRef.current) {
            unregisterTextPage = registerTextPage({
              page: pageNumber,
              pageElement: slotRef.current,
              textLayer: textContainer,
              canvas,
              items: textContent.items as RegisteredPageHandle["items"],
              styles: textContent.styles as RegisteredPageHandle["styles"],
              textDivs: textLayerInstance.textDivs,
            });
          }

          applyAllHighlights(
            textContainer,
            highlightRef.current.active ? highlightRef.current.phrase : "",
            highlightRef.current.active ? highlightRef.current.focusedHlId : null,
            highlightRef.current.secondary,
            highlightRef.current.queryFallback,
            highlightRef.current.cascadeBase,
            highlightRef.current.multiPage,
            highlightRef.current.saved,
            takeScrollToMatch,
            takePulseToMatch,
            takeCascadeToMatches
          );

          // Extract both internal TOC/cross-reference links AND safe external http(s) URLs
          try {
            const annots = (await page.getAnnotations({ intent: "display" })) as RawLinkAnnotation[];
            if (cancelled) return;
            const linkAnnots = annots
              .filter(
                (a) =>
                  a.subtype === "Link" &&
                  (a.dest || a.url || a.unsafeUrl) &&
                  Array.isArray(a.rect) &&
                  a.rect.length === 4
              )
              .slice(0, 140);

            if (linkAnnots.length > 0) {
              const resolvedBoxes: PdfLinkBox[] = [];
              const destTargets = await Promise.all(
                linkAnnots.map((a) => (a.dest ? resolveDestPage(pdfProxy, a.dest) : Promise.resolve(null)))
              );
              if (cancelled) return;

              for (let i = 0; i < linkAnnots.length; i++) {
                const annot = linkAnnots[i];
                const rect = viewport.convertToViewportRectangle(annot.rect!);
                const left = Math.min(rect[0], rect[2]);
                const top = Math.min(rect[1], rect[3]);
                const width = Math.abs(rect[2] - rect[0]);
                const height = Math.abs(rect[3] - rect[1]);
                if (width < 4 || height < 4) continue;

                const targetPage = destTargets[i];
                if (targetPage && targetPage !== pageNumber) {
                  resolvedBoxes.push({
                    kind: "internal",
                    id: `${pageNumber}-in-${i}`,
                    left,
                    top,
                    width,
                    height,
                    targetPage,
                  });
                  continue;
                }

                const ext = parseSafeExternalUrl(annot.url || annot.unsafeUrl);
                if (ext) {
                  resolvedBoxes.push({
                    kind: "external",
                    id: `${pageNumber}-ext-${i}`,
                    left,
                    top,
                    width,
                    height,
                    url: ext.url,
                    hostLabel: ext.hostLabel,
                  });
                }
              }
              setLinks(resolvedBoxes);
            } else {
              setLinks([]);
            }
          } catch {
            // Ignore malformed annotation layers
          }
        } catch (err: unknown) {
          const name = err instanceof Error ? err.name : "";
          if (name !== "RenderingCancelledException" && !cancelled) {
            setRenderFailed(true);
          }
        }
      }

      render();

      return () => {
        cancelled = true;
        unregisterTextPage?.();
        if (renderTask) {
          try {
            renderTask.cancel();
          } catch {
            // ignore
          }
        }
        if (textLayerInstance) {
          try {
            textLayerInstance.cancel();
          } catch {
            // ignore
          }
        }
        // Free the bitmaps now (phones keep them until GC otherwise): the half-drawn zoom buffer
        // always, and the page canvas once it has left the DOM. A zoom repaint keeps the page canvas
        // so double-buffered zoom stays flicker-free.
        releasePageBitmaps(canvasEl, scratchCanvas);
      };
    }, [inView, pdfProxy, pageNumber, zoom, rotation, renderAttempt, registerTextPage]);

    // Zero-flash highlight update when search match, highlightSeq, OR saved highlights change
    useEffect(() => {
      if (!inView || !textLayerRef.current) return;
      applyAllHighlights(
        textLayerRef.current,
        isActiveTarget ? highlightPhrase : "",
        isActiveTarget ? focusedHighlightId : null,
        secondaryPhrases,
        searchQueryFallback,
        cascadeBaseIndex,
        hasMultiPageMatches,
        pageHighlights,
        takeScrollToMatch,
        takePulseToMatch,
        takeCascadeToMatches
      );
    }, [
      inView,
      isActiveTarget,
      highlightPhrase,
      highlightSeq,
      focusedHighlightId,
      secondaryPhrases,
      searchQueryFallback,
      cascadeBaseIndex,
      hasMultiPageMatches,
      pageHighlights,
      takeScrollToMatch,
      takePulseToMatch,
      takeCascadeToMatches,
    ]);

    useEffect(() => {
      if (!inView || !groundedBbox || groundedScrolledSeqRef.current === groundedSeq) return;
      const el = groundedBoxRef.current;
      if (!el) return;
      groundedScrolledSeqRef.current = groundedSeq;
      const rect = el.getBoundingClientRect();
      const outOfView = rect.top < 72 || rect.bottom > window.innerHeight - 160;
      if (outOfView) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }, [inView, groundedBbox, groundedSeq]);

    const rotatedGrounded = groundedBbox ? rotateNormalizedBBox(groundedBbox, rotation) : null;

    return (
      <div
        ref={slotRef}
        data-page-number={pageNumber}
        style={{ width: size.w, height: size.h }}
        className={`relative shrink-0 transition-shadow duration-200 pdf-page-shadow ${
          nightPaper ? "bg-[#1c1c1c]" : "bg-white"
        } ${
          isActiveTarget
            ? "ring-2 ring-[#2563eb] ring-offset-4 ring-offset-[#f4f4f4] dark:ring-[#60a5fa] dark:ring-offset-[#111111]"
            : ""
        }`}
      >
        {inView ? (
          <>
            <canvas
              ref={canvasRef}
              className={`block ${nightPaper ? "pdf-night-canvas" : ""}`}
            />
            <div ref={textLayerRef} className="textLayer" />
            {layoutRegions && layoutRegions.length > 0 && (
              <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-[2]">
                {layoutRegions.map((reg) => {
                  const [x0, y0, x1, y1] = rotateNormalizedBBox(reg.bbox, rotation);
                  const w = Math.max(0.005, x1 - x0);
                  const h = Math.max(0.005, y1 - y0);
                  return (
                    <div
                      key={reg.id}
                      style={{
                        left: `${x0 * 100}%`,
                        top: `${y0 * 100}%`,
                        width: `${w * 100}%`,
                        height: `${h * 100}%`,
                      }}
                      className={`absolute rounded-[2px] ${layoutRegionStyleClass(reg.type)}`}
                    >
                      <span className="absolute -top-3.5 left-0 rounded-[2px] bg-white/90 px-1 font-code text-[9px] leading-tight tracking-tight text-[#52525b] dark:bg-[#141416]/90 dark:text-[#a1a1aa]">
                        {reg.type}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
            {rotatedGrounded && (
              <div
                ref={groundedBoxRef}
                aria-hidden="true"
                style={{
                  left: `${rotatedGrounded[0] * 100}%`,
                  top: `${rotatedGrounded[1] * 100}%`,
                  width: `${Math.max(0.01, rotatedGrounded[2] - rotatedGrounded[0]) * 100}%`,
                  height: `${Math.max(0.01, rotatedGrounded[3] - rotatedGrounded[1]) * 100}%`,
                }}
                className="pointer-events-none absolute z-[2] rounded-[2px] border-[1.5px] border-[#2563eb]/85 bg-[#2563eb]/[0.06] transition-opacity duration-200 dark:border-[#60a5fa]/85 dark:bg-[#60a5fa]/[0.09]"
              >
                {groundedType && (
                  <span className="absolute -top-4 left-0 rounded-[2px] bg-[#2563eb] px-1 font-code text-[9px] leading-tight text-white dark:bg-[#60a5fa] dark:text-[#0b0b0c]">
                    {groundedType}
                  </span>
                )}
              </div>
            )}
            {renderFailed && (
              <div className="absolute inset-0 z-[4] flex flex-col items-center justify-center gap-2 bg-white/90 p-4 text-center text-[13px] text-[#525252] dark:bg-[#171717]/90 dark:text-[#a3a3a3]">
                <span>{t("Page {n} couldn't be drawn. This browser may be low on memory.", { n: pageNumber })}</span>
                <button
                  type="button"
                  onClick={() => setRenderAttempt((n) => n + 1)}
                  className="rounded-md border border-[#d4d4d4] px-3 py-1 text-[12px] text-[#171717] hover:bg-[#f5f5f5] dark:border-[#404040] dark:text-[#ededed] dark:hover:bg-[#262626]"
                >
                  {t("Try again")}
                </button>
              </div>
            )}
            {links.length > 0 && (
              <div className="pointer-events-none absolute inset-0 z-[3]">
                {links.map((link) =>
                  link.kind === "internal" && onInternalLinkJump ? (
                    <button
                      key={link.id}
                      type="button"
                      onClick={() => onInternalLinkJump(link.targetPage)}
                      title={t("Go to p. {n}", { n: link.targetPage })}
                      aria-label={t("Go to page {n}", { n: link.targetPage })}
                      style={{
                        left: link.left,
                        top: link.top,
                        width: link.width,
                        height: link.height,
                      }}
                      className="pointer-events-auto absolute cursor-pointer rounded-[2px] transition-colors hover:bg-[#2563eb]/15 focus:outline-none focus:ring-1 focus:ring-[#2563eb]"
                    />
                  ) : link.kind === "external" ? (
                    <a
                      key={link.id}
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={t("Open {host} ↗", { host: link.hostLabel })}
                      aria-label={t("Open link to {host}", { host: link.hostLabel })}
                      style={{
                        left: link.left,
                        top: link.top,
                        width: link.width,
                        height: link.height,
                      }}
                      className="pointer-events-auto absolute cursor-pointer rounded-[2px] transition-colors hover:bg-[#16a34a]/15 hover:underline focus:outline-none focus:ring-1 focus:ring-[#16a34a]"
                    />
                  ) : null
                )}
              </div>
            )}
            {snipMode && (
              <div
                data-selection-ui
                onPointerDown={(e) => {
                  if (e.button !== 0 || !slotRef.current) return;
                  e.preventDefault();
                  e.stopPropagation();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const box = slotRef.current.getBoundingClientRect();
                  const x = e.clientX - box.left;
                  const y = e.clientY - box.top;
                  snipOriginRef.current = { x, y };
                  setSnipDragRect({ left: x, top: y, width: 0, height: 0 });
                }}
                onPointerMove={(e) => {
                  const origin = snipOriginRef.current;
                  if (!origin || !slotRef.current) return;
                  const box = slotRef.current.getBoundingClientRect();
                  setSnipDragRect(
                    normalizeSelectionRect(
                      origin.x,
                      origin.y,
                      e.clientX - box.left,
                      e.clientY - box.top,
                      box.width,
                      box.height
                    )
                  );
                }}
                onPointerUp={(e) => {
                  const origin = snipOriginRef.current;
                  snipOriginRef.current = null;
                  if (!origin || !slotRef.current || !canvasRef.current) {
                    setSnipDragRect(null);
                    return;
                  }
                  const box = slotRef.current.getBoundingClientRect();
                  const finalRect = normalizeSelectionRect(
                    origin.x,
                    origin.y,
                    e.clientX - box.left,
                    e.clientY - box.top,
                    box.width,
                    box.height
                  );
                  setSnipDragRect(null);
                  if (!isValidSnipRect(finalRect)) return;
                  const cropped = cropCanvasRegionToDataUrl(
                    canvasRef.current,
                    finalRect,
                    box.width,
                    box.height
                  );
                  if (cropped) {
                    onCaptureSnip?.(pageNumber, cropped.dataUrl, cropped.width, cropped.height);
                  }
                }}
                className="absolute inset-0 z-[5] cursor-crosshair select-none bg-[#2563eb]/[0.03] ring-1 ring-inset ring-[#2563eb]/35"
              >
                {snipDragRect && snipDragRect.width > 2 && snipDragRect.height > 2 && (
                  <div
                    style={{
                      left: snipDragRect.left,
                      top: snipDragRect.top,
                      width: snipDragRect.width,
                      height: snipDragRect.height,
                    }}
                    className="pointer-events-none absolute border-2 border-dashed border-[#2563eb] bg-[#2563eb]/14 dark:border-[#60a5fa] dark:bg-[#60a5fa]/18"
                  />
                )}
              </div>
            )}
          </>
        ) : (
          <div className="flex h-full w-full items-center justify-center text-xs font-code text-[#737373]">
            {pageNumber}
          </div>
        )}
      </div>
    );
  }
);

const HIGHLIGHT_SWATCHES: { color: HighlightColor; bg: string; label: string }[] = [
  { color: "yellow", bg: "bg-[#facc15]", label: tk("Yellow highlight") },
  { color: "green", bg: "bg-[#4ade80]", label: tk("Green highlight") },
  { color: "blue", bg: "bg-[#60a5fa]", label: tk("Blue highlight") },
  { color: "rose", bg: "bg-[#fb7185]", label: tk("Rose highlight") },
];

export const ContinuousPdfViewer = forwardRef<
  ContinuousPdfViewerHandle,
  ContinuousPdfViewerProps
>(
  (
    {
      pdfProxy,
      zoom,
      rotation,
      nightPaper,
      twoPageSpread,
      initialPage,
      highlightPage,
      highlightPhrase,
      highlightSeq,
      focusedHighlightId,
      searchMatches,
      searchQuery,
      savedHighlights,
      preferredHighlightColor = "yellow",
      onVisiblePageChange,
      onInternalLinkJump,
      onWheelZoom,
      onAddHighlight,
      onRecolorHighlight,
      onDeleteHighlight,
      onEditHighlightNote,
      onAddNoteFromSelection,
      onCopiedText,
      onExplainSelection,
      onFindDefinition,
      onSearchSelection,
      groundedRegion = null,
      showLayoutBoxes = false,
      pageLayouts,
      snipMode = false,
      onCaptureSnip,
      onCancelSnipMode,
      autoFitWidth,
      onAutoFitZoom,
    },
    ref
  ) => {
    useLang();
    const containerRef = useRef<HTMLDivElement | null>(null);
    const pageNodesRef = useRef<Map<number, HTMLDivElement>>(new Map());
    const sharedObserverRef = useRef<IntersectionObserver | null>(null);
    const [visiblePages, setVisiblePages] = useState<Set<number>>(
      () => new Set([initialPage, Math.max(1, initialPage - 1), Math.min(pdfProxy.numPages, initialPage + 1)])
    );
    const [baseDims, setBaseDims] = useState<{ w: number; h: number }>({ w: 612, h: 792 });
    const [dimsLoadedFor, setDimsLoadedFor] = useState<PDFDocumentProxy | null>(null);
    const initialJumpDoneRef = useRef<PDFDocumentProxy | null>(null);
    const visiblePageRef = useRef<number>(initialPage);
    const scrollOffsetRatioRef = useRef<number>(0);
    const scrollLockUntilRef = useRef<number>(0);
    const prevLayoutKeyRef = useRef<string>(`${zoom}|${rotation}|${twoPageSpread}`);

    const [selectionBar, setSelectionBar] = useState<{
      text: string;
      page: number;
      endPage: number;
      x: number;
      y: number;
      placeBelow: boolean;
      tooLong?: boolean;
    } | null>(null);
    const selectionBarRef = useRef<HTMLDivElement | null>(null);

    const [clickedHighlight, setClickedHighlight] = useState<{
      hl: SavedHighlight;
      x: number;
      y: number;
      placeBelow: boolean;
    } | null>(null);
    const [isPanning, setIsPanning] = useState(false);

    // textglide picks text by position on the page, so a drag into a margin or gutter stays in its column.
    const textSelectionRef = useRef<PdfSelectionController | null>(null);
    const onTextSelectedRef = useRef<() => void>(() => undefined);
    const rotationRef = useRef(rotation);
    rotationRef.current = rotation;
    const registerTextPage = useCallback(
      (handle: RegisteredPageHandle) => textSelectionRef.current?.registerPage(handle) ?? (() => undefined),
      []
    );
    const readTextSelection = useCallback(() => {
      const picked = textSelectionRef.current?.getSelection();
      if (!picked) return null;
      const first = Math.min(picked.start.page, picked.end.page);
      const last = Math.max(picked.start.page, picked.end.page);
      return { text: cleanPdfSelectionText(picked.text), page: first, endPage: last };
    }, []);
    const clearTextSelection = useCallback(() => {
      textSelectionRef.current?.clear();
      window.getSelection()?.removeAllRanges();
    }, []);

    useEffect(() => {
      const scroller = containerRef.current;
      if (!scroller) return;
      const controller = createPdfSelection({
        scroller,
        pageCount: pdfProxy.numPages,
        shouldIgnoreTarget: (target) =>
          target instanceof Element && target.closest("[data-selection-ui]") !== null,
        async loadPageLayout(pageNumber) {
          try {
            const page = await pdfProxy.getPage(pageNumber);
            const viewport = page.getViewport({
              scale: 1,
              rotation: effectiveRotation(page.rotate, rotationRef.current),
            });
            return buildPageLayoutFromTextContent(pageNumber, (await page.getTextContent()) as never, viewport);
          } catch {
            return null; // The document was closed while a selection still wanted this page.
          }
        },
        onComplete: () => onTextSelectedRef.current(),
      });
      textSelectionRef.current = controller;
      return () => {
        textSelectionRef.current = null;
        controller.destroy();
      };
    }, [pdfProxy]);

    // Group saved highlights by page & index by id for O(1) click lookup
    const { highlightsByPage, highlightsById } = useMemo(() => {
      const byPage = new Map<number, SavedHighlight[]>();
      const byId = new Map<string, SavedHighlight>();
      for (const hl of savedHighlights) {
        byId.set(hl.id, hl);
        const list = byPage.get(hl.page);
        if (list) list.push(hl);
        else byPage.set(hl.page, [hl]);
      }
      return { highlightsByPage: byPage, highlightsById: byId };
    }, [savedHighlights]);

    const highlightsByIdRef = useRef(highlightsById);
    highlightsByIdRef.current = highlightsById;

    // Group simultaneous search match phrases by page & compute reading-order cascade offsets
    const { searchPhrasesByPage, cascadeOffsetByPage, cleanQueryFallback, hasMultiPageMatches } =
      useMemo(() => {
        const byPage = new Map<number, string[]>();
        if (searchMatches && searchMatches.length > 0) {
          for (const m of searchMatches) {
            const hl = (m.highlight || "").trim();
            if (!hl) continue;
            const list = byPage.get(m.page);
            if (list) {
              if (!list.includes(hl)) list.push(hl);
            } else {
              byPage.set(m.page, [hl]);
            }
          }
        }
        const trimmedQ = (searchQuery || "").trim().replace(/^["“”']+|["“”']+$/g, "");
        const qWords = trimmedQ ? trimmedQ.split(/\s+/) : [];
        const isFocusedPhrase =
          trimmedQ.length >= 3 &&
          qWords.length >= 1 &&
          qWords.length <= 5 &&
          !/^(?:what|why|how|which|when|where|who|does|do|is|are|can|could|compare|explain)\b/i.test(
            trimmedQ
          );
        const matchedPageNums = Array.from(byPage.keys()).sort((a, b) => a - b);
        const offsets = new Map<number, number>();
        matchedPageNums.forEach((pg, idx) => {
          offsets.set(pg, idx);
        });
        return {
          searchPhrasesByPage: byPage,
          cascadeOffsetByPage: offsets,
          cleanQueryFallback: isFocusedPhrase ? trimmedQ : "",
          hasMultiPageMatches: matchedPageNums.length >= 2,
        };
      }, [searchMatches, searchQuery]);

    // Close on-page highlight popover if that highlight was deleted
    useEffect(() => {
      if (clickedHighlight && !highlightsById.has(clickedHighlight.hl.id)) {
        setClickedHighlight(null);
      } else if (clickedHighlight) {
        const fresh = highlightsById.get(clickedHighlight.hl.id);
        if (fresh && fresh !== clickedHighlight.hl) {
          setClickedHighlight((prev) => (prev ? { ...prev, hl: fresh } : null));
        }
      }
    }, [highlightsById, clickedHighlight]);

    // One single shared IntersectionObserver for all 1,000+ pages
    useEffect(() => {
      const scroller = containerRef.current;
      if (!scroller) return;

      const observer = new IntersectionObserver(
        (entries) => {
          setVisiblePages((prev) => {
            let changed = false;
            const next = new Set(prev);
            for (const entry of entries) {
              const p = Number((entry.target as HTMLElement).dataset.pageNumber);
              if (!p) continue;
              if (entry.isIntersecting) {
                if (!next.has(p)) {
                  next.add(p);
                  changed = true;
                }
              } else {
                if (next.has(p)) {
                  next.delete(p);
                  changed = true;
                }
              }
            }
            return changed ? next : prev;
          });
        },
        { root: scroller, rootMargin: "900px 0px" }
      );

      sharedObserverRef.current = observer;
      pageNodesRef.current.forEach((node) => observer.observe(node));

      return () => {
        observer.disconnect();
        sharedObserverRef.current = null;
      };
    }, [pdfProxy]);

    useEffect(() => {
      let active = true;
      pdfProxy
        .getPage(1)
        .then((p) => {
          if (!active) return;
          const vp = p.getViewport({ scale: 1 });
          setBaseDims({ w: vp.width, h: vp.height });
          setDimsLoadedFor(pdfProxy);
        })
        .catch(() => {
          if (active) setDimsLoadedFor(pdfProxy);
        });
      return () => {
        active = false;
      };
    }, [pdfProxy]);

    const registerNode = useCallback((page: number, el: HTMLDivElement | null) => {
      const prev = pageNodesRef.current.get(page);
      if (prev && sharedObserverRef.current) {
        sharedObserverRef.current.unobserve(prev);
      }
      if (el) {
        pageNodesRef.current.set(page, el);
        sharedObserverRef.current?.observe(el);
      } else {
        pageNodesRef.current.delete(page);
      }
    }, []);

    const scrollToPage = useCallback((page: number, smooth = true) => {
      const target = pageNodesRef.current.get(page);
      if (!target) return;
      const dist = Math.abs(page - visiblePageRef.current);
      const useSmooth = smooth && dist <= 12;
      visiblePageRef.current = page;
      scrollOffsetRatioRef.current = 0;
      scrollLockUntilRef.current = performance.now() + (useSmooth ? 420 : 150);
      target.scrollIntoView({
        behavior: useSmooth ? "smooth" : "auto",
        block: "start",
      });
    }, []);

    const scrollByViewport = useCallback((deltaY: number) => {
      const scroller = containerRef.current;
      if (!scroller) return;
      scroller.scrollBy({ top: deltaY, behavior: "smooth" });
    }, []);

    const getFitWidthZoom = useCallback(
      (spreadOverride?: boolean) => {
        const scroller = containerRef.current;
        const effectiveBaseW = rotation % 180 !== 0 ? baseDims.h : baseDims.w;
        if (!scroller || effectiveBaseW <= 0) return 1.1;
        const isSpread = spreadOverride ?? twoPageSpread;
        const available = Math.max(320, scroller.clientWidth - 72);
        const totalBaseW = isSpread ? effectiveBaseW * 2 + 16 : effectiveBaseW;
        const fit = available / totalBaseW;
        return Math.max(ZOOM_MIN, Math.min(2.2, +fit.toFixed(2)));
      },
      [baseDims.w, baseDims.h, rotation, twoPageSpread]
    );

    const getFitPageZoom = useCallback(
      (spreadOverride?: boolean) => {
        const scroller = containerRef.current;
        const effectiveBaseW = rotation % 180 !== 0 ? baseDims.h : baseDims.w;
        const effectiveBaseH = rotation % 180 !== 0 ? baseDims.w : baseDims.h;
        if (!scroller || effectiveBaseW <= 0 || effectiveBaseH <= 0) return 1.0;
        const isSpread = spreadOverride ?? twoPageSpread;
        const availW = Math.max(320, scroller.clientWidth - 72);
        const availH = Math.max(320, scroller.clientHeight - 56);
        const totalBaseW = isSpread ? effectiveBaseW * 2 + 16 : effectiveBaseW;
        const fit = Math.min(availW / totalBaseW, availH / effectiveBaseH);
        return Math.max(ZOOM_MIN, Math.min(2.2, +fit.toFixed(2)));
      },
      [baseDims.w, baseDims.h, rotation, twoPageSpread]
    );

    const highlightCurrentSelection = useCallback(
      (color: HighlightColor = preferredHighlightColor): boolean => {
        if (!onAddHighlight) return false;
        const picked = readTextSelection();
        // Same limits as the selection bar: the H shortcut must not save a 5,000-character highlight.
        if (!picked || selectionVerdict(picked.text) !== "ok") return false;
        setSelectionBar(null);
        clearTextSelection();
        onAddHighlight(picked.page, picked.text, color, picked.endPage);
        return true;
      },
      [onAddHighlight, preferredHighlightColor, readTextSelection, clearTextSelection]
    );

    useImperativeHandle(
      ref,
      () => ({
        scrollToPage,
        scrollByViewport,
        getFitWidthZoom,
        getFitPageZoom,
        highlightCurrentSelection,
      }),
      [scrollToPage, scrollByViewport, getFitWidthZoom, getFitPageZoom, highlightCurrentSelection]
    );

    // Preserve exact fractional reading offset inside the active page across zoom, rotation & spread toggles!
    useLayoutEffect(() => {
      const key = `${zoom}|${rotation}|${twoPageSpread}`;
      if (prevLayoutKeyRef.current === key) return;
      prevLayoutKeyRef.current = key;

      const scroller = containerRef.current;
      const anchorPage = visiblePageRef.current;
      const node = pageNodesRef.current.get(anchorPage);
      if (!scroller || !node) return;

      const ratio = Math.max(0, Math.min(0.95, scrollOffsetRatioRef.current));
      scrollLockUntilRef.current = performance.now() + 260;

      const raf = requestAnimationFrame(() => {
        const scrollerRect = scroller.getBoundingClientRect();
        const nodeRect = node.getBoundingClientRect();
        const nodeTopInScroller = nodeRect.top - scrollerRect.top + scroller.scrollTop;
        scroller.scrollTop = Math.max(0, nodeTopInScroller + ratio * nodeRect.height - 24);
      });
      return () => cancelAnimationFrame(raf);
    }, [zoom, rotation, twoPageSpread]);

    // Auto-resume at initialPage AFTER true page dimensions load
    useEffect(() => {
      if (dimsLoadedFor !== pdfProxy) return;
      if (initialJumpDoneRef.current === pdfProxy) return;
      initialJumpDoneRef.current = pdfProxy;
      visiblePageRef.current = initialPage;
      if (initialPage > 1) {
        const raf = requestAnimationFrame(() => {
          scrollToPage(initialPage, false);
        });
        return () => cancelAnimationFrame(raf);
      }
    }, [dimsLoadedFor, pdfProxy, initialPage, scrollToPage]);

    // O(log N) binary search scroll-spy + fractional within-page offset tracking
    useEffect(() => {
      const scroller = containerRef.current;
      if (!scroller) return;

      const totalPages = pdfProxy.numPages;
      let rafId = 0;

      const handleScroll = () => {
        if (performance.now() < scrollLockUntilRef.current) return;
        if (rafId) return;
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          if (performance.now() < scrollLockUntilRef.current) return;

          const scrollerRect = scroller.getBoundingClientRect();
          const midY = scrollerRect.top + scrollerRect.height * 0.35;

          let lo = 1;
          let hi = totalPages;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            const node = pageNodesRef.current.get(mid);
            if (!node) break;
            const rect = node.getBoundingClientRect();
            if (rect.bottom < midY) {
              lo = mid + 1;
            } else {
              hi = mid;
            }
          }

          let closestPage = lo;
          let closestDist = Infinity;
          for (let p = Math.max(1, lo - 2); p <= Math.min(totalPages, lo + 2); p++) {
            const node = pageNodesRef.current.get(p);
            if (!node) continue;
            const rect = node.getBoundingClientRect();
            const center = rect.top + rect.height / 2;
            const dist = Math.abs(center - midY);
            if (dist < closestDist) {
              closestDist = dist;
              closestPage = p;
            }
          }

          const activeNode = pageNodesRef.current.get(closestPage);
          if (activeNode) {
            const r = activeNode.getBoundingClientRect();
            const offsetPx = scrollerRect.top + 24 - r.top;
            scrollOffsetRatioRef.current = Math.max(
              0,
              Math.min(0.95, offsetPx / Math.max(1, r.height))
            );
          }

          visiblePageRef.current = closestPage;
          onVisiblePageChange(closestPage);
        });
      };

      scroller.addEventListener("scroll", handleScroll, { passive: true });
      return () => {
        scroller.removeEventListener("scroll", handleScroll);
        if (rafId) cancelAnimationFrame(rafId);
      };
    }, [pdfProxy.numPages, onVisiblePageChange]);

    // Ctrl / Cmd + Mousewheel (and trackpad pinch) smoothly zooms; Shift + Wheel pans horizontally
    useEffect(() => {
      const scroller = containerRef.current;
      if (!scroller) return;

      const handleWheel = (e: WheelEvent) => {
        if ((e.ctrlKey || e.metaKey) && onWheelZoom) {
          e.preventDefault();
          const step = e.deltaY < 0 ? 0.1 : -0.1;
          onWheelZoom(step);
        } else if (e.shiftKey && Math.abs(e.deltaY) > 0 && scroller.scrollWidth > scroller.clientWidth) {
          e.preventDefault();
          scroller.scrollLeft += e.deltaY;
        }
      };

      scroller.addEventListener("wheel", handleWheel, { passive: false });
      return () => scroller.removeEventListener("wheel", handleWheel);
    }, [onWheelZoom]);

    // Middle-click drag or Alt + left-drag smoothly grabs and pans zoomed pages without hurting text selection
    useEffect(() => {
      const scroller = containerRef.current;
      if (!scroller) return;

      let panActive = false;
      let startX = 0;
      let startY = 0;
      let startLeft = 0;
      let startTop = 0;

      // Capture phase, so a cancelled Alt press never reaches textglide's own pointerdown.
      const onPointerDown = (e: PointerEvent) => {
        if (e.pointerType === "touch" || !isPanPress(e)) return;
        e.preventDefault();
        panActive = true;
        setIsPanning(true);
        startX = e.clientX;
        startY = e.clientY;
        startLeft = scroller.scrollLeft;
        startTop = scroller.scrollTop;
      };

      const onPointerMove = (e: PointerEvent) => {
        if (!panActive) return;
        scroller.scrollLeft = startLeft - (e.clientX - startX);
        scroller.scrollTop = startTop - (e.clientY - startY);
      };

      const stopPan = () => {
        if (!panActive) return;
        panActive = false;
        setIsPanning(false);
      };

      scroller.addEventListener("pointerdown", onPointerDown, true);
      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", stopPan);
      window.addEventListener("pointercancel", stopPan);
      return () => {
        scroller.removeEventListener("pointerdown", onPointerDown, true);
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", stopPan);
        window.removeEventListener("pointercancel", stopPan);
      };
    }, []);

    // Selection bar + On-page highlight click popover detection
    useEffect(() => {
      const scroller = containerRef.current;
      if (!scroller) return;

      let lastPointerType = "mouse";
      let selectionTimer: ReturnType<typeof setTimeout> | null = null;
      let openedAt = { left: 0, top: 0 };
      const markOpened = () => {
        openedAt = { left: scroller.scrollLeft, top: scroller.scrollTop };
      };

      const showBarForSelection = (fromTouch: boolean): boolean => {
        const sel = window.getSelection();
        const picked = readTextSelection();
        if (!sel || !picked) return false;
        setClickedHighlight(null);
        const { text, page: pageNum, endPage } = picked;
        const verdict = selectionVerdict(text);
        if (verdict === "tooShort") {
          setSelectionBar(null);
          return true;
        }

        try {
          const rect = sel.getRangeAt(0).getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) {
            setSelectionBar(null);
            return true;
          }
          // Rough first guess; the layout effect below re-clamps with the bar's real width.
          const x = clampBarX(rect.left + rect.width / 2, Math.min(420, window.innerWidth - 16), window.innerWidth);
          // On touch screens the system copy/select menu sits above the selection, so go below it.
          const placeBelow = fromTouch || rect.top < 110;
          const y = placeBelow ? Math.min(window.innerHeight - 56, rect.bottom + (fromTouch ? 16 : 10)) : rect.top - 10;
          markOpened();
          setSelectionBar({ text, page: pageNum, endPage, x, y, placeBelow, tooLong: verdict === "tooLong" });
        } catch {
          setSelectionBar(null);
        }
        return true;
      };

      const handlePointerDown = (e: PointerEvent) => {
        lastPointerType = e.pointerType || "mouse";
      };

      // A finished mouse drag, or a plain press that cleared the selection. Touch and pen select without
      // a finished drag, so they follow the selection itself below.
      onTextSelectedRef.current = () => {
        if (lastPointerType !== "mouse" || showBarForSelection(false)) return;
        setSelectionBar(null);
        setClickedHighlight(null);
      };

      const handleClick = (e: Event) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest?.("[data-selection-ui]") || readTextSelection()) return;
        const fromTouch = lastPointerType !== "mouse";
        const hlSpan = target?.closest?.("[data-hl-id]") as HTMLElement | null;
        const hl = hlSpan?.dataset.hlId ? highlightsByIdRef.current.get(hlSpan.dataset.hlId) : undefined;
        if (!hlSpan || !hl) {
          if (!fromTouch) setClickedHighlight(null);
          return;
        }
        const rect = hlSpan.getBoundingClientRect();
        const x = clampBarX(rect.left + rect.width / 2, Math.min(260, window.innerWidth - 16), window.innerWidth);
        const placeBelow = fromTouch || rect.top < 110;
        markOpened();
        setClickedHighlight({ hl, x, y: placeBelow ? rect.bottom + 8 : rect.top - 8, placeBelow });
      };

      const clearPopovers = () => {
        // The last step of a drag's own auto-scroll is reported after the release that opened the bar.
        if (!movedFrom(openedAt, scroller)) return;
        setSelectionBar(null);
        setClickedHighlight(null);
      };
      const handleSelectionChange = () => {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed) {
          if (selectionTimer) clearTimeout(selectionTimer);
          selectionTimer = null;
          setSelectionBar(null);
          return;
        }
        if (lastPointerType === "mouse") return;
        if (selectionTimer) clearTimeout(selectionTimer);
        selectionTimer = setTimeout(() => {
          selectionTimer = null;
          showBarForSelection(true);
        }, 450);
      };

      scroller.addEventListener("pointerdown", handlePointerDown);
      scroller.addEventListener("click", handleClick);
      scroller.addEventListener("scroll", clearPopovers, { passive: true });
      document.addEventListener("selectionchange", handleSelectionChange);

      return () => {
        if (selectionTimer) clearTimeout(selectionTimer);
        scroller.removeEventListener("pointerdown", handlePointerDown);
        scroller.removeEventListener("click", handleClick);
        scroller.removeEventListener("scroll", clearPopovers);
        document.removeEventListener("selectionchange", handleSelectionChange);
      };
    }, []);

    // Re-centre the selection bar once its real width is known, so it never runs off a phone screen.
    useLayoutEffect(() => {
      const bar = selectionBarRef.current;
      if (!bar || !selectionBar) return;
      const clamped = clampBarX(selectionBar.x, bar.offsetWidth, window.innerWidth);
      if (Math.abs(clamped - selectionBar.x) > 0.5) {
        setSelectionBar((prev) => (prev ? { ...prev, x: clamped } : prev));
      }
    }, [selectionBar]);

    // Keep fit-to-width while the user hasn't picked a zoom: first open, window resize, phone rotation.
    useEffect(() => {
      if (!autoFitWidth || !onAutoFitZoom || dimsLoadedFor !== pdfProxy) return;
      const scroller = containerRef.current;
      if (!scroller) return;
      let frame = 0;
      const apply = () => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          const fitted = getFitWidthZoom();
          if (shouldApplyFit(zoom, fitted)) onAutoFitZoom(fitted);
        });
      };
      apply();
      if (typeof ResizeObserver === "undefined") return () => cancelAnimationFrame(frame);
      const ro = new ResizeObserver(apply);
      ro.observe(scroller);
      return () => {
        cancelAnimationFrame(frame);
        ro.disconnect();
      };
    }, [autoFitWidth, onAutoFitZoom, dimsLoadedFor, pdfProxy, getFitWidthZoom, zoom]);

    // Two-finger pinch on phones and tablets zooms the PDF (re-rendered sharp), not the whole page.
    useEffect(() => {
      const scroller = containerRef.current;
      if (!scroller || !onWheelZoom) return;
      let base = 0;
      const distance = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
      const onStart = (e: TouchEvent) => {
        base = e.touches.length === 2 ? distance(e.touches) : 0;
      };
      const onMove = (e: TouchEvent) => {
        if (e.touches.length !== 2 || base <= 0) return;
        e.preventDefault();
        const current = distance(e.touches);
        const step = pinchStep(base, current);
        if (step !== 0) {
          onWheelZoom(step);
          base = current;
        }
      };
      const onEnd = (e: TouchEvent) => {
        if (e.touches.length < 2) base = 0;
      };
      scroller.addEventListener("touchstart", onStart, { passive: true });
      scroller.addEventListener("touchmove", onMove, { passive: false });
      scroller.addEventListener("touchend", onEnd, { passive: true });
      scroller.addEventListener("touchcancel", onEnd, { passive: true });
      return () => {
        scroller.removeEventListener("touchstart", onStart);
        scroller.removeEventListener("touchmove", onMove);
        scroller.removeEventListener("touchend", onEnd);
        scroller.removeEventListener("touchcancel", onEnd);
      };
    }, [onWheelZoom]);

    // Build rows: single-page column OR book-style facing two-page spreads (cover 1, then 2-3, 4-5…)
    const pageRows = useMemo(() => {
      const total = pdfProxy.numPages;
      if (!twoPageSpread || total <= 1) {
        return Array.from({ length: total }, (_, i) => [i + 1]);
      }
      const rows: number[][] = [[1]];
      for (let p = 2; p <= total; p += 2) {
        if (p + 1 <= total) rows.push([p, p + 1]);
        else rows.push([p]);
      }
      return rows;
    }, [pdfProxy.numPages, twoPageSpread]);

    return (
      <div
        ref={containerRef}
        style={{ touchAction: "pan-x pan-y" }}
        className={`relative flex-1 overflow-auto px-2 py-5 sm:px-8 sm:py-7 ${
          isPanning ? "cursor-grabbing select-none" : ""
        }`}
      >
        {snipMode && (
          <div className="sticky top-2 z-30 mx-auto mb-3 flex w-fit max-w-[calc(100%-16px)] items-center gap-3 rounded-lg border border-[#bfdbfe] bg-[#eff6ff]/95 px-3 py-1.5 text-xs text-[#1e3a8a] shadow-md backdrop-blur-xs dark:border-[#1e3a8a] dark:bg-[#172554]/95 dark:text-[#dbeafe]">
            <span>{t("Drag over any figure, equation, or table to snip")}</span>
            {onCancelSnipMode && (
              <button
                type="button"
                onClick={onCancelSnipMode}
                className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-[#1d4ed8] hover:bg-[#dbeafe] dark:text-[#93c5fd] dark:hover:bg-[#1e3a8a]"
              >
                {t("Cancel")}
              </button>
            )}
          </div>
        )}
        <div className="flex min-w-max flex-col items-center gap-5 pb-56">
          {pageRows.map((row) => (
            <div
              key={row.join("-")}
              className="flex items-start justify-center gap-4"
            >
              {row.map((pageNum) => {
                const pageSecondary = searchPhrasesByPage.get(pageNum) || EMPTY_PHRASES;
                const pageQueryFallback =
                  highlightPage === pageNum || pageSecondary.length > 0 ? cleanQueryFallback : "";
                return (
                  <PdfPageSlot
                    key={`${pdfProxy.fingerprints[0]}-${pageNum}`}
                    pdfProxy={pdfProxy}
                    pageNumber={pageNum}
                    zoom={zoom}
                    rotation={rotation}
                    nightPaper={nightPaper}
                    inView={visiblePages.has(pageNum)}
                    fallbackWidth={baseDims.w}
                    fallbackHeight={baseDims.h}
                    isActiveTarget={highlightPage === pageNum}
                    highlightPhrase={highlightPhrase}
                    highlightSeq={highlightSeq}
                    focusedHighlightId={highlightPage === pageNum ? focusedHighlightId : null}
                    secondaryPhrases={pageSecondary}
                    searchQueryFallback={pageQueryFallback}
                    cascadeBaseIndex={cascadeOffsetByPage.get(pageNum) ?? 0}
                    hasMultiPageMatches={hasMultiPageMatches}
                    groundedBbox={
                      groundedRegion && groundedRegion.page === pageNum
                        ? groundedRegion.bbox
                        : null
                    }
                    groundedType={
                      groundedRegion && groundedRegion.page === pageNum
                        ? groundedRegion.type
                        : undefined
                    }
                    groundedSeq={groundedRegion?.seq ?? 0}
                    layoutRegions={
                      showLayoutBoxes ? pageLayouts?.get(pageNum)?.regions ?? null : null
                    }
                    snipMode={snipMode}
                    pageHighlights={highlightsByPage.get(pageNum) || EMPTY_HIGHLIGHTS}
                    registerNode={registerNode}
                    onInternalLinkJump={onInternalLinkJump}
                    onCaptureSnip={onCaptureSnip}
                    registerTextPage={registerTextPage}
                  />
                );
              })}
            </div>
          ))}
        </div>

        {/* Floating Selection Bar: Highlight (4 colors) · Note · Copy · Explain · Where defined? */}
        {selectionBar && (
          <div
            data-selection-ui
            ref={selectionBarRef}
            style={{ left: selectionBar.x, top: selectionBar.y }}
            onMouseDown={(e) => e.preventDefault()}
            className={`fixed z-40 flex max-w-[calc(100vw-16px)] -translate-x-1/2 flex-wrap items-center justify-center gap-1 rounded-lg border border-[#262626] bg-[#171717] px-1.5 py-1 text-xs text-white shadow-xl dark:border-[#404040] dark:bg-[#242424] ${
              selectionBar.placeBelow ? "" : "-translate-y-full"
            }`}
          >
            {selectionBar.tooLong && (
              <span className="px-2 py-1 text-[11px] text-white/80">
                {t("Too long to highlight (max {n} characters)", { n: SELECTION_MAX_CHARS })}
              </span>
            )}
            {onAddHighlight && !selectionBar.tooLong && (
              <div className="flex items-center gap-1 px-1">
                {HIGHLIGHT_SWATCHES.map((sw) => {
                  const isPreferred = sw.color === preferredHighlightColor;
                  return (
                    <button
                      key={sw.color}
                      type="button"
                      title={isPreferred ? `${t(sw.label)} ${t("(H)")}` : t(sw.label)}
                      aria-label={t(sw.label)}
                      onClick={() => {
                        const { page, endPage, text } = selectionBar;
                        setSelectionBar(null);
                        clearTextSelection();
                        onAddHighlight(page, text, sw.color, endPage);
                      }}
                      className={`h-6 w-6 sm:h-4 sm:w-4 rounded-full ${sw.bg} transition-transform hover:scale-125 ${
                        isPreferred ? "ring-2 ring-white" : "ring-1 ring-white/30"
                      }`}
                    />
                  );
                })}
              </div>
            )}

            {onAddNoteFromSelection && !selectionBar.tooLong && (
              <>
                <span className="h-3.5 w-px bg-white/20" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => {
                    const { page, text } = selectionBar;
                    setSelectionBar(null);
                    clearTextSelection();
                    onAddNoteFromSelection(page, text);
                  }}
                  className="rounded-md px-2.5 py-2 text-[11px] font-medium sm:px-2 sm:py-1 whitespace-nowrap transition-colors hover:bg-white/15"
                >
                  {t("Note")}
                </button>
              </>
            )}

            <span className="h-3.5 w-px bg-white/20" aria-hidden="true" />
            <button
              type="button"
              onClick={() => {
                const { text } = selectionBar;
                navigator.clipboard
                  ?.writeText(text)
                  .then(() => onCopiedText?.())
                  .catch(() => undefined);
                setSelectionBar(null);
                clearTextSelection();
              }}
              className="rounded-md px-2.5 py-2 text-[11px] font-medium sm:px-2 sm:py-1 whitespace-nowrap transition-colors hover:bg-white/15"
            >
              {t("Copy")}
            </button>

            {onSearchSelection && !selectionBar.tooLong && selectionBar.text.length <= 120 && (
              <>
                <span className="h-3.5 w-px bg-white/20" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => {
                    const { text } = selectionBar;
                    setSelectionBar(null);
                    clearTextSelection();
                    onSearchSelection(text);
                  }}
                  className="rounded-md px-2.5 py-2 text-[11px] font-medium sm:px-2 sm:py-1 whitespace-nowrap transition-colors hover:bg-white/15"
                >
                  {t("Find in PDF")}
                </button>
              </>
            )}

            {onExplainSelection && !selectionBar.tooLong && (
              <>
                <span className="h-3.5 w-px bg-white/20" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => {
                    const { page, text } = selectionBar;
                    setSelectionBar(null);
                    clearTextSelection();
                    onExplainSelection(page, text);
                  }}
                  className="rounded-md px-2.5 py-2 text-[11px] font-medium sm:px-2 sm:py-1 whitespace-nowrap transition-colors hover:bg-white/15"
                >
                  {t("Explain")}
                </button>
              </>
            )}

            {onFindDefinition && !selectionBar.tooLong && (
              <>
                <span className="h-3.5 w-px bg-white/20" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => {
                    const { page, text } = selectionBar;
                    setSelectionBar(null);
                    clearTextSelection();
                    onFindDefinition(page, text);
                  }}
                  className="rounded-md px-2.5 py-2 text-[11px] font-medium sm:px-2 sm:py-1 whitespace-nowrap transition-colors hover:bg-white/15"
                >
                  {t("Where defined?")}
                </button>
              </>
            )}
          </div>
        )}

        {/* Direct On-Page Highlight Popover (shows attached note + recolor, note, explain, copy, remove) */}
        {clickedHighlight && !selectionBar && (
          <div
            data-selection-ui
            style={{ left: clickedHighlight.x, top: clickedHighlight.y }}
            onMouseDown={(e) => e.preventDefault()}
            className={`fixed z-40 flex max-w-[min(320px,calc(100vw-16px))] -translate-x-1/2 flex-col rounded-lg border border-[#262626] bg-[#171717] text-xs text-white shadow-xl dark:border-[#404040] dark:bg-[#242424] ${
              clickedHighlight.placeBelow ? "" : "-translate-y-full"
            }`}
          >
            {clickedHighlight.hl.note && (
              <button
                type="button"
                onClick={() => {
                  const { id } = clickedHighlight.hl;
                  setClickedHighlight(null);
                  onEditHighlightNote?.(id);
                }}
                title={t("Click to edit note")}
                className="border-b border-white/15 px-2.5 py-1.5 text-left text-[11px] leading-snug text-white/90 hover:bg-white/10"
              >
                <span className="line-clamp-3">{clickedHighlight.hl.note}</span>
              </button>
            )}
            <div className="flex items-center gap-1 px-1.5 py-1">
              {onRecolorHighlight && (
                <div className="flex items-center gap-1 px-1">
                  {HIGHLIGHT_SWATCHES.map((sw) => {
                    const isCurrent = clickedHighlight.hl.color === sw.color;
                    return (
                      <button
                        key={sw.color}
                        type="button"
                        title={t(HIGHLIGHT_SWATCHES.find((x) => x.color === sw.color)?.label ?? "")}
                        aria-label={t("Change highlight color to {color}", { color: t(sw.color[0].toUpperCase() + sw.color.slice(1)).toLowerCase() })}
                        onClick={() => {
                          onRecolorHighlight(clickedHighlight.hl.id, sw.color);
                        }}
                        className={`h-6 w-6 sm:h-4 sm:w-4 rounded-full ${sw.bg} transition-transform hover:scale-125 ${
                          isCurrent ? "ring-2 ring-white" : "ring-1 ring-white/25"
                        }`}
                      />
                    );
                  })}
                </div>
              )}

              {(onEditHighlightNote || onAddNoteFromSelection) && (
                <>
                  <span className="h-3.5 w-px bg-white/20" aria-hidden="true" />
                  <button
                    type="button"
                    onClick={() => {
                      const { id, page, text } = clickedHighlight.hl;
                      setClickedHighlight(null);
                      if (onEditHighlightNote) {
                        onEditHighlightNote(id);
                      } else {
                        onAddNoteFromSelection?.(page, text);
                      }
                    }}
                    className="rounded-md px-2.5 py-2 text-[11px] font-medium sm:px-2 sm:py-1 whitespace-nowrap transition-colors hover:bg-white/15"
                  >
                    {clickedHighlight.hl.note ? t("Edit note") : t("Note")}
                  </button>
                </>
              )}

              {onExplainSelection && (
                <>
                  <span className="h-3.5 w-px bg-white/20" aria-hidden="true" />
                  <button
                    type="button"
                    onClick={() => {
                      const { page, text } = clickedHighlight.hl;
                      setClickedHighlight(null);
                      onExplainSelection(page, text);
                    }}
                    className="rounded-md px-2.5 py-2 text-[11px] font-medium sm:px-2 sm:py-1 whitespace-nowrap transition-colors hover:bg-white/15"
                  >
                    {t("Explain")}
                  </button>
                </>
              )}

              <span className="h-3.5 w-px bg-white/20" aria-hidden="true" />
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard
                    ?.writeText(clickedHighlight.hl.text)
                    .then(() => onCopiedText?.())
                    .catch(() => undefined);
                  setClickedHighlight(null);
                }}
                className="rounded-md px-2.5 py-2 text-[11px] font-medium sm:px-2 sm:py-1 whitespace-nowrap transition-colors hover:bg-white/15"
              >
                {t("Copy")}
              </button>

              {onDeleteHighlight && (
                <>
                  <span className="h-3.5 w-px bg-white/20" aria-hidden="true" />
                  <button
                    type="button"
                    onClick={() => {
                      const id = clickedHighlight.hl.id;
                      setClickedHighlight(null);
                      onDeleteHighlight(id);
                    }}
                    className="rounded-md px-2.5 py-2 text-[11px] font-medium sm:px-2 sm:py-1 text-[#fca5a5] whitespace-nowrap transition-colors hover:bg-[#dc2626]/25"
                  >
                    {t("Remove")}
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }
);

ContinuousPdfViewer.displayName = "ContinuousPdfViewer";
