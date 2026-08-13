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

/**
 * Single-key reader shortcuts (arrows, S, B, N, 0, 2…) act on the page behind any dialog,
 * so they are off while a dialog is open or a form control has focus.
 */
export function shouldHandleReaderShortcut(
  target: KeyTarget | null | undefined,
  state: { dialogOpen: boolean }
): boolean {
  return !state.dialogOpen && !isTypingTarget(target);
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
