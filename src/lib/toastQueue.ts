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

type Timers = {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
  now: () => number;
};

/**
 * Each toast's countdown, paused while the pointer is over it or it has keyboard focus, so a reader
 * reaching for Undo (or reading a long message) doesn't watch it vanish.
 */
export class ToastTimers {
  private readonly entries = new Map<number, { remaining: number; startedAt: number; handle: unknown; done: () => void }>();
  private readonly timers: Timers;

  constructor(timers?: Partial<Timers>) {
    this.timers = {
      set: timers?.set ?? ((fn, ms) => setTimeout(fn, ms)),
      clear: timers?.clear ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>)),
      now: timers?.now ?? (() => Date.now()),
    };
  }

  start(id: number, ms: number, done: () => void): void {
    this.stop(id);
    const entry = { remaining: ms, startedAt: this.timers.now(), handle: null as unknown, done };
    entry.handle = this.timers.set(() => this.finish(id), ms);
    this.entries.set(id, entry);
  }

  pause(id: number): void {
    const e = this.entries.get(id);
    if (!e || e.handle === null) return;
    this.timers.clear(e.handle);
    e.handle = null;
    e.remaining = Math.max(0, e.remaining - (this.timers.now() - e.startedAt));
  }

  resume(id: number): void {
    const e = this.entries.get(id);
    if (!e || e.handle !== null) return;
    // Give at least a moment to read after the pointer leaves.
    const ms = Math.max(e.remaining, 1500);
    e.startedAt = this.timers.now();
    e.remaining = ms;
    e.handle = this.timers.set(() => this.finish(id), ms);
  }

  stop(id: number): void {
    const e = this.entries.get(id);
    if (!e) return;
    if (e.handle !== null) this.timers.clear(e.handle);
    this.entries.delete(id);
  }

  private finish(id: number): void {
    const e = this.entries.get(id);
    if (!e) return;
    this.entries.delete(id);
    e.done();
  }
}
