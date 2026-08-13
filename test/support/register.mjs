// Test-only: lets node import src/lib/pdfEngine.ts. Vite's "?url" imports become an empty string
// and "pdfjs-dist" resolves to its legacy (Node-friendly) build.
import { registerHooks } from "node:module";
const stub = new URL("./urlStub.mjs", import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.endsWith("?url")) return { url: stub, shortCircuit: true };
    if (specifier === "pdfjs-dist") return next("pdfjs-dist/legacy/build/pdf.mjs", context);
    return next(specifier, context);
  },
});
