import { writeFileSync } from "node:fs";
import {
  BENCHMARK_DOCS,
  collectEnvironmentRecord,
  DATASET_MANIFEST_PATH,
} from "../config/benchmark.config";
import { loadAllBenchmarkDocuments } from "../adapters/document.adapter";

async function main() {
  const docs = await loadAllBenchmarkDocuments(undefined, { useCache: true });
  const env = collectEnvironmentRecord();
  const manifestDocs = [];

  for (const spec of BENCHMARK_DOCS) {
    const d = docs.get(spec.id)!;
    manifestDocs.push({
      ...spec,
      pdfBytes: d.pdfBytes,
      pdfSha256: d.pdfSha256,
      pageCount: d.pageCount,
      ingestMs: +d.ingestMs.toFixed(1),
      stats: d.stats,
      sampleOutline: d.outline.slice(0, 12).map((o) => ({ title: o.title, page: o.page, level: o.level })),
    });
    console.log(
      `${spec.id.padEnd(22)} pages=${String(d.pageCount).padStart(3)} size=${(d.pdfBytes / 1e6).toFixed(2)}MB ` +
        `outline=${String(d.stats.outlineCount).padStart(3)} tables=${String(d.stats.tableCount).padStart(2)} ` +
        `eqPages=${String(d.stats.pagesWithEquations).padStart(3)} headings=${String(d.stats.headingCount).padStart(3)} ` +
        `captions=${String(d.stats.captionCount).padStart(2)} ingestMs=${d.ingestMs.toFixed(0)}`
    );
  }

  writeFileSync(
    DATASET_MANIFEST_PATH,
    JSON.stringify(
      {
        version: "1.0.0",
        generatedAt: env.timestampIso,
        totalDocuments: manifestDocs.length,
        totalPages: manifestDocs.reduce((s, d) => s + d.pageCount, 0),
        totalPdfBytes: manifestDocs.reduce((s, d) => s + d.pdfBytes, 0),
        documents: manifestDocs,
      },
      null,
      2
    ),
    "utf8"
  );
  console.log(`\nWrote manifest: ${DATASET_MANIFEST_PATH}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
