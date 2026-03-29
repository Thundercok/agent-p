import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { TextLayer } from "pdfjs-dist";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";

export interface ContinuousPdfViewerHandle {
  scrollToPage: (page: number, smooth?: boolean) => void;
}

interface ContinuousPdfViewerProps {
  pdfProxy: PDFDocumentProxy;
  zoom: number;
  initialPage: number;
  highlightPage: number | null;
  highlightPhrase: string;
  onVisiblePageChange: (page: number) => void;
}

interface PdfPageSlotProps {
  pdfProxy: PDFDocumentProxy;
  pageNumber: number;
  zoom: number;
  fallbackWidth: number;
  fallbackHeight: number;
  isActiveTarget: boolean;
  highlightPhrase: string;
  registerNode: (page: number, el: HTMLDivElement | null) => void;
}

function normalizeStr(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

const PdfPageSlot: React.FC<PdfPageSlotProps> = React.memo(
  ({
    pdfProxy,
    pageNumber,
    zoom,
    fallbackWidth,
    fallbackHeight,
    isActiveTarget,
    highlightPhrase,
    registerNode,
  }) => {
    const slotRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const textLayerRef = useRef<HTMLDivElement | null>(null);
    const [inView, setInView] = useState(false);
    const [size, setSize] = useState<{ w: number; h: number }>({
      w: Math.round(fallbackWidth * zoom),
      h: Math.round(fallbackHeight * zoom),
    });

    useEffect(() => {
      setSize({
        w: Math.round(fallbackWidth * zoom),
        h: Math.round(fallbackHeight * zoom),
      });
    }, [fallbackWidth, fallbackHeight, zoom]);

    useEffect(() => {
      const el = slotRef.current;
      registerNode(pageNumber, el);
      if (!el) return;

      const observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (entry) setInView(entry.isIntersecting);
        },
        { rootMargin: "900px 0px" }
      );
      observer.observe(el);

      return () => {
        observer.disconnect();
        registerNode(pageNumber, null);
      };
    }, [pageNumber, registerNode]);

    useEffect(() => {
      if (!inView) return;

      let cancelled = false;
      let renderTask: RenderTask | null = null;
      let textLayerInstance: TextLayer | null = null;

      async function render() {
        const canvas = canvasRef.current;
        const textContainer = textLayerRef.current;
        if (!canvas || !textContainer) return;

        try {
          const page = await pdfProxy.getPage(pageNumber);
          if (cancelled) return;

          const viewport = page.getViewport({ scale: zoom });
          const w = Math.floor(viewport.width);
          const h = Math.floor(viewport.height);
          setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));

          const dpr = Math.min(window.devicePixelRatio || 1, 2.25);
          canvas.width = Math.floor(viewport.width * dpr);
          canvas.height = Math.floor(viewport.height * dpr);
          canvas.style.width = `${w}px`;
          canvas.style.height = `${h}px`;

          const ctx = canvas.getContext("2d");
          if (!ctx) return;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, viewport.width, viewport.height);

          renderTask = page.render({ canvasContext: ctx, viewport });
          await renderTask.promise;
          if (cancelled) return;

          // Native selectable PDF.js TextLayer
          textContainer.innerHTML = "";
          textContainer.style.setProperty("--scale-factor", String(zoom));
          const textContent = await page.getTextContent();
          if (cancelled) return;

          textLayerInstance = new TextLayer({
            textContentSource: textContent,
            container: textContainer,
            viewport,
          });
          await textLayerInstance.render();
          if (cancelled) return;

          applyHighlight(textContainer, isActiveTarget ? highlightPhrase : "");
        } catch (err: unknown) {
          const name = err instanceof Error ? err.name : "";
          if (name !== "RenderingCancelledException" && !cancelled) {
            // Silently recover if page was torn down mid-scroll
          }
        }
      }

      render();

      return () => {
        cancelled = true;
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
      };
    }, [inView, pdfProxy, pageNumber, zoom, isActiveTarget, highlightPhrase]);

    // Fast highlight update without re-rendering canvas when highlight changes on already-rendered page
    useEffect(() => {
      if (!inView || !textLayerRef.current) return;
      applyHighlight(textLayerRef.current, isActiveTarget ? highlightPhrase : "");
    }, [inView, isActiveTarget, highlightPhrase]);

    return (
      <div
        ref={slotRef}
        data-page-number={pageNumber}
        style={{ width: size.w, height: size.h }}
        className={`relative mx-auto bg-white transition-shadow duration-200 pdf-page-shadow ${
          isActiveTarget
            ? "ring-2 ring-[#2563eb] ring-offset-4 ring-offset-[#f4f4f4] dark:ring-[#60a5fa] dark:ring-offset-[#111111]"
            : ""
        }`}
      >
        {inView ? (
          <>
            <canvas ref={canvasRef} className="block" />
            <div ref={textLayerRef} className="textLayer" />
          </>
        ) : (
          <div className="flex h-full w-full items-center justify-center text-xs font-code text-[#a3a3a3]">
            {pageNumber}
          </div>
        )}
      </div>
    );
  }
);

function applyHighlight(container: HTMLElement, phrase: string) {
  const spans = Array.from(container.querySelectorAll("span"));
  for (const span of spans) {
    span.classList.remove("pdf-match-span");
  }
  const clean = phrase.trim();
  if (!clean || spans.length === 0) return;

  const words = normalizeStr(clean)
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);
  if (words.length === 0) return;

  // Find contiguous spans whose combined text best contains the target phrase words
  const normPhrase = normalizeStr(clean);
  let matchedAny = false;
  for (const span of spans) {
    const txt = normalizeStr(span.textContent || "");
    if (!txt) continue;
    if (normPhrase.includes(txt) && txt.length >= 5) {
      span.classList.add("pdf-match-span");
      matchedAny = true;
    }
  }
  if (!matchedAny) {
    for (const span of spans) {
      const txt = normalizeStr(span.textContent || "");
      if (!txt) continue;
      let hits = 0;
      for (const w of words) {
        if (txt.includes(w)) hits++;
      }
      if (hits >= Math.min(2, words.length)) {
        span.classList.add("pdf-match-span");
      }
    }
  }
}

export const ContinuousPdfViewer = forwardRef<
  ContinuousPdfViewerHandle,
  ContinuousPdfViewerProps
>(({ pdfProxy, zoom, initialPage, highlightPage, highlightPhrase, onVisiblePageChange }, ref) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pageNodesRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const [baseDims, setBaseDims] = useState<{ w: number; h: number }>({ w: 612, h: 792 });
  const initialJumpDoneRef = useRef<PDFDocumentProxy | null>(null);

  useEffect(() => {
    let active = true;
    pdfProxy
      .getPage(1)
      .then((p) => {
        if (!active) return;
        const vp = p.getViewport({ scale: 1 });
        setBaseDims({ w: vp.width, h: vp.height });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [pdfProxy]);

  const registerNode = React.useCallback((page: number, el: HTMLDivElement | null) => {
    if (el) pageNodesRef.current.set(page, el);
    else pageNodesRef.current.delete(page);
  }, []);

  const scrollToPage = React.useCallback((page: number, smooth = true) => {
    const target = pageNodesRef.current.get(page);
    if (target) {
      target.scrollIntoView({
        behavior: smooth ? "smooth" : "auto",
        block: "start",
      });
    }
  }, []);

  useImperativeHandle(ref, () => ({ scrollToPage }), [scrollToPage]);

  // Auto-resume at initialPage once document mounts
  useEffect(() => {
    if (initialJumpDoneRef.current === pdfProxy) return;
    initialJumpDoneRef.current = pdfProxy;
    if (initialPage > 1) {
      const timer = setTimeout(() => {
        scrollToPage(initialPage, false);
      }, 60);
      return () => clearTimeout(timer);
    }
  }, [pdfProxy, initialPage, scrollToPage]);

  // Track currently visible page on scroll
  useEffect(() => {
    const scroller = containerRef.current;
    if (!scroller) return;

    let rafId = 0;
    const handleScroll = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        const scrollerRect = scroller.getBoundingClientRect();
        const midY = scrollerRect.top + scrollerRect.height * 0.35;
        let closestPage = 1;
        let closestDist = Infinity;

        pageNodesRef.current.forEach((node, pageNum) => {
          const rect = node.getBoundingClientRect();
          const center = rect.top + rect.height / 2;
          const dist = Math.abs(center - midY);
          if (dist < closestDist) {
            closestDist = dist;
            closestPage = pageNum;
          }
        });

        onVisiblePageChange(closestPage);
      });
    };

    scroller.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", handleScroll);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [onVisiblePageChange]);

  const pages = Array.from({ length: pdfProxy.numPages }, (_, i) => i + 1);

  return (
    <div
      ref={containerRef}
      className="flex-1 overflow-y-auto px-4 py-7 sm:px-8"
    >
      <div className="flex flex-col items-center gap-5 pb-16">
        {pages.map((pageNum) => (
          <PdfPageSlot
            key={`${pdfProxy.fingerprints[0]}-${pageNum}`}
            pdfProxy={pdfProxy}
            pageNumber={pageNum}
            zoom={zoom}
            fallbackWidth={baseDims.w}
            fallbackHeight={baseDims.h}
            isActiveTarget={highlightPage === pageNum}
            highlightPhrase={highlightPhrase}
            registerNode={registerNode}
          />
        ))}
      </div>
    </div>
  );
});

ContinuousPdfViewer.displayName = "ContinuousPdfViewer";
