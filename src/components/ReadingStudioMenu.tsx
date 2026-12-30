import React, { useEffect, useRef, useState } from "react";
import {
  Columns2,
  Contrast,
  FileText,
  Maximize2,
  Minus,
  Moon,
  PanelRight,
  Plus,
  RotateCw,
  Scan,
  Scissors,
  SlidersHorizontal,
  Sun,
} from "lucide-react";
import { t, useLang, type Lang } from "../lib/i18n";
import {
  getUiScaleOption,
  UI_SCALE_OPTIONS,
  type UiFontScale,
} from "../lib/uiScale";
import { ZOOM_MAX, ZOOM_MIN } from "../lib/zoom";

interface ReadingStudioMenuProps {
  hasDocument: boolean;
  zoom: number;
  autoFit: boolean;
  twoPageSpread: boolean;
  rotation: number;
  darkMode: boolean;
  nightPaper: boolean;
  uiScale: UiFontScale;
  lang: Lang;
  onStepZoom: (delta: number) => void;
  onSetZoom: (zoom: number) => void;
  onFitWidth: () => void;
  onFitPage: () => void;
  onToggleSpread: () => void;
  onRotate: () => void;
  onEnterFocusMode: () => void;
  splitOpen?: boolean;
  snipMode?: boolean;
  snipCount?: number;
  showLayoutBoxes?: boolean;
  onToggleSplitView?: () => void;
  onToggleSnipMode?: () => void;
  onToggleLayoutBoxes?: () => void;
  onSelectAppearance: (mode: "light" | "dark" | "night") => void;
  onChangeUiScale: (scale: UiFontScale) => void;
  onChangeLang: (lang: Lang) => void;
  className?: string;
}

/**
 * Compact, tactile Reading Studio trigger + popover in `<header>`.
 * Consolidates zoom slider & presets, page layout (spread, rotate, focus),
 * visual paper mood cards (Light / Dark / Night Paper), UI text scale (S/M/L/XL),
 * and language switch into one serene, interactive control deck.
 */
export const ReadingStudioMenu: React.FC<ReadingStudioMenuProps> = ({
  hasDocument,
  zoom,
  autoFit,
  twoPageSpread,
  rotation,
  darkMode,
  nightPaper,
  uiScale,
  lang,
  onStepZoom,
  onSetZoom,
  onFitWidth,
  onFitPage,
  onToggleSpread,
  onRotate,
  onEnterFocusMode,
  splitOpen = false,
  snipMode = false,
  snipCount = 0,
  showLayoutBoxes = false,
  onToggleSplitView,
  onToggleSnipMode,
  onToggleLayoutBoxes,
  onSelectAppearance,
  onChangeUiScale,
  onChangeLang,
  className = "",
}) => {
  useLang();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const activeScale = getUiScaleOption(uiScale);
  const zoomPct = Math.round(zoom * 100);
  const appearanceMode: "light" | "dark" | "night" = !darkMode
    ? "light"
    : nightPaper
      ? "night"
      : "dark";

  const hasCustomView =
    uiScale !== "md" ||
    (hasDocument && (twoPageSpread || rotation !== 0 || splitOpen || snipMode || showLayoutBoxes));

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  // Move keyboard focus into the popover when it opens (Escape returns it to the trigger).
  useEffect(() => {
    if (!open) return;
    const first = rootRef.current?.querySelector<HTMLElement>(
      '[role="dialog"] button:not(:disabled), [role="dialog"] input, [role="dialog"] select'
    );
    first?.focus();
  }, [open]);

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t("Display & reading settings")}
        title={t("Display & reading settings")}
        className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563eb] dark:focus-visible:ring-[#60a5fa] ${
          open || hasCustomView
            ? "border-[#bfdbfe] bg-[#eff6ff] text-[#1d4ed8] dark:border-[#1e3a8a] dark:bg-[#1e3a8a]/30 dark:text-[#93c5fd]"
            : "border-[#e4e4e7] bg-[#fafafa] text-[#3f3f46] hover:border-[#d4d4d8] hover:bg-[#f4f4f5] hover:text-[#18181b] dark:border-[#27272a] dark:bg-[#1c1f26] dark:text-[#d4d4d8] dark:hover:border-[#3f3f46] dark:hover:bg-[#232730] dark:hover:text-[#fafafa]"
        }`}
      >
        <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
        {hasDocument ? (
          <span className="font-code text-[11px]">{zoomPct}%</span>
        ) : (
          <span aria-hidden="true" className="font-semibold tracking-tight">
            Aa
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={t("Display & reading settings")}
          className="popover-enter absolute right-0 top-10 z-50 w-72 rounded-xl border border-[#e4e4e7] bg-[#ffffff] p-3.5 shadow-xl dark:border-[#27272a] dark:bg-[#181a20]"
        >
          {/* 1. Interactive Zoom Deck (when a PDF is open) */}
          {hasDocument && (
            <div className="pb-3 border-b border-[#f0f0f2] dark:border-[#262932]">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#18181b] dark:text-[#f4f4f5]">
                  {t("Zoom")}
                </span>
                <span className="font-code text-xs font-semibold text-[#2563eb] dark:text-[#60a5fa]">
                  {zoomPct}%
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onStepZoom(-0.15)}
                  aria-label={t("Zoom out")}
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#e4e4e7] bg-[#fafafa] text-[#3f3f46] transition-colors hover:bg-[#f0f0f2] dark:border-[#2d3039] dark:bg-[#1f222b] dark:text-[#d4d4d8] dark:hover:bg-[#282c37]"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <input
                  type="range"
                  min={Math.round(ZOOM_MIN * 100)}
                  max={Math.round(ZOOM_MAX * 100)}
                  step={5}
                  value={Math.max(
                    Math.round(ZOOM_MIN * 100),
                    Math.min(Math.round(ZOOM_MAX * 100), zoomPct)
                  )}
                  aria-label={t("Zoom slider")}
                  onChange={(e) => onSetZoom(Number(e.target.value) / 100)}
                  className="h-1.5 flex-1 cursor-pointer accent-[#2563eb] dark:accent-[#60a5fa]"
                />
                <button
                  type="button"
                  onClick={() => onStepZoom(0.15)}
                  aria-label={t("Zoom in")}
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#e4e4e7] bg-[#fafafa] text-[#3f3f46] transition-colors hover:bg-[#f0f0f2] dark:border-[#2d3039] dark:bg-[#1f222b] dark:text-[#d4d4d8] dark:hover:bg-[#282c37]"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="mt-2 grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={onFitWidth}
                  className={`h-7 rounded-md border px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                    autoFit
                      ? "border-[#bfdbfe] bg-[#eff6ff] text-[#2563eb] dark:border-[#1e3a8a] dark:bg-[#1e3a8a]/35 dark:text-[#93c5fd]"
                      : "border-[#e4e4e7] bg-[#fafafa] text-[#52525b] hover:bg-[#f4f4f5] hover:text-[#18181b] dark:border-[#2d3039] dark:bg-[#1f222b] dark:text-[#a1a1aa] dark:hover:text-[#f4f4f5]"
                  }`}
                >
                  {t("Fit page to width")}
                </button>
                <button
                  type="button"
                  onClick={onFitPage}
                  className="h-7 rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2 text-[11px] font-medium text-[#52525b] whitespace-nowrap transition-colors hover:bg-[#f4f4f5] hover:text-[#18181b] dark:border-[#2d3039] dark:bg-[#1f222b] dark:text-[#a1a1aa] dark:hover:text-[#f4f4f5]"
                >
                  {t("Fit whole page")}
                </button>
              </div>
            </div>
          )}

          {/* 2. Page Layout & Playful Rotate / Focus Controls (when a PDF is open) */}
          {hasDocument && (
            <div className="py-3 border-b border-[#f0f0f2] dark:border-[#262932]">
              <span className="mb-2 block text-xs font-semibold text-[#18181b] dark:text-[#f4f4f5]">
                {t("Page view")}
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={onToggleSpread}
                  aria-pressed={twoPageSpread}
                  className={`flex flex-col items-center justify-center gap-1 rounded-lg border py-2 text-[11px] font-medium transition-colors ${
                    twoPageSpread
                      ? "border-[#bfdbfe] bg-[#eff6ff] text-[#2563eb] dark:border-[#1e3a8a] dark:bg-[#1e3a8a]/35 dark:text-[#93c5fd]"
                      : "border-[#e4e4e7] bg-[#fafafa] text-[#52525b] hover:bg-[#f4f4f5] hover:text-[#18181b] dark:border-[#2d3039] dark:bg-[#1f222b] dark:text-[#a1a1aa] dark:hover:text-[#f4f4f5]"
                  }`}
                >
                  {twoPageSpread ? (
                    <Columns2 className="h-3.5 w-3.5" />
                  ) : (
                    <FileText className="h-3.5 w-3.5" />
                  )}
                  <span className="whitespace-nowrap">
                    {twoPageSpread ? t("Spread") : t("Single")}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={onRotate}
                  aria-label={t("Rotate pages")}
                  className={`flex flex-col items-center justify-center gap-1 rounded-lg border py-2 text-[11px] font-medium transition-colors ${
                    rotation !== 0
                      ? "border-[#bfdbfe] bg-[#eff6ff] text-[#2563eb] dark:border-[#1e3a8a] dark:bg-[#1e3a8a]/35 dark:text-[#93c5fd]"
                      : "border-[#e4e4e7] bg-[#fafafa] text-[#52525b] hover:bg-[#f4f4f5] hover:text-[#18181b] dark:border-[#2d3039] dark:bg-[#1f222b] dark:text-[#a1a1aa] dark:hover:text-[#f4f4f5]"
                  }`}
                >
                  <RotateCw
                    className="h-3.5 w-3.5 transition-transform duration-200"
                    style={{ transform: `rotate(${rotation}deg)` }}
                  />
                  <span className="font-code whitespace-nowrap">
                    {rotation === 0 ? t("Rotate") : `${rotation}°`}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onEnterFocusMode();
                  }}
                  className="flex flex-col items-center justify-center gap-1 rounded-lg border border-[#e4e4e7] bg-[#fafafa] py-2 text-[11px] font-medium text-[#52525b] transition-colors hover:bg-[#f4f4f5] hover:text-[#18181b] dark:border-[#2d3039] dark:bg-[#1f222b] dark:text-[#a1a1aa] dark:hover:text-[#f4f4f5]"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                  <span className="whitespace-nowrap">{t("Focus")}</span>
                </button>
              </div>

              {(onToggleSplitView || onToggleSnipMode) && (
                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  {onToggleSplitView && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onToggleSplitView();
                      }}
                      aria-pressed={splitOpen}
                      className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                        splitOpen
                          ? "border-[#bfdbfe] bg-[#eff6ff] text-[#2563eb] dark:border-[#1e3a8a] dark:bg-[#1e3a8a]/35 dark:text-[#93c5fd]"
                          : "border-[#e4e4e7] bg-[#fafafa] text-[#52525b] hover:bg-[#f4f4f5] hover:text-[#18181b] dark:border-[#2d3039] dark:bg-[#1f222b] dark:text-[#a1a1aa] dark:hover:text-[#f4f4f5]"
                      }`}
                    >
                      <PanelRight className="h-3.5 w-3.5 shrink-0" />
                      <span>{t("Split reference")}</span>
                    </button>
                  )}

                  {onToggleSnipMode && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onToggleSnipMode();
                      }}
                      aria-pressed={snipMode}
                      className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                        snipMode
                          ? "border-[#2563eb] bg-[#2563eb] text-white dark:border-[#3b82f6] dark:bg-[#3b82f6]"
                          : "border-[#e4e4e7] bg-[#fafafa] text-[#52525b] hover:bg-[#f4f4f5] hover:text-[#18181b] dark:border-[#2d3039] dark:bg-[#1f222b] dark:text-[#a1a1aa] dark:hover:text-[#f4f4f5]"
                      }`}
                    >
                      <Scissors className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        {snipCount > 0 ? t("Snip ({n})", { n: snipCount }) : t("Snip region")}
                      </span>
                    </button>
                  )}
                </div>
              )}

              {onToggleLayoutBoxes && (
                <button
                  type="button"
                  onClick={onToggleLayoutBoxes}
                  aria-pressed={showLayoutBoxes}
                  className={`mt-1.5 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                    showLayoutBoxes
                      ? "border-[#bfdbfe] bg-[#eff6ff] text-[#2563eb] dark:border-[#1e3a8a] dark:bg-[#1e3a8a]/35 dark:text-[#93c5fd]"
                      : "border-[#e4e4e7] bg-[#fafafa] text-[#52525b] hover:bg-[#f4f4f5] hover:text-[#18181b] dark:border-[#2d3039] dark:bg-[#1f222b] dark:text-[#a1a1aa] dark:hover:text-[#f4f4f5]"
                  }`}
                >
                  <Scan className="h-3.5 w-3.5 shrink-0" />
                  <span>{showLayoutBoxes ? t("Hide layout regions") : t("Layout regions")}</span>
                </button>
              )}
            </div>
          )}

          {/* 3. Visual Paper & Theme Mood Swatches */}
          <div className={`${hasDocument ? "py-3" : "pb-3"} border-b border-[#f0f0f2] dark:border-[#262932]`}>
            <span className="mb-2 block text-xs font-semibold text-[#18181b] dark:text-[#f4f4f5]">
              {t("Reading mood")}
            </span>
            <div className={`grid gap-1.5 ${hasDocument ? "grid-cols-3" : "grid-cols-2"}`}>
              <button
                type="button"
                onClick={() => onSelectAppearance("light")}
                aria-pressed={appearanceMode === "light"}
                className={`flex flex-col items-center gap-1 rounded-lg border py-2 text-[11px] font-medium transition-colors ${
                  appearanceMode === "light"
                    ? "border-[#2563eb] bg-[#eff6ff] text-[#1d4ed8] dark:border-[#60a5fa] dark:bg-[#1e3a8a]/35 dark:text-[#93c5fd]"
                    : "border-[#e4e4e7] bg-[#fafafa] text-[#52525b] hover:bg-[#f4f4f5] dark:border-[#2d3039] dark:bg-[#1f222b] dark:text-[#a1a1aa]"
                }`}
              >
                <span className="flex h-5 w-7 items-center justify-center rounded border border-[#d4d4d8] bg-[#ffffff] text-[#18181b]">
                  <Sun className="h-3 w-3" />
                </span>
                <span className="whitespace-nowrap">{t("Light")}</span>
              </button>

              <button
                type="button"
                onClick={() => onSelectAppearance("dark")}
                aria-pressed={appearanceMode === "dark"}
                className={`flex flex-col items-center gap-1 rounded-lg border py-2 text-[11px] font-medium transition-colors ${
                  appearanceMode === "dark"
                    ? "border-[#2563eb] bg-[#eff6ff] text-[#1d4ed8] dark:border-[#60a5fa] dark:bg-[#1e3a8a]/35 dark:text-[#93c5fd]"
                    : "border-[#e4e4e7] bg-[#fafafa] text-[#52525b] hover:bg-[#f4f4f5] dark:border-[#2d3039] dark:bg-[#1f222b] dark:text-[#a1a1aa]"
                }`}
              >
                <span className="flex h-5 w-7 items-center justify-center rounded border border-[#3f3f46] bg-[#181a20] text-[#f4f4f5]">
                  <Moon className="h-3 w-3" />
                </span>
                <span className="whitespace-nowrap">{t("Dark")}</span>
              </button>

              {hasDocument && (
                <button
                  type="button"
                  onClick={() => onSelectAppearance("night")}
                  aria-pressed={appearanceMode === "night"}
                  className={`flex flex-col items-center gap-1 rounded-lg border py-2 text-[11px] font-medium transition-colors ${
                    appearanceMode === "night"
                      ? "border-[#2563eb] bg-[#eff6ff] text-[#1d4ed8] dark:border-[#60a5fa] dark:bg-[#1e3a8a]/35 dark:text-[#93c5fd]"
                      : "border-[#e4e4e7] bg-[#fafafa] text-[#52525b] hover:bg-[#f4f4f5] dark:border-[#2d3039] dark:bg-[#1f222b] dark:text-[#a1a1aa]"
                  }`}
                >
                  <span className="flex h-5 w-7 items-center justify-center rounded border border-[#3f3f46] bg-[#111317] text-[#fbbf24]">
                    <Contrast className="h-3 w-3" />
                  </span>
                  <span className="whitespace-nowrap">{t("Night paper")}</span>
                </button>
              )}
            </div>
          </div>

          {/* 4. Typography Scale (S / M / L / XL) */}
          <div className="py-3 border-b border-[#f0f0f2] dark:border-[#262932]">
            <div className="mb-2 flex items-baseline justify-between gap-2">
              <span className="text-xs font-semibold text-[#18181b] dark:text-[#f4f4f5]">
                {t("Text size")}
              </span>
              <span className="font-code text-[11px] text-[#71717a] dark:text-[#a1a1aa]">
                {t(activeScale.labelKey)} · {activeScale.percentLabel}
              </span>
            </div>
            <div
              role="radiogroup"
              aria-label={t("Text size")}
              className="grid grid-cols-4 gap-1 rounded-lg bg-[#f4f4f5] p-1 dark:bg-[#111317]"
            >
              {UI_SCALE_OPTIONS.map((opt) => {
                const selected = opt.id === uiScale;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={`${opt.shortLabel} — ${t(opt.labelKey)}`}
                    onClick={() => onChangeUiScale(opt.id)}
                    className={`flex h-8 items-center justify-center rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
                      selected
                        ? "bg-[#ffffff] text-[#2563eb] shadow-xs dark:bg-[#272a33] dark:text-[#60a5fa]"
                        : "text-[#52525b] hover:text-[#18181b] dark:text-[#a1a1aa] dark:hover:text-[#f4f4f5]"
                    }`}
                  >
                    {opt.shortLabel}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 5. Interface Language Switch */}
          <div className="pt-3 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#18181b] dark:text-[#f4f4f5]">
              {t("Language")}
            </span>
            <div className="inline-flex rounded-lg bg-[#f4f4f5] p-0.5 dark:bg-[#111317]">
              <button
                type="button"
                onClick={() => onChangeLang("en")}
                aria-pressed={lang === "en"}
                className={`h-7 rounded-md px-2.5 text-[11px] font-semibold transition-colors ${
                  lang === "en"
                    ? "bg-[#ffffff] text-[#2563eb] shadow-xs dark:bg-[#272a33] dark:text-[#60a5fa]"
                    : "text-[#52525b] hover:text-[#18181b] dark:text-[#a1a1aa]"
                }`}
              >
                EN
              </button>
              <button
                type="button"
                onClick={() => onChangeLang("vi")}
                aria-pressed={lang === "vi"}
                className={`h-7 rounded-md px-2.5 text-[11px] font-semibold transition-colors ${
                  lang === "vi"
                    ? "bg-[#ffffff] text-[#2563eb] shadow-xs dark:bg-[#272a33] dark:text-[#60a5fa]"
                    : "text-[#52525b] hover:text-[#18181b] dark:text-[#a1a1aa]"
                }`}
              >
                VI
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
