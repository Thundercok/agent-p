/**
 * pdf.js needs its CMap tables to decode text drawn with non-embedded CJK fonts, and its
 * standard-font data for PDFs that rely on the 14 base fonts. Without them such pages render and
 * extract as empty text, so search, highlights and summaries find nothing on them.
 * vite.config.ts serves both folders from pdfjs-dist under `<base>pdfjs/`.
 */
export function pdfAssetBase(base: string): string {
  return `${base.endsWith("/") ? base : `${base}/`}pdfjs/`;
}

export function pdfDocumentParams(bytes: Uint8Array, base: string) {
  const assets = pdfAssetBase(base);
  return {
    data: bytes.slice(),
    useSystemFonts: true,
    cMapUrl: `${assets}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${assets}standard_fonts/`,
  };
}
