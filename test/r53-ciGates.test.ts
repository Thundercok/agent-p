import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const root = path.resolve(import.meta.dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8");

function runSteps(yaml: string): string[] {
  return [...yaml.matchAll(/^\s*(?:-\s*)?run:\s*(\S.*)$/gm)].map((m) => m[1].trim());
}

test("the Pages deploy runs lint and tests before it builds what it publishes", () => {
  const yaml = read(".github/workflows/pages.yml");
  const steps = runSteps(yaml);
  const lint = steps.indexOf("npm run lint");
  const tests = steps.indexOf("npm test");
  const build = steps.findIndex((s) => s.includes("vite build"));
  assert.ok(lint >= 0 && tests >= 0 && build >= 0, `steps: ${steps.join(" | ")}`);
  assert.ok(lint < build && tests < build);
  assert.ok(yaml.indexOf("npm test") < yaml.indexOf("upload-pages-artifact"));
});

test("CI also builds the Pages configuration", () => {
  assert.ok(runSteps(read(".github/workflows/ci.yml")).includes("npm run build:pages"));
});

test("nothing is tracked under public/assets (it is copied into every Pages build)", () => {
  const tracked = execFileSync("git", ["ls-files", "public/assets"], { cwd: root, encoding: "utf8" }).trim();
  assert.equal(tracked, "");
});
