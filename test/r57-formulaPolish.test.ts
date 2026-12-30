import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { tidyFormulaLatex } from "../src/lib/formulaOcr";
import { renderFormula } from "../src/lib/formulaPreview";
import {
  buildStudyCsv,
  buildStudyMarkdown,
  buildStudyPdf,
  buildStudyPlainText,
} from "../src/lib/studyExporter";
import { SnipFormulaBar } from "../src/components/SnipFormulaBar";
import { getLang, setLang } from "../src/lib/i18n";
import type { SavedSnip, StoredPdfMeta } from "../src/types";
import { page } from "./helpers";

const { formulas } = JSON.parse(
  fs.readFileSync(new URL("fixtures/formulas.json", import.meta.url), "utf8")
) as {
  formulas: { name: string; read: string; expected: string }[];
};

/** Extract the MathML annotation/body without the raw TeX annotation (which reflects spacing). */
function stripTexAnnotation(html: string): string {
  return html.replace(/<annotation encoding="application\/x-tex">[\s\S]*?<\/annotation>/g, "");
}

test("tidyFormulaLatex removes extra model spaces while keeping required TeX spaces", () => {
  assert.equal(tidyFormulaLatex("f ( x , y ) = 3 x ^ { 2 }"), "f(x,y)=3x^{2}");
  assert.equal(
    tidyFormulaLatex("\\nabla f ( x , y ) = [ \\frac { \\partial f ( x , y ) } { \\partial x } , \\frac { \\partial f ( x , y ) } { \\partial y } ] = [ 6 y x , 3 x ^ { 2 } ]"),
    "\\nabla f(x,y)=[\\frac{\\partial f(x,y)}{\\partial x},\\frac{\\partial f(x,y)}{\\partial y}]=[6yx,3x^{2}]"
  );
  assert.equal(tidyFormulaLatex("\\partial x + \\partial y"), "\\partial x+\\partial y");
  assert.equal(tidyFormulaLatex("\\hat { y } = ( x + \\Delta x )"), "\\hat{y}=(x+\\Delta x)");
  assert.equal(tidyFormulaLatex("2 \\times 1 = 2"), "2\\times 1=2");
  assert.equal(tidyFormulaLatex("\\text{for a , b ( x )}"), "\\text{for a , b ( x )}");
  assert.equal(tidyFormulaLatex("f ( x ) \\text { if x > 0 } , y"), "f(x)\\text{ if x > 0 },y");
  assert.equal(tidyFormulaLatex("\\text{ nested { a , b } } + ( c )"), "\\text{ nested { a , b } }+(c)");
  assert.equal(tidyFormulaLatex("a\\ b + c"), "a\\ b+c");
  assert.equal(tidyFormulaLatex("a \\\\ [1ex] b"), "a\\\\ [1ex]b");
  assert.equal(tidyFormulaLatex("   "), "");
});

test("tidyFormulaLatex handles all 16 sample reads and KaTeX draws them identically", async () => {
  assert.equal(formulas.length, 16);
  for (const { name, read } of formulas) {
    const clean = tidyFormulaLatex(read);
    assert.ok(!clean.includes("( "), `${name}: space after (`);
    assert.ok(!clean.includes(" )"), `${name}: space before )`);
    assert.ok(!clean.includes(" ,"), `${name}: space before ,`);
    assert.ok(!clean.includes("{ "), `${name}: space after {`);
    assert.ok(!clean.includes(" }"), `${name}: space before }`);
    assert.ok(!clean.includes(" ^"), `${name}: space before ^`);
    assert.ok(!clean.includes(" _"), `${name}: space before _`);
    if (read.includes("\\partial x")) assert.ok(clean.includes("\\partial x"), `${name}: lost space in \\partial x`);
    if (read.includes("\\Delta x")) assert.ok(clean.includes("\\Delta x"), `${name}: lost space in \\Delta x`);

    const beforeHtml = await renderFormula(read);
    const afterHtml = await renderFormula(clean);
    assert.ok(beforeHtml && afterHtml, `${name}: KaTeX failed to render`);
    assert.equal(stripTexAnnotation(afterHtml), stripTexAnnotation(beforeHtml), `${name}: KaTeX output changed`);
  }
});

function metaWithSnips(snips: SavedSnip[]): StoredPdfMeta {
  return {
    id: "doc-1",
    fileName: "calculus.pdf",
    fileSize: 1000,
    pageCount: 10,
    lastPage: 1,
    lastOpened: 1,
    pinnedPages: [],
    highlights: [],
    notes: [],
    snips,
  } as unknown as StoredPdfMeta;
}

const baseOpts = {
  includePinned: true,
  includeHighlights: true,
  includeNotes: true,
  includePageExcerpts: false,
};

test("study exports include formula snips with label, page number, and $$...$$ in Markdown", () => {
  const snips: SavedSnip[] = [
    {
      id: "s1",
      page: 6,
      label: "Gradient formula",
      dataUrl: "data:image/webp;base64,AA==",
      width: 200,
      height: 50,
      createdAt: 10,
      latex: "\\nabla f(x,y)=[6yx,3x^{2}]",
    },
    {
      id: "s2",
      page: 2,
      label: "Diagram without LaTeX",
      dataUrl: "data:image/webp;base64,AA==",
      width: 200,
      height: 100,
      createdAt: 20,
    },
  ];
  const meta = metaWithSnips(snips);

  const md = buildStudyMarkdown(meta, [], [page(6, "Gradient")], [], baseOpts);
  assert.match(md, /1 formula/);
  assert.match(md, /### Page 6/);
  assert.match(md, /Gradient formula/);
  assert.match(md, /\$\$\n\\nabla f\(x,y\)=\[6yx,3x\^\{2\}\]\n\$\$/);
  assert.doesNotMatch(md, /Diagram without LaTeX/);

  const txt = buildStudyPlainText(meta, [], [page(6, "Gradient")], [], baseOpts);
  assert.match(txt, /\[Page 6\]/);
  assert.match(txt, /Gradient formula/);
  assert.match(txt, /\\nabla f\(x,y\)=\[6yx,3x\^\{2\}\]/);

  // Respects includeSnips: false and page range
  const excluded = buildStudyMarkdown(meta, [], [], [], { ...baseOpts, includeSnips: false });
  assert.doesNotMatch(excluded, /Gradient formula/);
  const outOfRange = buildStudyMarkdown(meta, [], [], [], { ...baseOpts, pageFrom: 1, pageTo: 5 });
  assert.doesNotMatch(outOfRange, /Gradient formula/);
});

test("CSV export neutralizes formula-leading snip LaTeX and Vietnamese Markdown translates formula labels", async () => {
  const snips: SavedSnip[] = [
    {
      id: "s1",
      page: 8,
      label: "Identity",
      dataUrl: "data:image/webp;base64,AA==",
      width: 100,
      height: 60,
      createdAt: 10,
      latex: "=\\begin{bmatrix}1&0\\\\0&1\\end{bmatrix}",
    },
  ];
  const meta = metaWithSnips(snips);
  const csv = buildStudyCsv(meta, [], [], [], baseOpts);
  assert.match(csv, /'=\\begin\{bmatrix\}/);

  const { ensureLangLoaded } = await import("../src/lib/i18n");
  await ensureLangLoaded("vi");
  const start = getLang();
  setLang("vi");
  try {
    const md = buildStudyMarkdown(meta, [], [], [], baseOpts);
    assert.match(md, /1 công thức/);
    assert.match(md, /Trang 8/);
    assert.match(md, /Identity/);
    assert.match(md, /\$\$\n=\\begin\{bmatrix\}1&0\\\\0&1\\end\{bmatrix\}\n\$\$/);
  } finally {
    setLang(start);
  }
});

test("SnipFormulaBar offers manual Edit when LaTeX is present and onEditLatex is provided", () => {
  const withEdit = renderToStaticMarkup(
    createElement(SnipFormulaBar, {
      latex: "x^{2}",
      job: null,
      disabled: false,
      onStart: () => {},
      onAccept: () => {},
      onCancel: () => {},
      onEditLatex: () => {},
    })
  );
  assert.match(withEdit, /Edit/);
  assert.match(withEdit, /Copy LaTeX/);

  const noLatex = renderToStaticMarkup(
    createElement(SnipFormulaBar, {
      latex: undefined,
      job: null,
      disabled: false,
      onStart: () => {},
      onAccept: () => {},
      onCancel: () => {},
      onEditLatex: () => {},
    })
  );
  assert.doesNotMatch(noLatex, />Edit</);
});

test("buildStudyPdf includes snip formulas without throwing", async () => {
  const { jsPDF } = await import("jspdf");
  const meta = metaWithSnips([
    {
      id: "s1",
      page: 3,
      label: "Energy",
      dataUrl: "data:image/webp;base64,AA==",
      width: 100,
      height: 30,
      createdAt: 1,
      latex: "E=mc^{2}",
    },
  ]);
  const doc = buildStudyPdf(jsPDF, null, meta, [], [], [], baseOpts);
  assert.ok(doc.getNumberOfPages() >= 1);
  const out = doc.output("arraybuffer");
  assert.ok(out.byteLength > 0);
});
