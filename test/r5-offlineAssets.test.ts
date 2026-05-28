import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const swSource = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
const ctx: Record<string, unknown> = { URL };
vm.runInNewContext(`${swSource}\nthis.strategyFor = strategyFor;\nthis.assetUrlsIn = typeof assetUrlsIn === "function" ? assetUrlsIn : null;`, ctx);
const strategyFor = ctx.strategyFor as (path: string, scope: string, nav: boolean) => string;
const assetUrlsIn = ctx.assetUrlsIn as ((html: string, scope: string) => string[]) | null;

test("opening a sample PDF in its own tab does not replace the cached app page", () => {
  assert.equal(strategyFor("/agent-p/mcs.pdf", "/agent-p/", true), "none");
  assert.equal(strategyFor("/agent-p/", "/agent-p/", true), "page");
  assert.equal(strategyFor("/agent-p/index.html", "/agent-p/", true), "page");
});

test("the first visit caches the script and styles the page loads, so offline is not blank", () => {
  assert.ok(assetUrlsIn, "the worker lists the page's own files");
  const html = `<!doctype html><link rel="icon" href="/agent-p/favicon.svg">
    <script type="module" crossorigin src="/agent-p/assets/index-Ab12.js"></script>
    <link rel="stylesheet" href="/agent-p/assets/index-Cd34.css">
    <link rel="modulepreload" href="./assets/pdf-Ef56.js">
    <a href="https://example.com/x.js">x</a><img src="/agent-p/mcs.pdf">`;
  const urls = [...assetUrlsIn!(html, "https://u.github.io/agent-p/")].sort();
  assert.deepEqual(urls, [
    "https://u.github.io/agent-p/assets/index-Ab12.js",
    "https://u.github.io/agent-p/assets/index-Cd34.css",
    "https://u.github.io/agent-p/assets/pdf-Ef56.js",
    "https://u.github.io/agent-p/favicon.svg",
  ]);
});
