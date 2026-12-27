import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");

/** Runtime (non-type) relative imports between src files. */
function importGraph(): Map<string, string[]> {
  const files: string[] = [];
  (function walk(d: string) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(e.name)) files.push(p);
    }
  })(path.join(root, "src"));
  const graph = new Map<string, string[]>();
  for (const f of files) {
    const src = fs.readFileSync(f, "utf8");
    const deps: string[] = [];
    for (const m of src.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s+["'](\.[^"']+)["']/gm)) {
      const base = path.resolve(path.dirname(f), m[1]);
      const hit = ["", ".ts", ".tsx"].map((x) => base + x).find((p) => fs.existsSync(p) && fs.statSync(p).isFile());
      if (hit) deps.push(hit);
    }
    graph.set(f, deps);
  }
  return graph;
}

test("src has no runtime import cycles", () => {
  const graph = importGraph();
  const cycles: string[] = [];
  const done = new Set<string>();
  const stack: string[] = [];
  const visit = (n: string) => {
    if (stack.includes(n)) {
      cycles.push(stack.slice(stack.indexOf(n)).concat(n).map((p) => path.relative(root, p)).join(" -> "));
      return;
    }
    if (done.has(n)) return;
    stack.push(n);
    for (const d of graph.get(n) ?? []) visit(d);
    stack.pop();
    done.add(n);
  };
  for (const f of graph.keys()) visit(f);
  assert.deepEqual(cycles, []);
});
