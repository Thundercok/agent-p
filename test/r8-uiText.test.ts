import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const srcDir = new URL("../src", import.meta.url).pathname;
const tsx = readdirSync(srcDir, { recursive: true })
  .map(String)
  .filter((f) => f.endsWith(".tsx"))
  .map((f) => ({ name: f, text: readFileSync(join(srcDir, f), "utf8") }));

// The author's name is the one English-looking text meant to stay as it is.
const KEEP = new Set(["Huynh Nhat Huy"]);

test("no English sentence sits as bare JSX text, even across lines", () => {
  const hits: string[] = [];
  for (const { name, text } of tsx) {
    for (const m of text.matchAll(/>([^<>{}]*[A-Za-z]{3,}[^<>{}]*)</g)) {
      const words = m[1].split(/\s+/).filter(Boolean).join(" ");
      if (!words || /[=;()|]|=>|&&|\bnew \w+$/.test(words) || KEEP.has(words)) continue;
      hits.push(`${name}:${text.slice(0, m.index).split("\n").length}: ${words.slice(0, 60)}`);
    }
  }
  assert.deepEqual(hits, []);
});

test("no English words are built into template strings shown to the reader", () => {
  const hits: string[] = [];
  for (const { name, text } of tsx) {
    for (const m of text.matchAll(/`([^`]*)`/g)) {
      let body = m[1];
      while (/\{[^{}]*\}/.test(body)) body = body.replace(/\$?\{[^{}]*\}/g, " ");
      if (/\b(page|pages|matching|read so far|Searching)\b/.test(body) && !/className|key=|[-:]\w+-/.test(body)) {
        hits.push(`${name}:${text.slice(0, m.index).split("\n").length}`);
      }
    }
  }
  assert.deepEqual(hits, []);
});
