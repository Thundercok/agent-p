import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const root = path.resolve(import.meta.dirname, "..");

function loadSw(source: string) {
  const ctx: Record<string, unknown> = {};
  vm.runInNewContext(`${source}\nthis.staleCaches = staleCaches; this.CACHE = CACHE; this.PRECACHE = PRECACHE;`, ctx);
  return ctx as { staleCaches: (keys: string[], current: string) => string[]; CACHE: string; PRECACHE: string[] };
}

test("after a second deploy, activate keeps only the new build's cache", () => {
  const sw = loadSw(fs.readFileSync(path.join(root, "public/sw.js"), "utf8"));
  const keys = ["agentp-app-v2", "agentp-app-1111aaaa2222", "agentp-app-3333bbbb4444", "someone-else"];
  assert.deepEqual(sw.staleCaches(keys, "agentp-app-3333bbbb4444"), ["agentp-app-v2", "agentp-app-1111aaaa2222"]);
});

const built = path.join(root, "dist/sw.js");
test(
  "the built service worker carries this build's cache name and pre-caches pdf.js and its worker",
  { skip: !fs.existsSync(built) && "run `vite build` first" },
  () => {
    const sw = loadSw(fs.readFileSync(built, "utf8"));
    assert.match(sw.CACHE, /^agentp-app-[0-9a-f]{12}$/);
    assert.ok(sw.PRECACHE.some((f) => /^assets\/pdf-[\w-]+\.js$/.test(f)), sw.PRECACHE.join(","));
    assert.ok(sw.PRECACHE.some((f) => /^assets\/pdf\.worker/.test(f)), sw.PRECACHE.join(","));
    for (const f of sw.PRECACHE) assert.ok(fs.existsSync(path.join(root, "dist", f)), f);
  }
);
