import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { renderFormula } from "../src/lib/formulaPreview";

const { formulas } = JSON.parse(fs.readFileSync(new URL("fixtures/formulas.json", import.meta.url), "utf8")) as {
  formulas: { name: string; read: string; expected: string }[];
};

test("draws every sample formula, both as read by the model and as printed", async () => {
  assert.equal(formulas.length, 16);
  for (const { name, read, expected } of formulas) {
    assert.match((await renderFormula(read)) ?? "", /class="katex"/, `${name}: read`);
    assert.match((await renderFormula(expected)) ?? "", /class="katex"/, `${name}: expected`);
  }
});

test("broken or empty LaTeX gives no drawing instead of an error", async () => {
  for (const bad of ["\\frac{1}{", "\\begin{matrix} a & b", "\\notacommand x", "", "   "]) {
    assert.equal(await renderFormula(bad), null, bad);
  }
});

test("LaTeX cannot add links, images or markup to the page", async () => {
  for (const bad of ["\\href{https://example.com}{x}", "\\includegraphics{https://example.com/a.png}", "\\htmlClass{a}{x}"]) {
    assert.doesNotMatch((await renderFormula(bad)) ?? "", /<a |<img|class="[^"]*\ba\b/, bad);
  }
  assert.doesNotMatch((await renderFormula("\\text{<img src=x onerror=1>}")) ?? "", /<img/);
});

test("a formula that expands without end is given up on", async () => {
  assert.equal(await renderFormula("\\def\\a{\\a\\a}\\a"), null);
});
