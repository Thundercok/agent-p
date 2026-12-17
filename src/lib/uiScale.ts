import { tk } from "./i18n";

export type UiFontScale = "sm" | "md" | "lg" | "xl";

export interface UiScaleOption {
  id: UiFontScale;
  shortLabel: string;
  labelKey: string;
  percentLabel: string;
  rootPx: number;
}

export const UI_SCALE_STORAGE_KEY = "pdf-reader-ui-scale";

export const UI_SCALE_OPTIONS: readonly UiScaleOption[] = [
  { id: "sm", shortLabel: "S", labelKey: tk("Small"), percentLabel: "87.5%", rootPx: 14 },
  { id: "md", shortLabel: "M", labelKey: tk("Default"), percentLabel: "100%", rootPx: 16 },
  { id: "lg", shortLabel: "L", labelKey: tk("Large"), percentLabel: "109%", rootPx: 17.5 },
  { id: "xl", shortLabel: "XL", labelKey: tk("Extra large"), percentLabel: "119%", rootPx: 19 },
] as const;

const VALID_SCALES = new Set<UiFontScale>(["sm", "md", "lg", "xl"]);

export function parseUiScale(raw: string | null | undefined): UiFontScale {
  if (raw && VALID_SCALES.has(raw as UiFontScale)) {
    return raw as UiFontScale;
  }
  return "md";
}

export function loadStoredUiScale(): UiFontScale {
  try {
    return parseUiScale(window.localStorage.getItem(UI_SCALE_STORAGE_KEY));
  } catch {
    return "md";
  }
}

export function saveUiScale(scale: UiFontScale): void {
  try {
    window.localStorage.setItem(UI_SCALE_STORAGE_KEY, scale);
  } catch {
    // ignore private-browsing quota errors
  }
}

export function applyUiScaleToDocument(scale: UiFontScale): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.uiScale = scale;
}

export function nextUiScale(current: UiFontScale): UiFontScale {
  const idx = UI_SCALE_OPTIONS.findIndex((o) => o.id === current);
  return UI_SCALE_OPTIONS[(idx + 1) % UI_SCALE_OPTIONS.length].id;
}

export function getUiScaleOption(scale: UiFontScale): UiScaleOption {
  return UI_SCALE_OPTIONS.find((o) => o.id === scale) ?? UI_SCALE_OPTIONS[1];
}
