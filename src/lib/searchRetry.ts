import type { TinyLmState } from "../types";

export type PendingSearchReason = "indexing" | "model";

export interface PendingSearchState {
  reason: PendingSearchReason;
  indexDone: boolean;
  lmPhase: TinyLmState["phase"];
}

/**
 * A search that found nothing is retried once what it waited for is there:
 * the full page index, or (when it waited for the model) a finished model load.
 */
export function shouldRetryPendingSearch({ reason, indexDone, lmPhase }: PendingSearchState): boolean {
  if (!indexDone) return false;
  if (reason === "indexing") return true;
  return lmPhase === "ready" || lmPhase === "error";
}
