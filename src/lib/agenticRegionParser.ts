import type { ExtractedPdfTable, LayoutRegion } from "../types";

/**
 * AgenticOCR-Inspired Query-Driven On-Demand Deep Region Parser (arXiv:2602.24134).
 *
 * Instead of eagerly converting every table/equation/code block across a 150-page PDF into
 * HTML/Markdown/LaTeX on open, Agent-P keeps indexing ultra-lightweight and runs rich formatting
 * ONLY for the specific region requested by a user search, ReaderLens answer, or export action.
 */

export interface DeepParsedRegion {
  regionId: string;
  type: LayoutRegion["type"];
  markdown: string;
  html?: string;
}

const MAX_CACHE = 120;
const regionCache = new Map<string, DeepParsedRegion>();

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatTableAsMarkdownAndHtml(table: ExtractedPdfTable): { markdown: string; html: string } {
  const headers = table.headers.length > 0 ? table.headers : table.rows[0] || [];
  const rows = table.headers.length > 0 ? table.rows : table.rows.slice(1);
  if (headers.length === 0) return { markdown: "", html: "" };

  const mdLines = [
    ...(table.caption ? [`**${table.caption}**`, ""] : []),
    `| ${headers.map((h) => h.replace(/\|/g, "\\|")).join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...rows.slice(0, 60).map((r) => `| ${headers.map((_, i) => (r[i] ?? "").replace(/\|/g, "\\|")).join(" | ")} |`),
  ];

  const html = [
    "<table>",
    "<thead><tr>",
    ...headers.map((h) => `<th>${escapeHtml(h)}</th>`),
    "</tr></thead>",
    "<tbody>",
    ...rows.slice(0, 60).map(
      (r) => `<tr>${headers.map((_, i) => `<td>${escapeHtml(r[i] ?? "")}</td>`).join("")}</tr>`
    ),
    "</tbody></table>",
  ].join("");

  return { markdown: mdLines.join("\n"), html };
}

function fallbackTableMarkdownFromText(text: string): string {
  const lines = text
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return text;
  const rows = lines.map((l) => l.split(/\s{2,}|\t+/).map((c) => c.trim()).filter(Boolean));
  const cols = Math.max(...rows.map((r) => r.length));
  if (cols < 2) return text;
  const head = rows[0];
  const pad = (r: string[]) => Array.from({ length: cols }, (_, i) => (r[i] ?? "").replace(/\|/g, "\\|"));
  return [
    `| ${pad(head).join(" | ")} |`,
    `| ${Array.from({ length: cols }, () => "---").join(" | ")} |`,
    ...rows.slice(1, 50).map((r) => `| ${pad(r).join(" | ")} |`),
  ].join("\n");
}

function cleanFormulaRegion(text: string): string {
  const flat = text
    .replace(/-\s*\n\s*/g, "")
    .replace(/\s*\n\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return `$$\n${flat}\n$$`;
}

function formatCodeRegion(text: string): string {
  return `\`\`\`\n${text.replace(/\r\n?/g, "\n").trimEnd()}\n\`\`\``;
}

function cleanProseRegion(text: string): string {
  return text
    .replace(/([a-zA-ZÀ-Ỹ])-\s*\n\s*([a-zA-Zà-ỹ])/g, "$1$2")
    .replace(/\s*\n\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Deep-parses a single layout region on demand and caches the structured output.
 */
export function parseRegionOnDemand(
  docKey: string,
  page: number,
  region: LayoutRegion,
  pageTables: ExtractedPdfTable[] = [],
  pageWidth = 612,
  pageHeight = 792
): DeepParsedRegion {
  const cacheKey = `${docKey}:${page}:${region.id}`;
  const hit = regionCache.get(cacheKey);
  if (hit) return hit;

  let markdown = "";
  let html: string | undefined;

  if (region.type === "table") {
    // Match the closest extracted native table by bbox overlap
    let matchedTable: ExtractedPdfTable | undefined;
    let bestOverlap = 0;
    for (let i = 0; i < pageTables.length; i++) {
      const tb = pageTables[i];
      const top = Math.max(0, pageHeight - tb.bbox.y - tb.bbox.height) / Math.max(1, pageHeight);
      const bot = Math.min(pageHeight, pageHeight - tb.bbox.y) / Math.max(1, pageHeight);
      const left = tb.bbox.x / Math.max(1, pageWidth);
      const right = (tb.bbox.x + tb.bbox.width) / Math.max(1, pageWidth);
      const ix = Math.max(0, Math.min(region.bbox[2], right) - Math.max(region.bbox[0], left));
      const iy = Math.max(0, Math.min(region.bbox[3], bot) - Math.max(region.bbox[1], top));
      const overlap = ix * iy;
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        matchedTable = tb;
      }
    }
    if (matchedTable) {
      const formatted = formatTableAsMarkdownAndHtml(matchedTable);
      markdown = formatted.markdown;
      html = formatted.html;
    } else {
      markdown = fallbackTableMarkdownFromText(region.text);
    }
  } else if (region.type === "formula") {
    markdown = cleanFormulaRegion(region.text);
  } else if (region.type === "code") {
    markdown = formatCodeRegion(region.text);
  } else if (region.type === "title") {
    markdown = `## ${cleanProseRegion(region.text)}`;
  } else if (region.type === "footnote") {
    markdown = `> ${cleanProseRegion(region.text)}`;
  } else {
    markdown = cleanProseRegion(region.text);
  }

  const parsed: DeepParsedRegion = {
    regionId: region.id,
    type: region.type,
    markdown,
    ...(html ? { html } : {}),
  };

  if (regionCache.size >= MAX_CACHE) {
    const oldest = regionCache.keys().next().value;
    if (oldest !== undefined) regionCache.delete(oldest);
  }
  regionCache.set(cacheKey, parsed);
  return parsed;
}

export function clearRegionParseCache(): void {
  regionCache.clear();
}
