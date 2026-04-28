import type { TinyLmState } from "../types";

/**
 * Model status when another PDF is opened: the loaded models stay loaded (download progress and
 * reranker), but the previous document's embedding progress, "ready" state and error are cleared.
 */
export function lmStateForNewDocument(prev: TinyLmState): TinyLmState {
  return {
    phase: "idle",
    downloadPct: prev.downloadPct,
    embeddedPages: 0,
    totalPages: 0,
    rerankerReady: prev.rerankerReady,
  };
}
