import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import {
  DEFAULT_SPLIT_RATIO,
  MAX_SNIPS_PER_DOC,
  MAX_SPLIT_RATIO,
  MIN_SNIP_BOX_PX,
  MIN_SPLIT_RATIO,
  clampSplitRatio,
  defaultSnipLabel,
  isValidSnipRect,
  mapRectToCanvasPixels,
  normalizeSelectionRect,
} from "../src/lib/snipTools";
import {
  adoptRemoteMeta,
  buildBackup,
  mergeBackup,
  parseBackup,
} from "../src/lib/backup";
import type { SavedSnip, StoredPdfMeta } from "../src/types";

const root = resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(resolve(root, rel), "utf8");

function makeSnip(overrides: Partial<SavedSnip> = {}): SavedSnip {
  return {
    id: "snip-1",
    page: 12,
    label: "Theorem 4.2 (p. 12)",
    dataUrl:
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
    width: 320,
    height: 140,
    pinned: true,
    createdAt: 1700000000000,
    ...overrides,
  };
}

function makeMeta(overrides: Partial<StoredPdfMeta> = {}): StoredPdfMeta {
  return {
    id: "doc-calc",
    fileName: "Calculus.pdf",
    fileSize: 2048000,
    pageCount: 600,
    lastPage: 42,
    zoom: 1,
    pinnedPages: [12],
    highlights: [],
    notes: [],
    snips: [makeSnip()],
    openedAt: 1700000000000,
    ...overrides,
  };
}

test("normalizeSelectionRect handles all drag directions and clamps inside container", () => {
  assert.deepEqual(normalizeSelectionRect(10, 20, 110, 95, 500, 700), {
    left: 10,
    top: 20,
    width: 100,
    height: 75,
  });
  // Bottom-right to top-left drag
  assert.deepEqual(normalizeSelectionRect(110, 95, 10, 20, 500, 700), {
    left: 10,
    top: 20,
    width: 100,
    height: 75,
  });
  // Out-of-bounds drag gets clamped to [0, containerW] x [0, containerH]
  assert.deepEqual(normalizeSelectionRect(-30, 680, 540, 750, 500, 700), {
    left: 0,
    top: 680,
    width: 500,
    height: 20,
  });
});

test("isValidSnipRect enforces minimum snip dimensions", () => {
  assert.equal(isValidSnipRect({ left: 0, top: 0, width: MIN_SNIP_BOX_PX - 1, height: 40 }), false);
  assert.equal(isValidSnipRect({ left: 0, top: 0, width: 40, height: MIN_SNIP_BOX_PX - 1 }), false);
  assert.equal(isValidSnipRect({ left: 0, top: 0, width: MIN_SNIP_BOX_PX, height: MIN_SNIP_BOX_PX }), true);
});

test("mapRectToCanvasPixels maps CSS selection to high-DPR canvas pixels and clamps safely", () => {
  // 2x Retina DPR: 500x700 CSS -> 1000x1400 backing canvas
  assert.deepEqual(
    mapRectToCanvasPixels({ left: 50, top: 100, width: 200, height: 150 }, 500, 700, 1000, 1400),
    { sx: 100, sy: 200, sw: 400, sh: 300 },
  );

  // Edge clamp stays inside backing canvas bounds
  const clamped = mapRectToCanvasPixels(
    { left: -25, top: 650, width: 600, height: 120 },
    500,
    700,
    1000,
    1400,
  );
  assert.ok(clamped !== null);
  assert.equal(clamped.sx, 0);
  assert.equal(clamped.sy, 1300);
  assert.ok(clamped.sx + clamped.sw <= 1000);
  assert.ok(clamped.sy + clamped.sh <= 1400);

  // Degenerate dimensions return null
  assert.equal(
    mapRectToCanvasPixels({ left: 0, top: 0, width: 50, height: 50 }, 0, 700, 1000, 1400),
    null,
  );
  assert.equal(
    mapRectToCanvasPixels({ left: 0, top: 0, width: 50, height: 50 }, 500, 700, 0, 1400),
    null,
  );
});

test("clampSplitRatio constrains width ratio and recovers from NaN", () => {
  assert.equal(clampSplitRatio(0.1), MIN_SPLIT_RATIO);
  assert.equal(clampSplitRatio(0.95), MAX_SPLIT_RATIO);
  assert.equal(clampSplitRatio(0.42), 0.42);
  assert.equal(clampSplitRatio(Number.NaN), DEFAULT_SPLIT_RATIO);
});

test("defaultSnipLabel prefers printed textbook label when distinct from PDF page", () => {
  assert.equal(defaultSnipLabel(512, 1, "A75"), "A75 · Snip 1");
  assert.equal(defaultSnipLabel(42, 2, "42"), "p. 42 · Snip 2");
  assert.equal(defaultSnipLabel(42, 1), "p. 42 · Snip 1");
  assert.equal(defaultSnipLabel(7, 3, "vii"), "vii · Snip 3");
});

test("buildBackup and parseBackup round-trip valid snips and sanitize unsafe entries", () => {
  const meta = makeMeta({
    snips: [
      makeSnip({ id: "s1", page: 12, label: "Eq 1", pinned: true }),
      makeSnip({ id: "s2", page: 540, label: "A75 · Snip 1", pinned: false }),
    ],
  });
  const backup = buildBackup([meta]);
  assert.equal(backup.documents.length, 1);
  assert.equal(backup.documents[0].snips?.length, 2);

  const parsed = parseBackup(JSON.stringify(backup));
  assert.equal(parsed.documents[0].snips?.length, 2);
  assert.equal(parsed.documents[0].snips?.[0].label, "Eq 1");
  assert.equal(parsed.documents[0].snips?.[0].pinned, true);
  assert.equal(parsed.documents[0].snips?.[1].pinned, undefined);

  // Sanitization rejects non-image URLs, SVG payloads, out-of-range pages, and oversized data URLs
  const malicious = {
    app: "agent-p",
    version: 1,
    exportedAt: "2026-12-18T00:00:00.000Z",
    documents: [
      {
        id: "doc-1",
        fileName: "Text.pdf",
        fileSize: 1000,
        pageCount: 50,
        lastPage: 1,
        pinnedPages: [],
        highlights: [],
        notes: [],
        snips: [
          makeSnip({ id: "good", page: 10 }),
          makeSnip({ id: "bad-url", page: 10, dataUrl: "https://evil.example/a.png" }),
          makeSnip({ id: "bad-svg", page: 10, dataUrl: "data:image/svg+xml;base64,PHN2Zz4=" }),
          makeSnip({ id: "bad-page", page: 999 }),
          makeSnip({
            id: "too-big",
            page: 10,
            dataUrl: `data:image/png;base64,${"A".repeat(260_010)}`,
          }),
        ],
      },
    ],
  };
  const sanitized = parseBackup(JSON.stringify(malicious));
  assert.deepEqual(
    (sanitized.documents[0].snips ?? []).map((s) => s.id),
    ["good"],
  );
});

test("mergeBackup deduplicates snips by id, respects cap, and adoptRemoteMeta carries remote snips", () => {
  const local = makeMeta({
    snips: [makeSnip({ id: "existing", page: 5, label: "Local eq" })],
  });
  const incomingBackup = buildBackup([
    makeMeta({
      snips: [
        makeSnip({ id: "existing", page: 5, label: "Duplicate" }),
        makeSnip({ id: "new-one", page: 20, label: "New diagram" }),
      ],
    }),
  ]);
  const result = mergeBackup([local], incomingBackup);
  assert.equal(result.updated.length, 1);
  assert.deepEqual(
    result.updated[0].snips?.map((s) => s.id),
    ["existing", "new-one"],
  );
  assert.equal(result.updated[0].snips?.[0].label, "Local eq");
  assert.ok((result.updated[0].snips?.length ?? 0) <= MAX_SNIPS_PER_DOC);

  const remote = makeMeta({
    snips: [makeSnip({ id: "s1" }), makeSnip({ id: "s2", page: 88 })],
  });
  const adopted = adoptRemoteMeta(local, remote);
  assert.deepEqual(
    adopted.snips?.map((s) => s.id),
    ["s1", "s2"],
  );
});

test("split reference view and snipping are wired with calm chrome, accessibility, and reduced-motion guard", () => {
  const splitPane = read("src/components/SplitReferencePane.tsx");
  assert.ok(splitPane.includes("<aside"));
  assert.ok(splitPane.includes('aria-label={t("Split reference view")}'));
  assert.ok(splitPane.includes('role="separator"'));
  assert.ok(splitPane.includes('aria-orientation="vertical"'));
  assert.ok(splitPane.includes("resolvePageInput"));
  assert.ok(splitPane.includes("split-pane-enter"));
  assert.ok(splitPane.includes("cropCanvasRegionToDataUrl"));

  const viewer = read("src/components/ContinuousPdfViewer.tsx");
  assert.ok(viewer.includes("snipMode?: boolean"));
  assert.ok(viewer.includes("onCaptureSnip?:"));
  assert.ok(viewer.includes("cropCanvasRegionToDataUrl"));
  assert.ok(viewer.includes("normalizeSelectionRect"));

  const studio = read("src/components/ReadingStudioMenu.tsx");
  const lens = read("src/components/ReaderLens.tsx");
  const shortcuts = read("src/components/ShortcutsModal.tsx");
  const app = read("src/App.tsx");
  assert.ok(studio.includes("onToggleSplitView"));
  assert.ok(studio.includes("onToggleSnipMode"));
  assert.ok(lens.includes("onOpenInSplitView"));
  assert.ok(shortcuts.includes("Toggle split reference view"));
  assert.ok(shortcuts.includes("Snip figure or equation"));
  assert.ok(app.includes("<SplitReferencePane"));
  assert.ok(app.includes("handleCaptureSnip"));
  assert.ok(app.includes('e.key.toLowerCase() === "v"'));
  assert.ok(app.includes('e.key.toLowerCase() === "c"'));

  const css = read("src/index.css");
  assert.ok(css.includes("@keyframes splitPaneEnter"));
  assert.ok(css.includes(".split-pane-enter"));
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*\.split-pane-enter/);
});
