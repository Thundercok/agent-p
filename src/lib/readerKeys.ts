/** Keyboard rules for the reader, kept free of React so they can be tested. */

export interface KeyTarget {
  tagName?: string;
  isContentEditable?: boolean;
}

/** Keys typed here belong to the control (text fields, dropdowns, editable text). */
export function isTypingTarget(target: KeyTarget | null | undefined): boolean {
  if (!target) return false;
  const tag = (target.tagName || "").toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable === true;
}

/** Elements Space (and Enter) press: the key belongs to them, not to page scrolling. */
export function keyActivatesControl(
  target: (KeyTarget & { getAttribute?: (name: string) => string | null; type?: string }) | null | undefined
): boolean {
  if (!target) return false;
  const tag = (target.tagName || "").toUpperCase();
  if (tag === "BUTTON" || tag === "SUMMARY" || tag === "A") return true;
  const role = target.getAttribute?.("role") ?? "";
  return /^(button|menuitem|menuitemcheckbox|menuitemradio|checkbox|radio|switch|tab|option|link)$/.test(role);
}

/** A dialog or menu that owns the keyboard is on screen (they all carry one of these roles). */
export const OVERLAY_SELECTOR = '[role="dialog"], [role="alertdialog"], [role="menu"]';

export function overlayOpen(doc: { querySelector(sel: string): unknown } | null | undefined): boolean {
  return Boolean(doc?.querySelector(OVERLAY_SELECTOR));
}

/**
 * Single-key reader shortcuts (arrows, S, B, N, 0, 2…) act on the page behind any dialog,
 * so they are off while a dialog is open or a form control has focus.
 */
export function shouldHandleReaderShortcut(
  target: KeyTarget | null | undefined,
  state: { dialogOpen?: boolean; alreadyHandled?: boolean }
): boolean {
  return !state.dialogOpen && !state.alreadyHandled && !isTypingTarget(target);
}

/**
 * Page the reading-progress bar moves to for a key press, or null when the key does not move it.
 * Arrows step one page, Page Up/Down a tenth of the book, Home/End to either end.
 */
export function scrubberKeyTarget(key: string, currentPage: number, totalPages: number): number | null {
  const bigStep = Math.max(1, Math.round(totalPages * 0.1));
  let next: number;
  switch (key) {
    case "ArrowRight":
    case "ArrowUp":
      next = currentPage + 1;
      break;
    case "ArrowLeft":
    case "ArrowDown":
      next = currentPage - 1;
      break;
    case "PageDown":
      next = currentPage + bigStep;
      break;
    case "PageUp":
      next = currentPage - bigStep;
      break;
    case "Home":
      next = 1;
      break;
    case "End":
      next = totalPages;
      break;
    default:
      return null;
  }
  next = Math.max(1, Math.min(totalPages, next));
  return next === currentPage ? null : next;
}

/** True on macOS and iOS, where shortcuts use ⌘ instead of Ctrl. */
export function isApplePlatform(
  nav: { platform?: string; userAgent?: string; userAgentData?: { platform?: string } } | undefined
): boolean {
  if (!nav) return false;
  const p = nav.userAgentData?.platform || nav.platform || nav.userAgent || "";
  return /mac|iphone|ipad|ipod/i.test(p);
}

/** Writes a shortcut such as "Mod+K" the way this platform's keyboard says it. */
export function shortcutLabel(keys: string, apple: boolean): string {
  return keys.replace(/Mod\+/g, apple ? "⌘" : "Ctrl+");
}

/**
 * Where Tab should land inside a dialog so focus never leaves it: from the last control forward
 * goes to the first, and from the first backward goes to the last. Null means let Tab move.
 */
export function focusTrapTarget(count: number, currentIndex: number, shiftKey: boolean): number | null {
  if (count === 0) return null;
  if (currentIndex < 0) return shiftKey ? count - 1 : 0;
  if (!shiftKey && currentIndex === count - 1) return 0;
  if (shiftKey && currentIndex === 0) return count - 1;
  return null;
}
