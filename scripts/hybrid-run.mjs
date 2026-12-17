import { createServer } from "vite";
const s = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
try { await s.ssrLoadModule("/scripts/hybrid-probe.ts"); } finally { await s.close(); }
