// Stands in for Vite's "pdf.worker.min.mjs?url" import: the legacy pdf.js worker that runs in Node.
export default new URL("../../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs", import.meta.url).href;
