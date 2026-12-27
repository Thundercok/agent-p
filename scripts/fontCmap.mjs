// Reads the code points a TrueType font maps to glyphs (cmap formats 4 and 12).
import fs from "node:fs";
export function cmapCodepoints(file) {
  const b = fs.readFileSync(file);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const numTables = dv.getUint16(4);
  let cmapOff = -1;
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    const tag = b.toString("latin1", rec, rec + 4);
    if (tag === "cmap") cmapOff = dv.getUint32(rec + 8);
  }
  const n = dv.getUint16(cmapOff + 2);
  const cps = new Set();
  for (let i = 0; i < n; i++) {
    const r = cmapOff + 4 + i * 8;
    const pid = dv.getUint16(r), eid = dv.getUint16(r + 2), off = dv.getUint32(r + 4);
    const sub = cmapOff + off;
    const fmt = dv.getUint16(sub);
    if (fmt === 4 && pid === 3 && (eid === 1 || eid === 0)) {
      const segX2 = dv.getUint16(sub + 6);
      const ends = sub + 14, starts = ends + segX2 + 2, deltas = starts + segX2, ros = deltas + segX2;
      for (let s = 0; s < segX2 / 2; s++) {
        const end = dv.getUint16(ends + s * 2), start = dv.getUint16(starts + s * 2);
        const delta = dv.getInt16(deltas + s * 2), ro = dv.getUint16(ros + s * 2);
        for (let c = start; c <= end && c !== 0xffff; c++) {
          let g;
          if (ro === 0) g = (c + delta) & 0xffff;
          else {
            const gi = ros + s * 2 + ro + (c - start) * 2;
            g = dv.getUint16(gi); if (g) g = (g + delta) & 0xffff;
          }
          if (g) cps.add(c);
        }
      }
    } else if (fmt === 12) {
      const ng = dv.getUint32(sub + 12);
      for (let g = 0; g < ng; g++) {
        const r2 = sub + 16 + g * 12;
        const s0 = dv.getUint32(r2), e0 = dv.getUint32(r2 + 4), sg = dv.getUint32(r2 + 8);
        for (let c = s0; c <= e0; c++) if (sg + (c - s0)) cps.add(c);
      }
    }
  }
  return cps;
}
