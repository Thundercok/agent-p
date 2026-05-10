/**
 * True when a drag carries files. Dragging selected text or a link across the reader must not show
 * the "drop a PDF" overlay; browsers list "Files" among the drag types only for file drags.
 */
export function isFileDrag(types: ArrayLike<string> | null | undefined): boolean {
  return Array.from(types || []).includes("Files");
}
