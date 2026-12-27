/** Gives back canvas memory: the scratch buffer always, the page canvas once it is out of the DOM. */
export function releasePageBitmaps(
  pageCanvas: { width: number; height: number; isConnected: boolean } | null,
  scratch: { width: number; height: number } | null
): void {
  if (scratch) {
    scratch.width = 0;
    scratch.height = 0;
  }
  if (pageCanvas && !pageCanvas.isConnected) {
    pageCanvas.width = 0;
    pageCanvas.height = 0;
  }
}
