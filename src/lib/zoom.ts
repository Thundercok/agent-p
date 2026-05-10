/** One zoom range for the buttons, Ctrl + wheel, the keyboard and fit-to-width. */
export const ZOOM_MIN = 0.55;
export const ZOOM_MAX = 2.4;

export function clampZoom(z: number): number {
  return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, +z.toFixed(2)));
}

/** Next zoom after a step; zooming out never makes the page bigger and zooming in never smaller. */
export function stepZoom(current: number, delta: number): number {
  const next = clampZoom(current + delta);
  return delta < 0 ? Math.min(current, next) : Math.max(current, next);
}
