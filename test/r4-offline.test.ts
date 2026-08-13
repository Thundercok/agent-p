import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { initialDarkMode } from "../src/lib/theme";

const swSource = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
const ctx: Record<string, unknown> = {};
vm.runInNewContext(`${swSource}\nthis.strategyFor = strategyFor;`, ctx);
const strategyFor = ctx.strategyFor as (path: string, scope: string, nav: boolean) => string;

test("offline support keeps the app page and its fixed files, nothing else", () => {
  assert.equal(strategyFor("/agent-p/", "/agent-p/", true), "page");
  assert.equal(strategyFor("/agent-p/assets/index-abc.js", "/agent-p/", false), "asset");
  assert.equal(strategyFor("/agent-p/models/potion-base-2M/model.bin", "/agent-p/", false), "asset");
  assert.equal(strategyFor("/agent-p/fonts/DejaVuSans.ttf", "/agent-p/", false), "asset");
  assert.equal(strategyFor("/agent-p/mcs.pdf", "/agent-p/", false), "none", "big PDFs are not copied into the cache");
  assert.equal(strategyFor("/other/assets/x.js", "/agent-p/", false), "none");
});

test("the theme follows the system until the reader picks one", () => {
  assert.equal(initialDarkMode(null, true), true);
  assert.equal(initialDarkMode(null, false), false);
  assert.equal(initialDarkMode("light", true), false);
  assert.equal(initialDarkMode("dark", false), true);
});

test("the page loads no fonts from Google and has an icon", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.doesNotMatch(html, /fonts\.googleapis|fonts\.gstatic/);
  assert.match(html, /rel="icon"/);
});
