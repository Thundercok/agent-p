/**
 * Where the raster pictures of a PDF page are, found from the pdf.js operator list and the
 * transform in effect at each paint. Pure: the op codes are passed in, so tests need no pdf.js.
 */

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface PdfOpCodes {
  save: number;
  restore: number;
  transform: number;
  paintFormXObjectBegin: number;
  paintFormXObjectEnd: number;
  paintImageXObject: number;
  paintInlineImageXObject: number;
  paintImageMaskXObject: number;
}

type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** Same order as pdf.js `Util.transform(m1, m2)`: m2 is applied first. */
function multiply(m1: Matrix, m2: Matrix): Matrix {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function asMatrix(v: unknown): Matrix | null {
  if (!v || typeof (v as ArrayLike<number>).length !== "number" || (v as ArrayLike<number>).length < 6) return null;
  const a = v as ArrayLike<number>;
  const m: Matrix = [a[0], a[1], a[2], a[3], a[4], a[5]];
  return m.every(Number.isFinite) ? m : null;
}

/** A picture is painted into the unit square; this is that square under the matrix. */
function unitSquareBox(m: Matrix): Rect {
  const xs = [m[4], m[0] + m[4], m[2] + m[4], m[0] + m[2] + m[4]];
  const ys = [m[5], m[1] + m[5], m[3] + m[5], m[1] + m[3] + m[5]];
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

const area = (r: Rect) => Math.max(0, r.x1 - r.x0) * Math.max(0, r.y1 - r.y0);

function clip(r: Rect, to: Rect): Rect | null {
  const c = {
    x0: Math.max(r.x0, to.x0),
    y0: Math.max(r.y0, to.y0),
    x1: Math.min(r.x1, to.x1),
    y1: Math.min(r.y1, to.y1),
  };
  return c.x1 > c.x0 && c.y1 > c.y0 ? c : null;
}

/** Rectangles that overlap or lie within `gap` points of each other become one, until none touch. */
export function mergeTouching(rects: Rect[], gap = 1): Rect[] {
  let cur = rects.map((r) => ({ ...r }));
  for (;;) {
    cur.sort((a, b) => a.x0 - b.x0);
    const parent = cur.map((_, i) => i);
    const find = (i: number): number => {
      while (parent[i] !== i) i = parent[i] = parent[parent[i]];
      return i;
    };
    let joined = false;
    for (let i = 0; i < cur.length; i++) {
      for (let j = i + 1; j < cur.length; j++) {
        if (cur[j].x0 > cur[i].x1 + gap) break; // sorted by x0: nothing further can touch
        const touch =
          cur[j].x0 <= cur[i].x1 + gap &&
          cur[j].y0 <= cur[i].y1 + gap &&
          cur[i].y0 <= cur[j].y1 + gap &&
          cur[i].x0 <= cur[j].x1 + gap;
        if (touch && find(i) !== find(j)) {
          parent[find(j)] = find(i);
          joined = true;
        }
      }
    }
    if (!joined) return cur;
    const groups = new Map<number, Rect>();
    cur.forEach((r, i) => {
      const k = find(i);
      const g = groups.get(k);
      groups.set(
        k,
        g
          ? { x0: Math.min(g.x0, r.x0), y0: Math.min(g.y0, r.y0), x1: Math.max(g.x1, r.x1), y1: Math.max(g.y1, r.y1) }
          : { ...r }
      );
    });
    cur = [...groups.values()];
  }
}

/**
 * Regions (in PDF user space, inside `pageBox`) holding a raster picture of at least
 * `minAreaFraction` of the page. Tiles of one picture are merged before that size test.
 */
export function findImageRegions(
  opList: { fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> },
  ops: PdfOpCodes,
  pageBox: Rect,
  options: { minAreaFraction?: number; gap?: number } = {}
): Rect[] {
  const minFraction = options.minAreaFraction ?? 0.03;
  const pageArea = area(pageBox);
  if (pageArea <= 0) return [];

  let ctm: Matrix = IDENTITY;
  const stack: Matrix[] = [];
  const found: Rect[] = [];

  for (let i = 0; i < opList.fnArray.length; i++) {
    const fn = opList.fnArray[i];
    const args = opList.argsArray[i];
    if (fn === ops.save) {
      stack.push(ctm);
    } else if (fn === ops.restore) {
      ctm = stack.pop() ?? IDENTITY;
    } else if (fn === ops.transform) {
      const m = asMatrix(args);
      if (m) ctm = multiply(ctm, m);
    } else if (fn === ops.paintFormXObjectBegin) {
      stack.push(ctm);
      const m = asMatrix(Array.isArray(args) ? args[0] : null);
      if (m) ctm = multiply(ctm, m);
    } else if (fn === ops.paintFormXObjectEnd) {
      ctm = stack.pop() ?? IDENTITY;
    } else if (
      fn === ops.paintImageXObject ||
      fn === ops.paintInlineImageXObject ||
      fn === ops.paintImageMaskXObject
    ) {
      const box = clip(unitSquareBox(ctm), pageBox);
      if (box) found.push(box);
    }
  }

  return mergeTouching(found, options.gap ?? 1).filter((r) => area(r) / pageArea >= minFraction);
}
