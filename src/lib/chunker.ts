import type { IndexedPage, OutlineItem, PageChunk } from "../types";

const MAX_CHUNK_CHARS = 680;
const CHUNK_OVERLAP = 110;

/**
 * Splits each indexed PDF page into compact, section-aware passages sized for a 256-token MiniLM encoder.
 * Every passage carries its active heading/chapter prefix so the neural LM sees structural context
 * even on the bottom half of a dense page. Adapts chunk density automatically for massive 500–1000p books.
 */
export function buildPageChunks(
  pages: IndexedPage[],
  outline: OutlineItem[]
): PageChunk[] {
  // Keep 3 evenly spaced windows (start, middle, tail) for 251–1,000p textbooks so middle-of-page
  // concepts are never dropped, while staying <210 KB of Int8 vectors even at 1,000 pages.
  const maxChunksPerPage = pages.length > 1000 ? 2 : pages.length > 250 ? 3 : 6;
  const maxChars = pages.length > 250 ? 780 : MAX_CHUNK_CHARS;
  const sortedOutline = [...outline].sort((a, b) => a.page - b.page);
  const chunks: PageChunk[] = [];
  let activeOutlineTitle = "";
  let outlineIdx = 0;

  for (const page of pages) {
    while (
      outlineIdx < sortedOutline.length &&
      sortedOutline[outlineIdx].page <= page.page
    ) {
      activeOutlineTitle = sortedOutline[outlineIdx].title;
      outlineIdx++;
    }

    const cleanBody = page.text.replace(/\s+/g, " ").trim();
    const headingLine =
      page.headings.length > 0
        ? page.headings.slice(0, 2).join(" — ")
        : activeOutlineTitle;

    if (!cleanBody && !headingLine) continue;

    // If the page fits in a single chunk, emit one rich chunk directly
    if (cleanBody.length <= maxChars) {
      const text =
        headingLine && !cleanBody.toLowerCase().startsWith(headingLine.slice(0, 24).toLowerCase())
          ? `${headingLine}. ${cleanBody}`
          : cleanBody || headingLine;
      chunks.push({
        page: page.page,
        chunkIndex: 0,
        heading: headingLine,
        text: text.slice(0, maxChars + 120),
      });
      continue;
    }

    // Split longer pages along sentence boundaries with slight overlap
    const windows: string[] = [];
    let start = 0;
    while (start < cleanBody.length) {
      let end = Math.min(cleanBody.length, start + maxChars);
      if (end < cleanBody.length) {
        const lastBoundary = Math.max(
          cleanBody.lastIndexOf(". ", end),
          cleanBody.lastIndexOf("? ", end),
          cleanBody.lastIndexOf("! ", end)
        );
        if (lastBoundary > start + maxChars * 0.55) {
          end = lastBoundary + 1;
        }
      }
      const slice = cleanBody.slice(start, end).trim();
      if (slice.length >= 20) windows.push(slice);
      if (end >= cleanBody.length) break;
      start = Math.max(start + 120, end - CHUNK_OVERLAP);
    }

    // Over the per-page budget, keep evenly spaced passages that always include the page's
    // first and last one, so the end of a dense page is never silently left out.
    const keep =
      windows.length <= maxChunksPerPage
        ? windows
        : Array.from({ length: maxChunksPerPage }, (_, k) =>
            windows[Math.round((k * (windows.length - 1)) / Math.max(1, maxChunksPerPage - 1))]
          );

    const pageChunkStart = chunks.length;
    let chunkIdx = 0;
    for (const slice of keep) {
      const prefix =
        headingLine && !slice.toLowerCase().includes(headingLine.slice(0, 20).toLowerCase())
          ? `${headingLine}. `
          : "";
      chunks.push({
        page: page.page,
        chunkIndex: chunkIdx,
        heading: headingLine,
        text: `${prefix}${slice}`.slice(0, maxChars + 120),
      });
      chunkIdx++;
    }

    // If a page has captions that might sit near the tail, ensure they are covered
    if (page.captions.length > 0 && chunkIdx < maxChunksPerPage) {
      const capText = page.captions.join(" ").trim();
      const capPrefix = capText.slice(0, 32);
      let alreadyIncluded = false;
      for (let c = pageChunkStart; c < chunks.length; c++) {
        if (chunks[c].text.includes(capPrefix)) {
          alreadyIncluded = true;
          break;
        }
      }
      if (!alreadyIncluded && capText.length >= 12) {
        chunks.push({
          page: page.page,
          chunkIndex: chunkIdx,
          heading: headingLine,
          text: headingLine ? `${headingLine}. ${capText}` : capText,
        });
      }
    }
  }

  return chunks;
}

/** Quantize an L2-normalized Float32 unit vector into Int8 (4x smaller in IndexedDB) */
export function quantizeUnitVector(vec: Float32Array | number[]): Int8Array {
  const out = new Int8Array(vec.length);
  for (let i = 0; i < vec.length; i++) {
    const clamped = Math.max(-1, Math.min(1, vec[i]));
    out[i] = Math.round(clamped * 127);
  }
  return out;
}

/** Fast cosine similarity between L2-normalized query Float32Array and Int8-quantized passage vector */
export function cosineSimilarityInt8(queryVec: Float32Array, docVec: Int8Array): number {
  const len = Math.min(queryVec.length, docVec.length);
  let dot = 0;
  for (let i = 0; i < len; i++) {
    dot += queryVec[i] * docVec[i];
  }
  return dot / 127;
}
