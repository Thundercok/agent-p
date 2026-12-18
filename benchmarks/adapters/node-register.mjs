// Isolated Node ESM loader hook so benchmark runners can import production src/lib/pdfEngine.ts
// directly without Vite bundling (?url imports resolve to empty string; pdfjs-dist maps to legacy build).
import { registerHooks } from "node:module";
const stub = "data:text/javascript,export default '';";
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.endsWith("?url")) return { url: stub, shortCircuit: true };
    if (specifier === "pdfjs-dist") return next("pdfjs-dist/legacy/build/pdf.mjs", context);
    return next(specifier, context);
  },
});
