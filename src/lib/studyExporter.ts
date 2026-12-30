import type { jsPDF as JsPdfDoc } from "jspdf";
import { EXPORT_FONT_RANGES } from "./exportFontCoverage";
import { t, tk, tn } from "./i18n";
import type {
  HighlightColor,
  IndexedPage,
  OutlineItem,
  PageNote,
  SavedHighlight,
  SavedSnip,
  StoredPdfMeta,
} from "../types";

export interface ExportOptions {
  includePinned: boolean;
  includeHighlights: boolean;
  includeNotes: boolean;
  includePageExcerpts: boolean;
  includeSnips?: boolean;
  pageFrom?: number;
  pageTo?: number;
  colorFilter?: HighlightColor | "all";
}

interface PageStudyBundle {
  page: number;
  printedLabel: string;
  sectionTitle: string;
  pinned: boolean;
  excerpt: string;
  highlights: SavedHighlight[];
  notes: PageNote[];
  snips: SavedSnip[];
}

const COLOR_LABELS: Record<HighlightColor, string> = {
  yellow: tk("Yellow highlight"),
  green: tk("Green highlight"),
  blue: tk("Blue highlight"),
  rose: tk("Rose highlight"),
};

const COLOR_RGB: Record<HighlightColor, [number, number, number]> = {
  yellow: [217, 158, 12],
  green: [22, 163, 74],
  blue: [37, 99, 235],
  rose: [225, 29, 72],
};

function resolveSectionTitle(
  page: number,
  sortedOutline: OutlineItem[],
  indexedPages: IndexedPage[]
): string {
  let section = "";
  for (let i = 0; i < sortedOutline.length; i++) {
    if (sortedOutline[i].page <= page) section = sortedOutline[i].title;
    else break;
  }
  if (section) return section;
  return indexedPages[page - 1]?.headings[0] || "";
}

function getPageExcerpt(pageObj: IndexedPage | undefined): string {
  if (!pageObj?.text) return "";
  const clean = pageObj.text.replace(/\s+/g, " ").trim();
  if (!clean) return "";
  return clean.length > 260 ? clean.slice(0, 257).trimEnd() + "..." : clean;
}

/** True when any page of the highlight (it may run onto later pages) lies in [minP, maxP]. */
export function highlightInPageRange(h: Pick<SavedHighlight, "page" | "endPage">, minP: number, maxP: number): boolean {
  return h.page <= maxP && (h.endPage ?? h.page) >= minP;
}

function buildBundles(
  meta: StoredPdfMeta,
  outline: OutlineItem[],
  indexedPages: IndexedPage[],
  pageLabels: string[],
  options: ExportOptions
): {
  bundles: PageStudyBundle[];
  pinCount: number;
  hlCount: number;
  noteCount: number;
  snipCount: number;
} {
  const minP = Math.max(1, options.pageFrom ?? 1);
  const maxP = Math.min(meta.pageCount, options.pageTo ?? meta.pageCount);
  const inRange = (p: number) => p >= minP && p <= maxP;
  // A highlight that runs across pages belongs to the range if any of its pages is in it,
  // and is listed under its first page inside the range.
  const highlightInRange = (h: SavedHighlight) => highlightInPageRange(h, minP, maxP);
  const highlightPage = (h: SavedHighlight) => Math.max(h.page, minP);

  const sortedOutline = [...outline].sort((a, b) => a.page - b.page);
  const filteredPins = options.includePinned ? meta.pinnedPages.filter(inRange) : [];
  const pinnedSet = new Set(filteredPins);
  const allHighlights = options.includeHighlights
    ? (meta.highlights || []).filter(
        (h) =>
          highlightInRange(h) &&
          (!options.colorFilter || options.colorFilter === "all" || h.color === options.colorFilter)
      )
    : [];
  const allNotes = options.includeNotes ? (meta.notes || []).filter((n) => inRange(n.page)) : [];
  const allSnips =
    options.includeSnips !== false
      ? (meta.snips || []).filter((s) => inRange(s.page) && Boolean(s.latex?.trim()))
      : [];

  const pageNumbers = new Set<number>();
  pinnedSet.forEach((p) => pageNumbers.add(p));
  allHighlights.forEach((h) => pageNumbers.add(highlightPage(h)));
  allNotes.forEach((n) => pageNumbers.add(n.page));
  allSnips.forEach((s) => pageNumbers.add(s.page));

  const sortedPages = Array.from(pageNumbers).sort((a, b) => a - b);

  const bundles = sortedPages.map((page) => {
    const printed = pageLabels[page - 1] || "";
    const printedLabel = printed && printed !== String(page) ? printed : "";
    const pageObj = indexedPages[page - 1];
    return {
      page,
      printedLabel,
      sectionTitle: resolveSectionTitle(page, sortedOutline, indexedPages),
      pinned: pinnedSet.has(page),
      excerpt: options.includePageExcerpts ? getPageExcerpt(pageObj) : "",
      highlights: allHighlights
        .filter((h) => highlightPage(h) === page)
        .sort((a, b) => a.createdAt - b.createdAt),
      notes: allNotes
        .filter((n) => n.page === page)
        .sort((a, b) => a.createdAt - b.createdAt),
      snips: allSnips
        .filter((s) => s.page === page)
        .sort((a, b) => a.createdAt - b.createdAt),
    };
  });

  return {
    bundles,
    pinCount: filteredPins.length,
    hlCount: allHighlights.length,
    noteCount: allNotes.length,
    snipCount: allSnips.length,
  };
}

/** YYYY-MM-DD in the reader's own time zone (toISOString would give the UTC date). */
function localDateStamp(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** File name for the download: keeps letters of any language, drops characters unsafe in names. */
function cleanFileSlug(fileName: string): string {
  return (
    fileName
      .normalize("NFC")
      .replace(/\.pdf$/i, "")
      .replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "_")
      .replace(/^_+|_+$/g, "")
      .replace(/^(.{0,64}).*$/su, "$1") || "study_summary"
  );
}

/** True when the bundled export fonts (public/fonts, read from their cmap) can draw this character. */
export function exportFontCanDraw(ch: string): boolean {
  const cp = ch.codePointAt(0) ?? 0;
  if (cp === 0x09 || cp === 0x0a || cp === 0x0d) return true;
  let lo = 0;
  let hi = EXPORT_FONT_RANGES.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [a, b] = EXPORT_FONT_RANGES[mid];
    if (cp < a) hi = mid - 1;
    else if (cp > b) lo = mid + 1;
    else return true;
  }
  return false;
}

/**
 * True when the text has letters that built-in Helvetica can't draw without changing them
 * (Vietnamese, Greek, math), so a PDF made without the Unicode font would lose them.
 */
export function needsUnicodeFont(text: string): boolean {
  return pdfSafeText(text, false) !== helveticaTypography(text);
}

/** Smart typography Helvetica lacks, written the plain way. */
function helveticaTypography(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/\u2022/g, "*")
    .replace(/\u00A0/g, " ")
    .replace(/\u2192/g, "->")
    .replace(/\u2190/g, "<-")
    .replace(/\u2264/g, "<=")
    .replace(/\u2265/g, ">=")
    .replace(/\u2260/g, "!=")
    .replace(/\u2248/g, "~=");
}

/** The export font could not be loaded and the summary has letters Helvetica would lose. */
export class ExportFontUnavailableError extends Error {
  constructor() {
    super("Export font unavailable");
    this.name = "ExportFontUnavailableError";
  }
}

/**
 * Prepares text for the PDF. With the embedded Unicode font, Vietnamese, Greek and math symbols
 * are kept and only characters the font lacks (for example CJK) become U+FFFD. Without it
 * (font download failed), smart typography is replaced so built-in Helvetica can draw it.
 */
export function pdfSafeText(input: string, unicodeFont = false): string {
  if (unicodeFont) {
    return Array.from(input.normalize("NFC"), (ch) =>
      exportFontCanDraw(ch) ? ch : "\uFFFD"
    )
      .join("")
      .replace(/\uFFFD+/g, "\uFFFD");
  }
  return helveticaTypography(input.replace(/đ/g, "d").replace(/Đ/g, "D"))
    .replace(/[^\x09\x0A\x0D\x20-\xFF]/g, (ch) => {
      const stripped = ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      return /^[\x20-\x7E]+$/.test(stripped) ? stripped : "";
    });
}

/** Base64 TrueType data for the export font; null means fall back to built-in Helvetica. */
export interface StudyPdfFonts {
  regular: string;
  bold: string;
}

const UNICODE_FONT_FAMILY = "DejaVuSans";

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

async function fetchExportFonts(): Promise<StudyPdfFonts | null> {
  try {
    const base = import.meta.env.BASE_URL || "/";
    const load = async (file: string) => {
      const res = await fetch(`${base}fonts/${file}`);
      if (!res.ok) throw new Error(`font ${res.status}`);
      return bytesToBase64(new Uint8Array(await res.arrayBuffer()));
    };
    const [regular, bold] = await Promise.all([load("DejaVuSans.ttf"), load("DejaVuSans-Bold.ttf")]);
    return { regular, bold };
  } catch {
    return null;
  }
}

export function buildStudyMarkdown(
  meta: StoredPdfMeta,
  outline: OutlineItem[],
  indexedPages: IndexedPage[],
  pageLabels: string[],
  options: ExportOptions
): string {
  const { bundles, pinCount, hlCount, noteCount, snipCount } = buildBundles(
    meta,
    outline,
    indexedPages,
    pageLabels,
    options
  );
  const title = meta.fileName.replace(/\.pdf$/i, "");
  const dateStr = localDateStamp(new Date());
  const hasRange =
    (options.pageFrom && options.pageFrom > 1) ||
    (options.pageTo && options.pageTo < meta.pageCount);
  const scopeNote = hasRange
    ? " · " + t("Pages {from}–{to}", { from: options.pageFrom ?? 1, to: options.pageTo ?? meta.pageCount })
    : "";
  const formulaNote = snipCount > 0 ? ` · ${tn(snipCount, "{n} formula", "{n} formulas")}` : "";

  const lines: string[] = [
    `# ${title} — ${t("Study Summary")}`,
    "",
    `- **${t("Source:")}** ${meta.fileName} (${tn(meta.pageCount, "{n} page", "{n} pages")}${scopeNote})`,
    `- **${t("Exported:")}** ${dateStr}`,
    `- **${t("Contents:")}** ${tn(pinCount, "{n} pinned page", "{n} pinned pages")} · ${tn(hlCount, "{n} highlight", "{n} highlights")} · ${tn(noteCount, "{n} note", "{n} notes")}${formulaNote}`,
    "",
    "---",
    "",
  ];

  if (bundles.length === 0) {
    lines.push(`_${t("No pinned pages, highlights, or notes selected for export.")}_`);
    return lines.join("\n");
  }

  let lastSection = "";

  for (const b of bundles) {
    if (b.sectionTitle && b.sectionTitle !== lastSection) {
      lines.push(`## ${b.sectionTitle}`);
      lines.push("");
      lastSection = b.sectionTitle;
    }

    const pageTag = b.printedLabel
      ? t("Page {n} (Book p.{label})", { n: b.page, label: b.printedLabel })
      : t("Page {n}", { n: b.page });
    const pinBadge = b.pinned ? " · " + t("Pinned") : "";
    lines.push(`### ${pageTag}${pinBadge}`);
    lines.push("");

    if (b.pinned && b.excerpt) {
      lines.push(`*${t("Page excerpt:")}* ${b.excerpt}`);
      lines.push("");
    }

    if (b.highlights.length > 0) {
      for (const hl of b.highlights) {
        lines.push(`> ${hl.text.replace(/\n+/g, " ")}`);
        lines.push(`> — *${t(COLOR_LABELS[hl.color])}*`);
        if (hl.note && hl.note.trim()) {
          lines.push("");
          lines.push(`  - ${t("Note:")} ${hl.note.trim().replace(/\n+/g, "\n    ")}`);
        }
        lines.push("");
      }
    }

    if (b.notes.length > 0) {
      for (const note of b.notes) {
        const prefix = note.source === "lm" ? `**${t("On-device AI summary:")}** ` : `**${t("Note:")}** `;
        lines.push(`- ${prefix}${note.content.trim().replace(/\n+/g, "\n  ")}`);
      }
      lines.push("");
    }

    if (b.snips.length > 0) {
      for (const snip of b.snips) {
        lines.push(`- **${snip.label}**`);
        lines.push("");
        lines.push("$$");
        lines.push(snip.latex!.trim());
        lines.push("$$");
        lines.push("");
      }
    }
  }

  lines.push("---");
  lines.push(`*${t("Exported from PDF Reader")} · Huynh Nhat Huy*`);

  return lines.join("\n");
}

function triggerBlobDownload(content: string, mimeType: string, fileName: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadStudyMarkdown(
  meta: StoredPdfMeta,
  outline: OutlineItem[],
  indexedPages: IndexedPage[],
  pageLabels: string[],
  options: ExportOptions
): void {
  const md = buildStudyMarkdown(meta, outline, indexedPages, pageLabels, options);
  triggerBlobDownload(md, "text/markdown;charset=utf-8", `${cleanFileSlug(meta.fileName)}-summary.md`);
}

function escapeCsvCell(value: string): string {
  let clean = value.replace(/\r\n?/g, "\n");
  // Text comes from the PDF (outline, page text) and notes: a cell that starts like a formula
  // would run in Excel/Sheets (=HYPERLINK exfiltration, DDE). OWASP: prefix a single quote.
  if (/^[=+\-@\t\r]/.test(clean)) clean = `'${clean}`;
  if (/[",\n]/.test(clean)) {
    return `"${clean.replace(/"/g, '""')}"`;
  }
  return clean;
}

export function buildStudyCsv(
  meta: StoredPdfMeta,
  outline: OutlineItem[],
  indexedPages: IndexedPage[],
  pageLabels: string[],
  options: ExportOptions
): string {
  const { bundles } = buildBundles(meta, outline, indexedPages, pageLabels, options);
  const header = [
    t("Type"),
    t("Page"),
    t("Printed page"),
    t("Section"),
    t("Color"),
    t("Text"),
    t("Note"),
    t("Created"),
  ];
  const rows: string[][] = [header];

  for (const b of bundles) {
    if (b.pinned) {
      rows.push([
        t("Pinned"),
        String(b.page),
        b.printedLabel,
        b.sectionTitle,
        "",
        b.excerpt,
        "",
        "",
      ]);
    }
    for (const hl of b.highlights) {
      rows.push([
        t("Highlight"),
        String(b.page),
        b.printedLabel,
        b.sectionTitle,
        t(COLOR_LABELS[hl.color]),
        hl.text.replace(/\s+/g, " ").trim(),
        (hl.note || "").trim(),
        hl.createdAt ? localDateStamp(new Date(hl.createdAt)) : "",
      ]);
    }
    for (const note of b.notes) {
      rows.push([
        note.source === "lm" ? t("On-device AI") : t("Note"),
        String(b.page),
        b.printedLabel,
        b.sectionTitle,
        "",
        "",
        note.content.trim(),
        note.createdAt ? localDateStamp(new Date(note.createdAt)) : "",
      ]);
    }
    for (const snip of b.snips) {
      rows.push([
        t("Formula"),
        String(b.page),
        b.printedLabel,
        b.sectionTitle,
        "",
        snip.label,
        snip.latex!.trim(),
        snip.createdAt ? localDateStamp(new Date(snip.createdAt)) : "",
      ]);
    }
  }

  return "\uFEFF" + rows.map((r) => r.map(escapeCsvCell).join(",")).join("\r\n");
}

export function downloadStudyCsv(
  meta: StoredPdfMeta,
  outline: OutlineItem[],
  indexedPages: IndexedPage[],
  pageLabels: string[],
  options: ExportOptions
): void {
  const csv = buildStudyCsv(meta, outline, indexedPages, pageLabels, options);
  triggerBlobDownload(csv, "text/csv;charset=utf-8", `${cleanFileSlug(meta.fileName)}-summary.csv`);
}

export function downloadFullText(fileName: string, text: string): void {
  triggerBlobDownload(text, "text/plain;charset=utf-8", `${cleanFileSlug(fileName)}-full-text.txt`);
}

export function buildStudyPlainText(
  meta: StoredPdfMeta,
  outline: OutlineItem[],
  indexedPages: IndexedPage[],
  pageLabels: string[],
  options: ExportOptions
): string {
  const { bundles, pinCount, hlCount, noteCount, snipCount } = buildBundles(
    meta,
    outline,
    indexedPages,
    pageLabels,
    options
  );
  const title = meta.fileName.replace(/\.pdf$/i, "");
  const dateStr = localDateStamp(new Date());
  const hasRange =
    (options.pageFrom && options.pageFrom > 1) ||
    (options.pageTo && options.pageTo < meta.pageCount);
  const scopeNote = hasRange
    ? " | " + t("Pages {from}–{to}", { from: options.pageFrom ?? 1, to: options.pageTo ?? meta.pageCount })
    : "";
  const formulaNote = snipCount > 0 ? ` | ${tn(snipCount, "{n} formula", "{n} formulas")}` : "";

  const lines: string[] = [
    `${title} — ${t("Study Summary")}`,
    "=".repeat(Math.min(72, Math.max(24, title.length + 16))),
    `${t("Source:")} ${meta.fileName} (${tn(meta.pageCount, "{n} page", "{n} pages")}${scopeNote})`,
    `${t("Exported:")} ${dateStr}`,
    `${t("Contents:")} ${tn(pinCount, "{n} pinned page", "{n} pinned pages")} | ${tn(hlCount, "{n} highlight", "{n} highlights")} | ${tn(noteCount, "{n} note", "{n} notes")}${formulaNote}`,
    "",
  ];

  if (bundles.length === 0) {
    lines.push(t("No pinned pages, highlights, or notes selected for export."));
    return lines.join("\n");
  }

  let lastSection = "";
  for (const b of bundles) {
    if (b.sectionTitle && b.sectionTitle !== lastSection) {
      lines.push(b.sectionTitle.toUpperCase());
      lines.push("-".repeat(Math.min(60, Math.max(12, b.sectionTitle.length))));
      lastSection = b.sectionTitle;
    }

    const pageTag = b.printedLabel
      ? t("Page {n} (Book p.{label})", { n: b.page, label: b.printedLabel })
      : t("Page {n}", { n: b.page });
    lines.push(b.pinned ? `[${pageTag} · ${t("Pinned")}]` : `[${pageTag}]`);

    if (b.pinned && b.excerpt) {
      lines.push(`  ${t("Page excerpt:")} ${b.excerpt}`);
    }
    for (const hl of b.highlights) {
      lines.push(`  "${hl.text.replace(/\s+/g, " ").trim()}" (${t(COLOR_LABELS[hl.color])})`);
      if (hl.note && hl.note.trim()) {
        lines.push(`    ${t("Note:")} ${hl.note.trim()}`);
      }
    }
    for (const note of b.notes) {
      const prefix = note.source === "lm" ? `[${t("On-device AI")}] ` : `${t("Note:")} `;
      lines.push(`  - ${prefix}${note.content.trim()}`);
    }
    for (const snip of b.snips) {
      lines.push(`  - ${snip.label}:`);
      lines.push(`    ${snip.latex!.trim()}`);
    }
    lines.push("");
  }

  lines.push(`${t("Exported from PDF Reader")} · Huynh Nhat Huy`);
  return lines.join("\n");
}

export function downloadStudyPlainText(
  meta: StoredPdfMeta,
  outline: OutlineItem[],
  indexedPages: IndexedPage[],
  pageLabels: string[],
  options: ExportOptions
): void {
  const txt = buildStudyPlainText(meta, outline, indexedPages, pageLabels, options);
  triggerBlobDownload(txt, "text/plain;charset=utf-8", `${cleanFileSlug(meta.fileName)}-summary.txt`);
}

/** Lays out the study summary; jsPDF is passed in so the library loads only when exporting. */
export function buildStudyPdf(
  JsPdf: typeof JsPdfDoc,
  fonts: StudyPdfFonts | null,
  meta: StoredPdfMeta,
  outline: OutlineItem[],
  indexedPages: IndexedPage[],
  pageLabels: string[],
  options: ExportOptions
): JsPdfDoc {
  const { bundles, pinCount, hlCount, noteCount, snipCount } = buildBundles(
    meta,
    outline,
    indexedPages,
    pageLabels,
    options
  );
  const doc = new JsPdf({ unit: "pt", format: "a4", orientation: "portrait" });
  const unicode = fonts !== null;
  if (fonts) {
    doc.addFileToVFS("DejaVuSans.ttf", fonts.regular);
    doc.addFont("DejaVuSans.ttf", UNICODE_FONT_FAMILY, "normal");
    doc.addFileToVFS("DejaVuSans-Bold.ttf", fonts.bold);
    doc.addFont("DejaVuSans-Bold.ttf", UNICODE_FONT_FAMILY, "bold");
  }
  // The subset has no italic face, so italic text uses the regular face.
  const setFont = (style: "normal" | "bold" | "italic") => {
    if (unicode) doc.setFont(UNICODE_FONT_FAMILY, style === "bold" ? "bold" : "normal");
    else doc.setFont("helvetica", style);
  };
  const safe = (text: string) => pdfSafeText(text, unicode);

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 48;
  const maxWidth = pageWidth - marginX * 2;
  const bottomLimit = pageHeight - 54;
  let y = 54;

  const ensureSpace = (neededHeight: number) => {
    if (y + neededHeight > bottomLimit) {
      doc.addPage();
      y = 54;
    }
  };

  // Document Header
  const title = safe(meta.fileName.replace(/\.pdf$/i, ""));
  setFont("bold");
  doc.setFontSize(17);
  doc.setTextColor(23, 23, 23);
  const titleLines = doc.splitTextToSize(title, maxWidth) as string[];
  doc.text(titleLines, marginX, y);
  y += titleLines.length * 21 + 4;

  const dateStr = localDateStamp(new Date());
  const hasRange =
    (options.pageFrom && options.pageFrom > 1) ||
    (options.pageTo && options.pageTo < meta.pageCount);
  const scopePart = hasRange
    ? t("pp. {from}-{to}", { from: options.pageFrom ?? 1, to: options.pageTo ?? meta.pageCount }) + "  |  "
    : "";

  setFont("normal");
  doc.setFontSize(9.5);
  doc.setTextColor(110, 110, 110);
  const formulaPart = snipCount > 0 ? `  |  ${tn(snipCount, "{n} formula", "{n} formulas")}` : "";
  doc.text(
    safe(
      `${t("Study Summary")}  |  ${scopePart}${tn(pinCount, "{n} pinned", "{n} pinned")}  |  ${tn(hlCount, "{n} highlight", "{n} highlights")}  |  ${tn(noteCount, "{n} note", "{n} notes")}${formulaPart}  |  ${dateStr}`
    ),
    marginX,
    y
  );
  y += 14;

  doc.setDrawColor(220, 220, 220);
  doc.setLineWidth(0.75);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 20;

  if (bundles.length === 0) {
    setFont("italic");
    doc.setFontSize(10.5);
    doc.setTextColor(120, 120, 120);
    doc.text(safe(t("No pinned pages, highlights, or notes selected for export.")), marginX, y);
  }

  let lastSection = "";

  for (const b of bundles) {
    // Chapter / Section header when section changes
    if (b.sectionTitle && b.sectionTitle !== lastSection) {
      ensureSpace(34);
      setFont("bold");
      doc.setFontSize(12.5);
      doc.setTextColor(37, 99, 235);
      const secLines = doc.splitTextToSize(safe(b.sectionTitle), maxWidth) as string[];
      doc.text(secLines, marginX, y);
      y += secLines.length * 16 + 6;
      lastSection = b.sectionTitle;
    }

    // Page sub-header
    ensureSpace(24);
    const pageHeading = b.printedLabel
      ? t("Page {n} (Book p.{label})", { n: b.page, label: b.printedLabel })
      : t("Page {n}", { n: b.page });
    setFont("bold");
    doc.setFontSize(10.5);
    doc.setTextColor(23, 23, 23);
    doc.text(safe(b.pinned ? `${pageHeading}  [${t("Pinned")}]` : pageHeading), marginX, y);
    y += 15;

    // Optional page excerpt for pinned pages
    if (b.pinned && b.excerpt) {
      setFont("italic");
      doc.setFontSize(9.2);
      doc.setTextColor(95, 95, 95);
      const exLines = doc.splitTextToSize(safe(b.excerpt), maxWidth - 8) as string[];
      ensureSpace(exLines.length * 12.5 + 8);
      doc.text(exLines, marginX + 4, y);
      y += exLines.length * 12.5 + 8;
    }

    // Highlights with colored vertical accent stripe (paginates safely even for long multi-paragraph highlights)
    for (const hl of b.highlights) {
      const textLines = doc.splitTextToSize(
        safe(`"${hl.text.replace(/\s+/g, " ")}"`),
        maxWidth - 20
      ) as string[];
      const noteLines = hl.note?.trim()
        ? (doc.splitTextToSize(safe(`${t("Note:")} ${hl.note.trim()}`), maxWidth - 20) as string[])
        : [];
      const [r, g, bl] = COLOR_RGB[hl.color];

      // Draw highlight text chunk-by-chunk across page breaks if needed
      let tIdx = 0;
      while (tIdx < textLines.length) {
        if (y + 22 > bottomLimit) {
          doc.addPage();
          y = 54;
        }
        const availLines = Math.max(1, Math.floor((bottomLimit - y) / 13.5));
        const chunk = textLines.slice(tIdx, tIdx + availLines);
        const chunkH = chunk.length * 13.5;

        doc.setFillColor(r, g, bl);
        doc.rect(marginX + 2, y - 9, 3, chunkH + 2, "F");

        setFont("normal");
        doc.setFontSize(10);
        doc.setTextColor(32, 32, 32);
        doc.text(chunk, marginX + 14, y);
        y += chunkH + 2;
        tIdx += chunk.length;
      }

      if (noteLines.length > 0) {
        let nIdx = 0;
        while (nIdx < noteLines.length) {
          if (y + 18 > bottomLimit) {
            doc.addPage();
            y = 54;
          }
          const availLines = Math.max(1, Math.floor((bottomLimit - y) / 12.5));
          const chunk = noteLines.slice(nIdx, nIdx + availLines);
          const chunkH = chunk.length * 12.5;

          doc.setFillColor(r, g, bl);
          doc.rect(marginX + 2, y - 8, 3, chunkH + 1, "F");

          setFont("italic");
          doc.setFontSize(9.2);
          doc.setTextColor(85, 85, 85);
          doc.text(chunk, marginX + 14, y);
          y += chunkH + 2;
          nIdx += chunk.length;
        }
      }
      y += 6;
    }

    // Page Notes (User & Saved Local LM notes — safely splits very long notes across pages)
    for (const note of b.notes) {
      const label = note.source === "lm" ? `[${t("On-device AI")}] ` : `${t("Note:")} `;
      const noteLines = doc.splitTextToSize(
        safe(`${label}${note.content.trim()}`),
        maxWidth - 20
      ) as string[];

      let nIdx = 0;
      while (nIdx < noteLines.length) {
        if (y + 30 > bottomLimit) {
          doc.addPage();
          y = 54;
        }
        const availLines = Math.max(1, Math.floor((bottomLimit - y - 14) / 13.5));
        const chunk = noteLines.slice(nIdx, nIdx + availLines);
        const boxHeight = chunk.length * 13.5 + 12;

        doc.setFillColor(246, 247, 249);
        doc.roundedRect(marginX, y - 10, maxWidth, boxHeight, 3, 3, "F");

        setFont("normal");
        doc.setFontSize(9.6);
        doc.setTextColor(35, 35, 35);
        doc.text(chunk, marginX + 10, y + 2);
        y += boxHeight + 6;
        nIdx += chunk.length;
      }
    }

    // Formula snips saved with LaTeX
    for (const snip of b.snips) {
      const texLines = doc.splitTextToSize(
        safe(`${snip.label}: ${snip.latex!.trim()}`),
        maxWidth - 20
      ) as string[];
      let sIdx = 0;
      while (sIdx < texLines.length) {
        if (y + 30 > bottomLimit) {
          doc.addPage();
          y = 54;
        }
        const availLines = Math.max(1, Math.floor((bottomLimit - y - 14) / 13.5));
        const chunk = texLines.slice(sIdx, sIdx + availLines);
        const boxHeight = chunk.length * 13.5 + 12;

        doc.setFillColor(246, 247, 249);
        doc.roundedRect(marginX, y - 10, maxWidth, boxHeight, 3, 3, "F");

        setFont("normal");
        doc.setFontSize(9.4);
        doc.setTextColor(35, 35, 35);
        doc.text(chunk, marginX + 10, y + 2);
        y += boxHeight + 6;
        sIdx += chunk.length;
      }
    }

    y += 6;
  }

  // Add subtle page footers across all generated pages
  const totalOutPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalOutPages; i++) {
    doc.setPage(i);
    setFont("normal");
    doc.setFontSize(8.5);
    doc.setTextColor(145, 145, 145);
    doc.text(safe(`${t("PDF Reader")} · Huynh Nhat Huy`), marginX, pageHeight - 26);
    doc.text(safe(t("Page {n} of {total}", { n: i, total: totalOutPages })), pageWidth - marginX, pageHeight - 26, {
      align: "right",
    });
  }

  return doc;
}

/** Loads jsPDF and the Unicode font on demand, then saves the summary PDF. */
export async function downloadStudyPdf(
  meta: StoredPdfMeta,
  outline: OutlineItem[],
  indexedPages: IndexedPage[],
  pageLabels: string[],
  options: ExportOptions
): Promise<void> {
  const [{ jsPDF }, fonts] = await Promise.all([import("jspdf"), fetchExportFonts()]);
  if (!fonts) {
    // Without the Unicode font, Helvetica would silently drop Vietnamese marks ("Tiếng" -> "Tieng").
    const text = buildStudyMarkdown(meta, outline, indexedPages, pageLabels, options);
    if (needsUnicodeFont(text)) throw new ExportFontUnavailableError();
  }
  const doc = buildStudyPdf(jsPDF, fonts, meta, outline, indexedPages, pageLabels, options);
  doc.save(`${cleanFileSlug(meta.fileName)}-summary.pdf`);
}
