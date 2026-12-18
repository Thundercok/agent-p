import { readFileSync } from "node:fs";
import { QUESTIONS_PATH } from "../config/benchmark.config";
import { loadAllBenchmarkDocuments } from "../adapters/document.adapter";
import type { BenchmarkQuestion } from "../metrics/retrieval";

function norm(s: string): string {
  return s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

async function main() {
  const docs = await loadAllBenchmarkDocuments();
  const lines = readFileSync(QUESTIONS_PATH, "utf8").split(/\r?\n/).filter(Boolean);
  const questions: BenchmarkQuestion[] = lines.map((l) => JSON.parse(l));

  const seenIds = new Set<string>();
  const errors: string[] = [];
  const byDoc: Record<string, number> = {};
  const byCat: Record<string, number> = {};
  const byDiff: Record<string, number> = {};
  let answerable = 0;
  let unanswerable = 0;

  for (const q of questions) {
    if (seenIds.has(q.id)) errors.push(`Duplicate id: ${q.id}`);
    seenIds.add(q.id);
    byDoc[q.docId] = (byDoc[q.docId] || 0) + 1;
    byCat[q.category] = (byCat[q.category] || 0) + 1;
    byDiff[q.difficulty] = (byDiff[q.difficulty] || 0) + 1;

    const doc = docs.get(q.docId);
    if (!doc) {
      errors.push(`${q.id}: unknown docId ${q.docId}`);
      continue;
    }

    if (q.answerable) {
      answerable++;
      if (q.relevantPages.length === 0) {
        errors.push(`${q.id}: answerable but relevantPages is empty`);
      }
      const combinedRelevantText = q.relevantPages
        .map((p) => {
          if (p < 1 || p > doc.pageCount) {
            errors.push(`${q.id}: page ${p} out of bounds [1..${doc.pageCount}]`);
            return "";
          }
          return doc.pages[p - 1].text;
        })
        .join("\n");
      const normText = norm(combinedRelevantText);
      for (const passage of q.expectedPassages) {
        if (!normText.includes(norm(passage))) {
          errors.push(`${q.id} (${q.docId} p.${q.relevantPages.join(",")}): expectedPassage NOT FOUND -> "${passage}"`);
        }
      }
    } else {
      unanswerable++;
      if (q.relevantPages.length !== 0) {
        errors.push(`${q.id}: unanswerable must have empty relevantPages`);
      }
    }
  }

  console.log(
    JSON.stringify(
      {
        totalQuestions: questions.length,
        answerable,
        unanswerable,
        documentsCovered: Object.keys(byDoc).length,
        categoriesCovered: Object.keys(byCat).length,
        byDoc,
        byCat,
        byDiff,
        validationErrors: errors.length,
      },
      null,
      2
    )
  );

  if (errors.length > 0) {
    console.error("\nVALIDATION ERRORS:");
    for (const e of errors) console.error("  -", e);
    process.exit(1);
  }
  console.log("\nALL 100% GROUND-TRUTH PASSAGES & PAGE BOUNDS VERIFIED.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
