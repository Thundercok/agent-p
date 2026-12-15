/**
 * Small decisions of the page viewer and the Contents sidebar, kept apart so they can be tested.
 */

/**
 * The rotation to render a page at. pdf.js replaces (does not add to) the page's own /Rotate
 * when a rotation is passed, so the page's rotation must be included.
 */
export function effectiveRotation(pageRotate: number, userRotation: number): number {
  const r = (((pageRotate || 0) + (userRotation || 0)) % 360 + 360) % 360;
  return r;
}

/**
 * Scroll to the search match only once per jump: a page that re-renders later (scrolled back
 * into range, zoom, a new highlight elsewhere) must not pull the reader back to it.
 */
export function shouldScrollToMatch(lastScrolledSeq: number | null, seq: number, isActive: boolean, phrase: string): boolean {
  return isActive && phrase.trim().length > 0 && lastScrolledSeq !== seq;
}

/**
 * The Contents entry for the page being read: the one that starts last at or before it. Outlines
 * are not always sorted by page (an appendix listed before chapter 2), so look at every entry.
 * Among entries starting on the same page, the later one (a subsection) wins.
 */
export function activeOutlineIndex(outline: ReadonlyArray<{ page: number }>, currentPage: number): number {
  let best = -1;
  for (let i = 0; i < outline.length; i++) {
    const p = outline[i].page;
    if (p > currentPage) continue;
    if (best < 0 || p >= outline[best].page) best = i;
  }
  return best;
}

/**
 * Whether a reopened PDF should follow the window width. When the file records whether the
 * reader picked the zoom, that wins: a fitted zoom saved from a narrow window is not a choice.
 * Older files only have the zoom, where anything but the old default means a choice.
 */
export function initialAutoFit(meta: { zoom?: number; zoomChosen?: boolean }): boolean {
  if (meta.zoomChosen !== undefined) return !meta.zoomChosen;
  return !(meta.zoom && meta.zoom !== 1.1);
}
