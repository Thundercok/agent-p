import "./support/register.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// The benchmark keeps extracted pages in datasets/cache/, keyed by the PDF's SHA-256 only.
// A cache written by an older pdfEngine must not be scored as if it were today's extraction.

test("a cached extraction is reused only when it was written by the current extraction code", async () => {
  const { isCacheFromCurrentExtractor } = await import("../benchmarks/adapters/document.adapter.ts");
  assert.equal(isCacheFromCurrentExtractor({}, "abc"), false);
  assert.equal(isCacheFromCurrentExtractor({ extractorTreeSha256: "old" }, "abc"), false);
  assert.equal(isCacheFromCurrentExtractor({ extractorTreeSha256: "abc" }, "abc"), true);
});

test("a stale benchmark cache is re-extracted with the current pdfEngine", { timeout: 120_000 }, async () => {
  const { loadBenchmarkDocument } = await import("../benchmarks/adapters/document.adapter.ts");
  const { BENCHMARK_DOCS, PDF_DIR } = await import("../benchmarks/config/benchmark.config.ts");
  const spec = BENCHMARK_DOCS.find((d) => d.id === "nguyen_phobert")!;
  assert.ok(fs.existsSync(path.join(PDF_DIR, `${spec.id}.pdf`)), "benchmark PDF is tracked in the repo");

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentp-bench-cache-"));
  try {
    const fresh = await loadBenchmarkDocument(spec, { cacheDir: dir });
    assert.equal(fresh.fromCache, false);
    const cacheFile = fs.readdirSync(dir).map((f) => path.join(dir, f))[0];

    // Pretend an older extractor wrote this cache: no stamp, different page text.
    const stale = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
    delete stale.extractorTreeSha256;
    stale.pages[0].text = "STALE TEXT FROM AN OLDER EXTRACTOR";
    fs.writeFileSync(cacheFile, JSON.stringify(stale));

    const reloaded = await loadBenchmarkDocument(spec, { cacheDir: dir });
    assert.equal(reloaded.fromCache, false, "stale cache must be re-extracted");
    assert.equal(reloaded.pages[0].text, fresh.pages[0].text);

    const cachedAgain = await loadBenchmarkDocument(spec, { cacheDir: dir });
    assert.equal(cachedAgain.fromCache, true, "a cache written by the current code is reused");
    assert.deepEqual(cachedAgain.pages, JSON.parse(JSON.stringify(fresh.pages)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
