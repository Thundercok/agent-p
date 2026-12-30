import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fill, pickLang, t, tn } from "../src/lib/i18n.ts";
import { VI } from "../src/lib/i18n.vi.ts";

test("Vietnamese browsers get Vietnamese; the reader's pick wins", () => {
  assert.equal(pickLang(null, ["vi-VN", "en-US"]), "vi");
  assert.equal(pickLang(null, ["en-US", "vi"]), "en");
  assert.equal(pickLang(null, ["fr-FR"]), "en");
  assert.equal(pickLang("en", ["vi-VN"]), "en");
  assert.equal(pickLang("vi", ["en-US"]), "vi");
  assert.equal(pickLang(null, undefined), "en");
});

test("slots are filled, unknown slots stay visible", () => {
  assert.equal(fill("Page {n} of {total}", { n: 3, total: 9 }), "Page 3 of 9");
  assert.equal(fill("Hi {who}", {}), "Hi {who}");
  assert.equal(t("Page {n}", { n: 2 }, "en"), "Page 2");
  assert.equal(tn(1, "{n} page", "{n} pages", undefined, "en"), "1 page");
  assert.equal(tn(4, "{n} page", "{n} pages", undefined, "en"), "4 pages");
});

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(name) ? [p] : [];
  });
}

/** Every literal passed to t() or tn() anywhere in src. */
function literalKeys(): { key: string; where: string }[] {
  const out: { key: string; where: string }[] = [];
  const root = new URL("../src", import.meta.url).pathname;
  for (const file of walk(root)) {
    if (file.endsWith("i18n.ts") || file.endsWith("i18n.vi.ts")) continue;
    const src = readFileSync(file, "utf8");
    const call = /\b(t|tn|tk)\(\s*/g;
    let m: RegExpExecArray | null;
    while ((m = call.exec(src))) {
      let i = m.index + m[0].length;
      const args = m[1] === "tn" ? 3 : 1;
      if (m[1] === "tn") {
        // skip the count argument
        let depth = 0;
        for (; i < src.length; i++) {
          const c = src[i];
          if (c === "(") depth++;
          else if (c === ")") depth--;
          else if (c === "," && depth === 0) break;
        }
        i++;
      }
      for (let a = args === 3 ? 1 : 0; a < (args === 3 ? 3 : 1); a++) {
        while (/\s/.test(src[i])) i++;
        const q = src[i];
        if (q !== '"') break;
        let j = i + 1;
        let s = "";
        while (src[j] !== q) {
          if (src[j] === "\\") {
            s += JSON.parse(`"${src[j]}${src[j + 1]}"`);
            j += 2;
          } else s += src[j++];
        }
        const line = src.slice(0, i).split("\n").length;
        out.push({ key: s, where: `${file.slice(root.length + 1)}:${line}` });
        i = j + 1;
        while (/\s/.test(src[i])) i++;
        if (src[i] === ",") i++;
      }
    }
  }
  return out;
}

test("every interface string has a Vietnamese translation with the same slots", () => {
  const keys = literalKeys();
  const missing = keys.filter(({ key }) => !(key in VI)).map(({ key, where }) => `${where}: ${key}`);
  assert.deepEqual(missing, []);
  const slots = (s: string) => (s.match(/\{\w+\}/g) || []).sort().join(",");
  const badSlots = keys
    .filter(({ key }) => key in VI && slots(key) !== slots(VI[key]))
    .map(({ key, where }) => `${where}: ${key} -> ${VI[key]}`);
  assert.deepEqual(badSlots, []);
});

test("no translation is left in English by mistake", () => {
  const same = Object.entries(VI).filter(([en, vi]) => en === vi && /[a-z]{4}/.test(en));
  assert.deepEqual(same.map(([en]) => en), []);
});

test("menu labels and accessible names are not left as bare English text", () => {
  const srcDir = new URL("../src", import.meta.url).pathname;
  const files = readdirSync(srcDir, { recursive: true })
    .map(String)
    .filter((f) => f.endsWith(".tsx"))
    .map((f) => join(srcDir, f));
  const bare = /(aria-label|title|placeholder|alt)="[A-Z][a-z]|label: "[A-Z][a-z]/;
  const hits: string[] = [];
  for (const file of files) {
    readFileSync(file, "utf8").split("\n").forEach((line, i) => {
      if (bare.test(line)) hits.push(`${file.slice(srcDir.length + 1)}:${i + 1}`);
    });
  }
  assert.deepEqual(hits, []);
});

test("switching the language changes the text and is remembered", async () => {
  const { ensureLangLoaded, getLang, setLang } = await import("../src/lib/i18n.ts");
  const start = getLang();
  await ensureLangLoaded("vi");
  setLang("vi");
  assert.equal(getLang(), "vi");
  assert.equal(t("Back"), "Quay lại");
  assert.equal(t("Back to p. {n}", { n: 4 }), VI["Back to p. {n}"].replace("{n}", "4"));
  setLang("en");
  assert.equal(t("Back"), "Back");
  setLang(start);
});
