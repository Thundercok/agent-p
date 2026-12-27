/**
 * Highlights, notes and pinned pages live only in this browser. These helpers write them to a
 * small JSON file (no PDF bytes) and merge such a file back in, on this device or another one.
 */
import type { PageNote, SavedHighlight, SavedSnip, StoredPdfMeta } from "../types";
import { t } from "./i18n";

export const BACKUP_APP = "agent-p";
export const BACKUP_VERSION = 1;

export interface BackupDocument {
  id: string;
  fileName: string;
  fileSize: number;
  pageCount: number;
  lastPage: number;
  pinnedPages: number[];
  highlights: SavedHighlight[];
  notes: PageNote[];
  snips?: SavedSnip[];
}

export interface BackupFile {
  app: typeof BACKUP_APP;
  version: number;
  exportedAt: string;
  documents: BackupDocument[];
}

export function buildBackup(metas: StoredPdfMeta[], now = new Date()): BackupFile {
  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    documents: metas.map((m) => ({
      id: m.id,
      fileName: m.fileName,
      fileSize: m.fileSize,
      pageCount: m.pageCount,
      lastPage: m.lastPage,
      pinnedPages: [...(m.pinnedPages || [])],
      highlights: [...(m.highlights || [])],
      notes: [...(m.notes || [])],
      ...(m.snips && m.snips.length > 0 ? { snips: [...m.snips] } : {}),
    })),
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

function cleanHighlight(v: unknown, pageCount: number): SavedHighlight | null {
  if (!isObj(v)) return null;
  const { id, page, endPage, text, color, note, createdAt } = v;
  if (typeof id !== "string" || typeof text !== "string" || !Number.isInteger(page)) return null;
  if ((page as number) < 1 || (page as number) > pageCount) return null;
  if (color !== "yellow" && color !== "green" && color !== "blue" && color !== "rose") return null;
  return {
    id,
    page: page as number,
    ...(Number.isInteger(endPage) && (endPage as number) > (page as number) && (endPage as number) <= pageCount
      ? { endPage: endPage as number }
      : {}),
    text: text.slice(0, 5000),
    color,
    ...(typeof note === "string" ? { note: note.slice(0, 20000) } : {}),
    createdAt: typeof createdAt === "number" && Number.isFinite(createdAt) ? createdAt : 0,
  };
}

function cleanNote(v: unknown, pageCount: number): PageNote | null {
  if (!isObj(v)) return null;
  const { id, page, content, source, createdAt, updatedAt } = v;
  if (typeof id !== "string" || typeof content !== "string" || !Number.isInteger(page)) return null;
  if ((page as number) < 1 || (page as number) > pageCount) return null;
  const created = typeof createdAt === "number" && Number.isFinite(createdAt) ? createdAt : 0;
  return {
    id,
    page: page as number,
    content: content.slice(0, 20000),
    ...(source === "user" || source === "lm" ? { source } : {}),
    createdAt: created,
    updatedAt: typeof updatedAt === "number" && Number.isFinite(updatedAt) ? updatedAt : created,
  };
}

function cleanSnip(v: unknown, pageCount: number): SavedSnip | null {
  if (!isObj(v)) return null;
  const { id, page, label, dataUrl, width, height, pinned, latex, createdAt } = v;
  if (
    typeof id !== "string" ||
    typeof label !== "string" ||
    typeof dataUrl !== "string" ||
    !Number.isInteger(page)
  ) {
    return null;
  }
  if ((page as number) < 1 || (page as number) > pageCount) return null;
  if (!/^data:image\/(?:webp|png|jpeg);base64,/i.test(dataUrl) || dataUrl.length > 260_000) {
    return null;
  }
  return {
    id,
    page: page as number,
    label: label.slice(0, 140),
    dataUrl,
    width: typeof width === "number" && width > 0 ? Math.round(width) : 320,
    height: typeof height === "number" && height > 0 ? Math.round(height) : 180,
    ...(pinned === true ? { pinned: true } : {}),
    ...(typeof latex === "string" && latex && latex.length <= 20_000 ? { latex } : {}),
    createdAt: typeof createdAt === "number" && Number.isFinite(createdAt) ? createdAt : 0,
  };
}

/** Reads a backup file's text; throws a plain-language error for anything else. */
export function parseBackup(text: string): BackupFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error(t("This file isn't an agent-p backup (it isn't valid JSON)."));
  }
  if (!isObj(raw) || raw.app !== BACKUP_APP || !Array.isArray(raw.documents)) {
    throw new Error(t("This file isn't an agent-p backup."));
  }
  if (typeof raw.version !== "number" || raw.version > BACKUP_VERSION) {
    throw new Error(t("This backup was made by a newer version of agent-p."));
  }
  const documents: BackupDocument[] = [];
  for (const d of raw.documents.slice(0, 5000)) {
    if (!isObj(d) || typeof d.id !== "string" || typeof d.fileName !== "string") continue;
    const pageCount = Number.isInteger(d.pageCount) && (d.pageCount as number) > 0 ? (d.pageCount as number) : 0;
    if (!pageCount) continue;
    const list = (v: unknown) => (Array.isArray(v) ? v.slice(0, 100_000) : []);
    const snips = list(d.snips)
      .slice(0, 40)
      .map((s) => cleanSnip(s, pageCount))
      .filter((s): s is SavedSnip => !!s);
    documents.push({
      id: d.id,
      fileName: d.fileName,
      fileSize: typeof d.fileSize === "number" ? d.fileSize : 0,
      pageCount,
      lastPage: Number.isInteger(d.lastPage) ? Math.min(pageCount, Math.max(1, d.lastPage as number)) : 1,
      pinnedPages: list(d.pinnedPages).filter(
        (p): p is number => Number.isInteger(p) && (p as number) >= 1 && (p as number) <= pageCount
      ),
      highlights: list(d.highlights).map((h) => cleanHighlight(h, pageCount)).filter((h): h is SavedHighlight => !!h),
      notes: list(d.notes).map((n) => cleanNote(n, pageCount)).filter((n): n is PageNote => !!n),
      ...(snips.length > 0 ? { snips } : {}),
    });
  }
  return { app: BACKUP_APP, version: raw.version as number, exportedAt: String(raw.exportedAt ?? ""), documents };
}

export interface MergeResult {
  /** Documents that changed, ready to save. */
  updated: StoredPdfMeta[];
  added: { highlights: number; notes: number; pins: number };
  /** Backed-up documents with no matching PDF on this device. */
  missing: string[];
}

/**
 * Adds what the backup has and this device lacks. Nothing here is deleted or overwritten:
 * an item with the same id keeps the newer copy (notes) or the local copy (highlights).
 */
export function mergeBackup(local: StoredPdfMeta[], backup: BackupFile): MergeResult {
  const updated: StoredPdfMeta[] = [];
  const added = { highlights: 0, notes: 0, pins: 0 };
  const missing: string[] = [];
  // Several backup entries can match one local PDF (the same file opened from disk and from a
  // link), so each merges into what the earlier ones already produced.
  const working = new Map<string, StoredPdfMeta>();
  for (const doc of backup.documents) {
    const found =
      local.find((m) => m.id === doc.id) ??
      local.find((m) => m.fileName === doc.fileName && m.fileSize === doc.fileSize && m.pageCount === doc.pageCount);
    const target = found ? working.get(found.id) ?? found : undefined;
    if (!target) {
      missing.push(doc.fileName);
      continue;
    }
    const inRange = (p: number) => p >= 1 && p <= target.pageCount;
    const highlights = [...(target.highlights || [])];
    const hIds = new Set(highlights.map((h) => h.id));
    for (const h of doc.highlights) {
      if (!hIds.has(h.id) && inRange(h.page)) {
        highlights.push(h);
        hIds.add(h.id);
        added.highlights++;
      }
    }
    const notes = [...(target.notes || [])];
    let notesChanged = false;
    for (const n of doc.notes) {
      if (!inRange(n.page)) continue;
      const i = notes.findIndex((x) => x.id === n.id);
      if (i < 0) {
        notes.push(n);
        added.notes++;
        notesChanged = true;
      } else if (n.updatedAt > notes[i].updatedAt) {
        notes[i] = n;
        added.notes++;
        notesChanged = true;
      }
    }
    const pins = new Set(target.pinnedPages || []);
    const before = pins.size;
    doc.pinnedPages.filter(inRange).forEach((p) => pins.add(p));
    added.pins += pins.size - before;
    const snips = [...(target.snips || [])];
    const sIds = new Set(snips.map((s) => s.id));
    let snipsChanged = false;
    for (const s of doc.snips || []) {
      if (!sIds.has(s.id) && inRange(s.page) && snips.length < 40) {
        snips.push(s);
        sIds.add(s.id);
        snipsChanged = true;
      }
    }
    const changed =
      highlights.length !== (target.highlights || []).length ||
      notesChanged ||
      pins.size !== before ||
      snipsChanged;
    if (changed) {
      working.set(target.id, {
        ...target,
        highlights,
        notes,
        pinnedPages: [...pins].sort((a, b) => a - b),
        ...(snips.length > 0 ? { snips } : {}),
      });
    }
  }
  updated.push(...working.values());
  return { updated, added, missing };
}

/**
 * Another tab saved this document: take its highlights, notes, snips and pins (the latest saved state)
 * and keep this tab's own view (page, zoom, rotation), so neither tab overwrites the other.
 */
export function adoptRemoteMeta(local: StoredPdfMeta, remote: StoredPdfMeta): StoredPdfMeta {
  if (local.id !== remote.id) return local;
  return {
    ...local,
    highlights: remote.highlights,
    notes: remote.notes,
    pinnedPages: remote.pinnedPages,
    // A message without snips means they did not change (they are only sent when they do).
    snips: "snips" in remote ? remote.snips : local.snips,
  };
}

/** Recent searches are kept per document and survive closing the tab. */
export function recentQueriesKey(docId: string): string {
  return `agentp.recentQueries.${docId}`;
}

export function readRecentQueries(raw: string | null): string[] {
  try {
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === "string").slice(0, 6) : [];
  } catch {
    return [];
  }
}

/** Asks the browser not to clear this site's storage under pressure. Returns the outcome. */
export async function requestPersistentStorage(
  storage: { persisted?: () => Promise<boolean>; persist?: () => Promise<boolean> } | undefined
): Promise<"granted" | "denied" | "unsupported"> {
  if (!storage?.persist) return "unsupported";
  try {
    if (storage.persisted && (await storage.persisted())) return "granted";
    return (await storage.persist()) ? "granted" : "denied";
  } catch {
    return "denied";
  }
}
