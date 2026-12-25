export type FormulaProgress =
  | { phase: "download"; pct: number }
  | { phase: "load" }
  | { phase: "read"; text: string };

export interface FormulaRequest {
  id: number;
  dataUrl: string;
}

export type FormulaReply = { id: number } & (FormulaProgress | { done: true; text: string } | { error: string });

/** Free the model's memory after this long without a new snip. */
const IDLE_MS = 120_000;

interface Job {
  id: number;
  resolve: (latex: string | null) => void;
  reject: (err: Error) => void;
  onProgress?: (p: FormulaProgress) => void;
}

/** Reads one formula image at a time in a worker that starts on first use. */
export class FormulaReader {
  private worker: Worker | null = null;
  private job: Job | null = null;
  private nextId = 1;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private createWorker: () => Worker;
  private idleMs: number;

  constructor(options: { createWorker?: () => Worker; idleMs?: number } = {}) {
    this.createWorker =
      options.createWorker ??
      (() => new Worker(new URL("../workers/formulaWorker.ts", import.meta.url), { type: "module" }));
    this.idleMs = options.idleMs ?? IDLE_MS;
  }

  /** Resolves with the LaTeX, or null when cancelled. Starting a new read cancels the one in progress. */
  read(dataUrl: string, onProgress?: (p: FormulaProgress) => void): Promise<string | null> {
    if (this.job) this.cancel();
    this.clearIdleTimer();
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.job = { id, resolve, reject, onProgress };
      const request: FormulaRequest = { id, dataUrl };
      this.ensureWorker().postMessage(request);
    });
  }

  /** Ends the worker, so the GPU or CPU is free at once. Finished downloads stay in the browser's cache. */
  cancel(): void {
    const job = this.job;
    this.dropWorker();
    job?.resolve(null);
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = this.createWorker();
    this.worker = worker;
    worker.addEventListener("message", (event: MessageEvent<FormulaReply>) => {
      const job = this.job;
      const msg = event.data;
      if (this.worker !== worker || !job || msg.id !== job.id) return;
      if ("phase" in msg) {
        const { id: _id, ...progress } = msg;
        job.onProgress?.(progress);
      } else if ("error" in msg) {
        this.fail(new Error(msg.error));
      } else {
        this.job = null;
        this.scheduleUnload();
        job.resolve(msg.text);
      }
    });
    worker.addEventListener("error", (event) => {
      if (this.worker === worker) this.fail(new Error(event.message || "The formula model stopped."));
    });
    return worker;
  }

  private fail(err: Error): void {
    const job = this.job;
    this.dropWorker();
    job?.reject(err);
  }

  private dropWorker(): void {
    this.clearIdleTimer();
    this.worker?.terminate();
    this.worker = null;
    this.job = null;
  }

  private scheduleUnload(): void {
    this.clearIdleTimer();
    if (this.idleMs <= 0) return;
    this.idleTimer = setTimeout(() => this.dropWorker(), this.idleMs);
    // In Node (tests) a pending timer would keep the process alive; browsers ignore this.
    (this.idleTimer as { unref?: () => void }).unref?.();
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== null) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }
}
