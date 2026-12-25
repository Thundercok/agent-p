/** Pure helpers for the selection bar and touch gestures, kept free of the DOM so they can be tested. */

export const SELECTION_MIN_CHARS = 3;
export const SELECTION_MAX_CHARS = 750;

export type SelectionVerdict = "tooShort" | "ok" | "tooLong";

export function selectionVerdict(text: string): SelectionVerdict {
  if (text.length < SELECTION_MIN_CHARS) return "tooShort";
  if (text.length > SELECTION_MAX_CHARS) return "tooLong";
  return "ok";
}

/**
 * Centre x for a bar drawn with translateX(-50%), kept fully inside the viewport.
 * When the bar is wider than the viewport it is centred.
 */
export function clampBarX(centerX: number, barWidth: number, viewportWidth: number, margin = 8): number {
  const half = barWidth / 2;
  const min = margin + half;
  const max = viewportWidth - margin - half;
  if (min > max) return viewportWidth / 2;
  return Math.max(min, Math.min(max, centerX));
}

/**
 * Two-finger pinch: returns a zoom step (+0.1 / -0.1) once the finger distance has changed by
 * more than `threshold` relative to the distance at the last step, or 0 while it hasn't.
 */
export function pinchStep(baseDistance: number, currentDistance: number, threshold = 0.12): number {
  if (!(baseDistance > 0) || !(currentDistance > 0)) return 0;
  const ratio = currentDistance / baseDistance;
  if (ratio >= 1 + threshold) return 0.1;
  if (ratio <= 1 / (1 + threshold)) return -0.1;
  return 0;
}

/** True when an automatic fit should change the zoom: ignores sub-pixel noise. */
export function shouldApplyFit(current: number, fitted: number, epsilon = 0.02): boolean {
  return Number.isFinite(fitted) && fitted > 0 && Math.abs(current - fitted) > epsilon;
}

/** Middle press, or Alt + left press, drags the page around instead of selecting text. */
export function isPanPress(e: { button: number; altKey: boolean }): boolean {
  return e.button === 1 || (e.button === 0 && e.altKey);
}

/** Has the scroller left the position where a popover was opened? */
export function movedFrom(
  openedAt: { left: number; top: number },
  scroller: { scrollLeft: number; scrollTop: number }
): boolean {
  return scroller.scrollLeft !== openedAt.left || scroller.scrollTop !== openedAt.top;
}
