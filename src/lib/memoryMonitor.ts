export type MemoryPressureLevel = "normal" | "elevated" | "critical";

export interface MemorySnapshot {
  /** Chromium `performance.memory.usedJSHeapSize`, if available. */
  usedHeapBytes: number | null;
  /** Chromium `performance.memory.jsHeapSizeLimit`, if available. */
  heapLimitBytes: number | null;
  /** `navigator.deviceMemory` in GiB (2, 4, 8...), if available. */
  deviceMemoryGb: number | null;
  /** Estimated RAM bytes currently held by in-memory PDF page vectors & flat index. */
  vectorCacheBytes: number;
  /** Whether the browser tab is currently hidden / backgrounded. */
  hidden: boolean;
}

export interface MemoryPressureEvent {
  level: MemoryPressureLevel;
  reason: "heap_ratio" | "vector_budget" | "background_budget" | "normal";
  heapRatio: number | null;
  snapshot: MemorySnapshot;
}

export interface MemoryMonitorThresholds {
  elevatedHeapRatio: number;
  criticalHeapRatio: number;
  lowRamElevatedHeapRatio: number;
  lowRamCriticalHeapRatio: number;
  /** Max retained in-memory vector cache bytes before critical eviction on standard devices. */
  maxVectorBytes: number;
  /** Max retained in-memory vector cache bytes on <=4 GB devices. */
  lowRamMaxVectorBytes: number;
  /** Max retained in-memory vector cache bytes while tab is hidden. */
  hiddenMaxVectorBytes: number;
}

export const DEFAULT_MEMORY_THRESHOLDS: MemoryMonitorThresholds = {
  elevatedHeapRatio: 0.72,
  criticalHeapRatio: 0.85,
  lowRamElevatedHeapRatio: 0.62,
  lowRamCriticalHeapRatio: 0.76,
  maxVectorBytes: 48 * 1024 * 1024, // 48 MB
  lowRamMaxVectorBytes: 20 * 1024 * 1024, // 20 MB on <= 4 GB RAM devices
  hiddenMaxVectorBytes: 12 * 1024 * 1024, // 12 MB while backgrounded
};

interface PerformanceWithMemory extends Performance {
  memory?: {
    usedJSHeapSize?: number;
    jsHeapSizeLimit?: number;
  };
}

export function readBrowserMemorySnapshot(vectorCacheBytes: number): MemorySnapshot {
  const perf = globalThis.performance as PerformanceWithMemory | undefined;
  const mem = perf?.memory;
  const usedHeapBytes =
    typeof mem?.usedJSHeapSize === "number" && Number.isFinite(mem.usedJSHeapSize)
      ? mem.usedJSHeapSize
      : null;
  const heapLimitBytes =
    typeof mem?.jsHeapSizeLimit === "number" && mem.jsHeapSizeLimit > 0
      ? mem.jsHeapSizeLimit
      : null;

  const nav = globalThis.navigator as { deviceMemory?: number } | undefined;
  const deviceMemoryGb =
    typeof nav?.deviceMemory === "number" && nav.deviceMemory > 0 ? nav.deviceMemory : null;

  const hidden =
    typeof globalThis.document !== "undefined"
      ? globalThis.document.visibilityState === "hidden"
      : false;

  return {
    usedHeapBytes,
    heapLimitBytes,
    deviceMemoryGb,
    vectorCacheBytes: Math.max(0, vectorCacheBytes),
    hidden,
  };
}

/**
 * Pure classifier that turns a memory snapshot into a deterministic pressure level.
 */
export function evaluateMemoryPressure(
  snapshot: MemorySnapshot,
  thresholds: MemoryMonitorThresholds = DEFAULT_MEMORY_THRESHOLDS
): MemoryPressureEvent {
  const isLowRam = snapshot.deviceMemoryGb !== null && snapshot.deviceMemoryGb <= 4;
  const heapRatio =
    snapshot.usedHeapBytes !== null &&
    snapshot.heapLimitBytes !== null &&
    snapshot.heapLimitBytes > 0
      ? snapshot.usedHeapBytes / snapshot.heapLimitBytes
      : null;

  const critRatio = isLowRam
    ? thresholds.lowRamCriticalHeapRatio
    : thresholds.criticalHeapRatio;
  const elevRatio = isLowRam
    ? thresholds.lowRamElevatedHeapRatio
    : thresholds.elevatedHeapRatio;
  const maxVecBytes = isLowRam ? thresholds.lowRamMaxVectorBytes : thresholds.maxVectorBytes;

  if (heapRatio !== null && heapRatio >= critRatio) {
    return { level: "critical", reason: "heap_ratio", heapRatio, snapshot };
  }

  if (snapshot.vectorCacheBytes >= maxVecBytes) {
    return { level: "critical", reason: "vector_budget", heapRatio, snapshot };
  }

  if (snapshot.hidden && snapshot.vectorCacheBytes >= thresholds.hiddenMaxVectorBytes) {
    return { level: "critical", reason: "background_budget", heapRatio, snapshot };
  }

  if (heapRatio !== null && heapRatio >= elevRatio) {
    return { level: "elevated", reason: "heap_ratio", heapRatio, snapshot };
  }

  if (snapshot.vectorCacheBytes >= Math.floor(maxVecBytes * 0.72)) {
    return { level: "elevated", reason: "vector_budget", heapRatio, snapshot };
  }

  return { level: "normal", reason: "normal", heapRatio, snapshot };
}

export interface MemoryPressureMonitorOptions {
  /** Returns estimated RAM bytes currently held by in-memory page vectors + caches. */
  getVectorCacheBytes: () => number;
  /** Called whenever memory pressure reaches "elevated" or "critical". */
  onPressure: (event: MemoryPressureEvent) => void;
  /** Polling interval in ms while tab is active (default 15_000). */
  intervalMs?: number;
  /** Minimum ms between consecutive identical pressure notifications (default 10_000). */
  cooldownMs?: number;
  /** Custom snapshot provider (used in unit tests). */
  readSnapshot?: () => MemorySnapshot;
  /** Custom thresholds override. */
  thresholds?: Partial<MemoryMonitorThresholds>;
  /** Custom clock override (used in unit tests). */
  now?: () => number;
}

/**
 * Monitors browser JS heap usage, device memory class, tab visibility, and in-memory vector
 * cache footprint so Agent-P can automatically garbage-collect idle workers and unload
 * in-memory page vectors (which remain safely persisted in IndexedDB).
 */
export class MemoryPressureMonitor {
  private readonly getVectorCacheBytes: () => number;
  private readonly onPressure: (event: MemoryPressureEvent) => void;
  private readonly intervalMs: number;
  private readonly cooldownMs: number;
  private readonly readSnapshot: () => MemorySnapshot;
  private readonly thresholds: MemoryMonitorThresholds;
  private readonly now: () => number;

  private timer: ReturnType<typeof setInterval> | null = null;
  private lastLevel: MemoryPressureLevel = "normal";
  private lastNotifiedAt = -Infinity;
  private disposed = false;

  constructor(options: MemoryPressureMonitorOptions) {
    this.getVectorCacheBytes = options.getVectorCacheBytes;
    this.onPressure = options.onPressure;
    this.intervalMs = options.intervalMs ?? 15_000;
    this.cooldownMs = options.cooldownMs ?? 10_000;
    this.thresholds = { ...DEFAULT_MEMORY_THRESHOLDS, ...options.thresholds };
    this.now = options.now ?? (() => Date.now());
    this.readSnapshot =
      options.readSnapshot ?? (() => readBrowserMemorySnapshot(this.getVectorCacheBytes()));
  }

  start(): void {
    if (this.disposed || this.timer !== null || this.intervalMs <= 0) return;
    this.timer = setInterval(() => {
      this.checkNow();
    }, this.intervalMs);
    (this.timer as { unref?: () => void }).unref?.();
  }

  /** Evaluates current memory pressure immediately and fires `onPressure` when elevated/critical. */
  checkNow(force = false): MemoryPressureEvent {
    const snapshot = this.readSnapshot();
    const event = evaluateMemoryPressure(snapshot, this.thresholds);
    const ts = this.now();

    if (event.level === "normal") {
      this.lastLevel = "normal";
      return event;
    }

    const escalated =
      (event.level === "critical" && this.lastLevel !== "critical") ||
      (event.level === "elevated" && this.lastLevel === "normal");
    const cooledDown = ts - this.lastNotifiedAt >= this.cooldownMs;

    if (force || escalated || cooledDown) {
      this.lastLevel = event.level;
      this.lastNotifiedAt = ts;
      this.onPressure(event);
    }

    return event;
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
