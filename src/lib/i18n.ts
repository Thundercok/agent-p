/**
 * Interface language. English text is the key; Vietnamese comes from VI. A string with no
 * Vietnamese entry shows in English, and test/r6-i18n.test.ts fails for any such literal.
 */
import { useSyncExternalStore } from "react";

export type Lang = "en" | "vi";

export const LANG_KEY = "agentp-lang";

/** Dynamically loaded Vietnamese dictionary; null until Vietnamese is requested. */
let viDict: Record<string, string> | null = null;
let viLoadPromise: Promise<Record<string, string>> | null = null;

/** The reader's own pick wins; otherwise Vietnamese when the browser lists it first among en/vi. */
export function pickLang(stored: string | null | undefined, browserLangs: readonly string[] | undefined): Lang {
  if (stored === "vi" || stored === "en") return stored;
  for (const raw of browserLangs || []) {
    const l = raw.toLowerCase();
    if (l === "vi" || l.startsWith("vi-")) return "vi";
    if (l === "en" || l.startsWith("en-")) return "en";
  }
  return "en";
}

function detect(): Lang {
  let stored: string | null = null;
  try {
    stored = typeof localStorage !== "undefined" ? localStorage.getItem(LANG_KEY) : null;
  } catch {
    stored = null;
  }
  const nav = typeof navigator !== "undefined" ? navigator.languages || [navigator.language] : [];
  return pickLang(stored, nav);
}

let current: Lang = detect();
let snapshotVersion = 0;
const listeners = new Set<() => void>();

function emitChange(): void {
  snapshotVersion += 1;
  listeners.forEach((fn) => fn());
}

/** Registers a pre-loaded Vietnamese dictionary synchronously (used by tests or SSR). */
export function registerViDict(dict: Record<string, string>): void {
  viDict = dict;
  if (current === "vi") emitChange();
}

/** Whether the Vietnamese dictionary chunk is already loaded in memory. */
export function isViDictLoaded(): boolean {
  return viDict !== null;
}

if (typeof document !== "undefined") document.documentElement.lang = current;

/** Loads the Vietnamese dictionary chunk on demand and notifies subscribers once ready. */
export function ensureLangLoaded(lang: Lang = current): Promise<void> {
  if (lang !== "vi" || viDict) return Promise.resolve();
  if (!viLoadPromise) {
    viLoadPromise = import("./i18n.vi")
      .then((m) => {
        viDict = m.VI;
        emitChange();
        return m.VI;
      })
      .catch(() => {
        viLoadPromise = null;
        return {} as Record<string, string>;
      });
  }
  return viLoadPromise.then(() => undefined);
}

export function getLang(): Lang {
  return current;
}

export function setLang(next: Lang): void {
  if (next === current) {
    if (next === "vi" && !viDict) void ensureLangLoaded("vi");
    return;
  }
  current = next;
  try {
    localStorage.setItem(LANG_KEY, next);
  } catch {
    // The choice then lasts for this visit only.
  }
  if (typeof document !== "undefined") document.documentElement.lang = next;
  if (next === "vi" && !viDict) {
    void ensureLangLoaded("vi");
  }
  emitChange();
}

/** Another tab of this app changed the language: follow it without saving again. */
export function followOtherTab(key: string | null, value: string | null): void {
  if (key !== LANG_KEY || (value !== "vi" && value !== "en") || value === current) return;
  current = value;
  if (typeof document !== "undefined") document.documentElement.lang = value;
  if (value === "vi" && !viDict) {
    void ensureLangLoaded("vi");
  }
  emitChange();
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => followOtherTab(e.key, e.newValue));
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Re-renders the calling component when the language changes (or when vi dictionary finishes loading). */
export function useLang(): Lang {
  useSyncExternalStore(
    subscribe,
    () => snapshotVersion,
    () => 0
  );
  return current;
}

/** Fills {name} slots. */
export function fill(text: string, vars?: Record<string, string | number>): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole));
}

/** Translate English UI text into the current language. */
export function t(en: string, vars?: Record<string, string | number>, lang: Lang = current): string {
  const text = lang === "vi" ? (viDict?.[en] ?? en) : en;
  return fill(text, vars);
}

/** English needs a plural form; Vietnamese has none, so both keys map to one translation. */
export function tn(
  count: number,
  one: string,
  other: string,
  vars?: Record<string, string | number>,
  lang: Lang = current
): string {
  return t(count === 1 ? one : other, { n: count, ...vars }, lang);
}

/** Marks English text kept in a table (menus, shortcut lists) for translation where it is shown with t(). */
export function tk(en: string): string {
  return en;
}

/**
 * Text kept in state and shown later. `later(() => t(...))` is translated when shown, so switching
 * between English and Vietnamese also changes messages already on screen. (An object, not a bare
 * function, because React would call a function passed to a state setter.)
 */
export type UiText = string | { readonly render: () => string };

export function later(render: () => string): UiText {
  return { render };
}

export function uiText(value: UiText | null | undefined): string {
  if (value == null) return "";
  return typeof value === "string" ? value : value.render();
}
