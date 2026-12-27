import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  REPORT_PATH,
  SUMMARY_PATH,
  applyGeneratedBlocks,
  renderReportBlocks,
  type AblationSummary,
} from "../benchmarks/runners/render-report.ts";

// RETRIEVAL_ABLATION.md once quoted numbers from a run that no committed result file backs.
// Its tables are now generated from results/ablation-summary.json and must stay identical to it.

test("the retrieval report's generated tables match the committed ablation results", () => {
  const summary = JSON.parse(readFileSync(SUMMARY_PATH, "utf8")) as AblationSummary;
  const report = readFileSync(REPORT_PATH, "utf8");
  assert.equal(applyGeneratedBlocks(report, renderReportBlocks(summary)), report, "run npm run benchmark:report");
});

test("generated blocks are rewritten in place, and a missing or unknown block is an error", () => {
  const md = "a\n<!-- BEGIN GENERATED: t -->\nold\n<!-- END GENERATED: t -->\nb";
  assert.equal(applyGeneratedBlocks(md, { t: "new" }), "a\n<!-- BEGIN GENERATED: t -->\nnew\n<!-- END GENERATED: t -->\nb");
  assert.throws(() => applyGeneratedBlocks(md, { t: "x", u: "y" }), /no slot/);
  assert.throws(() => applyGeneratedBlocks(md, {}), /unknown generated block/);
});

test("the report names the commit its numbers come from", () => {
  const summary = JSON.parse(readFileSync(SUMMARY_PATH, "utf8")) as AblationSummary;
  assert.match(summary.environment.gitCommit, /^[0-9a-f]{40}$/);
  assert.ok(readFileSync(REPORT_PATH, "utf8").includes(summary.environment.gitCommit));
});
