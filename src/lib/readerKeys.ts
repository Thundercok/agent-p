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
