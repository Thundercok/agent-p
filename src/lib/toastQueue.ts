/** Small toast stack: a toast with Undo stays until its own timer ends, so a later "Copied" can't hide it. */
export interface QueuedToast {
  id: number;
  message: string;
  undoLabel?: string;
  onUndo?: () => void;
}

export const MAX_TOASTS = 3;

export function pushToast<T extends QueuedToast>(list: T[], next: T): T[] {
  // A plain toast replaces the earlier plain one; Undo toasts are kept.
  const kept = list.filter((t) => t.onUndo);
  const merged = [...kept, next];
  return merged.slice(Math.max(0, merged.length - MAX_TOASTS));
}

export function removeToast<T extends QueuedToast>(list: T[], id: number): T[] {
  return list.filter((t) => t.id !== id);
}
