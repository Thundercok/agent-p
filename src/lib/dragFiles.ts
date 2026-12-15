/**
 * True when a drag carries files. Dragging selected text or a link across the reader must not show
 * the "drop a PDF" overlay; browsers list "Files" among the drag types only for file drags.
 */
export function isFileDrag(types: ArrayLike<string> | null | undefined): boolean {
  return Array.from(types || []).includes("Files");
}

/**
 * True when a dragleave means the drag really left the drop area. Moving between children fires
 * dragleave too, with the new element as relatedTarget; leaving the window gives none. Checking only
 * `target === currentTarget` missed a drag that left the window from over a child, which left the
 * "drop a PDF" overlay stuck on screen.
 */
export function leftDropArea(
  area: { contains(node: unknown): boolean },
  relatedTarget: unknown
): boolean {
  if (!relatedTarget) return true;
  return !area.contains(relatedTarget);
}
