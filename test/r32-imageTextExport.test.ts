import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildFullText,
  IMAGE_TEXT_LABEL,
  OcrUnavailableError,
  type ImageOcr,
  type PageRead,
} from "../src/lib/fullTextExport";
import { findImageRegions, mergeTouching, type PdfOpCodes } from "../src/lib/imageRegions";
import { dropKnownLines, imageTextBlock, pageHasRealText, pictureText, MIN_WORD_CONFIDENCE, type OcrWord } from "../src/lib/imageText";
import { LocalOcrClient, pageHasRenderableImageContent } from "../src/lib/ocrEngine";
import { pickOcrLang } from "../src/lib/aiText";
import type { IndexedPage } from "../src/types";

// ---- regions from the operator list -------------------------------------------------------

const OPS: PdfOpCodes = {
  save: 10,
  restore: 11,
  transform: 12,
  paintFormXObjectBegin: 20,
  paintFormXObjectEnd: 21,
  paintImageXObject: 30,
  paintInlineImageXObject: 31,
  paintImageMaskXObject: 32,
};
const PAGE = { x0: 0, y0: 0, x1: 612, y1: 792 }; // 484,704 pt2; 3% is 14,541 pt2

function ops(list: Array<[number, unknown?]>) {
  return { fnArray: list.map((o) => o[0]), argsArray: list.map((o) => o[1] ?? null) };
}
const place = (w: number, h: number, x: number, y: number): Array<[number, unknown?]> => [
  [OPS.save],
  [OPS.transform, [w, 0, 0, h, x, y]],
  [OPS.paintImageXObject, ["img", 1, 1]],
  [OPS.restore],
];

test("a picture of at least 3% of the page becomes a region, a smaller one does not", () => {
  const big = findImageRegions(ops(place(200, 100, 50, 60)), OPS, PAGE);
  assert.deepEqual(big, [{ x0: 50, y0: 60, x1: 250, y1: 160 }]);
  assert.deepEqual(findImageRegions(ops(place(100, 100, 50, 60)), OPS, PAGE), []);
});

test("save, restore and nested transforms decide where the picture lands", () => {
  const list = ops([
    [OPS.save],
    [OPS.transform, [1, 0, 0, 1, 50, 50]],
    [OPS.save],
    [OPS.transform, [200, 0, 0, 100, 10, 20]],
    [OPS.paintImageXObject, ["a", 1, 1]],
    [OPS.restore],
    [OPS.restore],
    // back to the identity matrix: a 1 x 1 pt picture, far too small
    [OPS.paintImageXObject, ["b", 1, 1]],
  ]);
  assert.deepEqual(findImageRegions(list, OPS, PAGE), [{ x0: 60, y0: 70, x1: 260, y1: 170 }]);
});

test("a picture inside a form XObject uses the form's matrix", () => {
  const list = ops([
    [OPS.paintFormXObjectBegin, [[1, 0, 0, 1, 100, 100], [0, 0, 500, 500]]],
    [OPS.transform, [200, 0, 0, 100, 0, 0]],
    [OPS.paintImageXObject, ["f", 1, 1]],
    [OPS.paintFormXObjectEnd],
    [OPS.paintImageXObject, ["after", 1, 1]],
  ]);
  assert.deepEqual(findImageRegions(list, OPS, PAGE), [{ x0: 100, y0: 100, x1: 300, y1: 200 }]);
});

test("a rotated picture is boxed by its four corners; inline images and masks count too", () => {
  const rotated = ops([
    [OPS.transform, [0, 200, -100, 0, 300, 100]],
    [OPS.paintInlineImageXObject, [{}]],
  ]);
  assert.deepEqual(findImageRegions(rotated, OPS, PAGE), [{ x0: 200, y0: 100, x1: 300, y1: 300 }]);
  const mask = ops([[OPS.transform, [200, 0, 0, 100, 0, 0]], [OPS.paintImageMaskXObject, [{}]]]);
  assert.equal(findImageRegions(mask, OPS, PAGE).length, 1);
});

test("a picture that hangs off the page is cut to the page", () => {
  const [r] = findImageRegions(ops(place(400, 400, 400, 600)), OPS, PAGE);
  assert.deepEqual(r, { x0: 400, y0: 600, x1: 612, y1: 792 });
});

test("tiles of one picture are merged, then the 3% rule applies to the whole", () => {
  // four 100 x 100 tiles of 2% each, touching: together 8%
  const tiles = [...place(100, 100, 50, 50), ...place(100, 100, 150, 50), ...place(100, 100, 50, 150), ...place(100, 100, 150, 150)];
  assert.deepEqual(findImageRegions(ops(tiles), OPS, PAGE), [{ x0: 50, y0: 50, x1: 250, y1: 250 }]);
  // a hairline gap between tiles (rounding) still joins them; a real gap does not
  assert.equal(mergeTouching([{ x0: 0, y0: 0, x1: 100, y1: 100 }, { x0: 100.4, y0: 0, x1: 200, y1: 100 }]).length, 1);
  assert.equal(mergeTouching([{ x0: 0, y0: 0, x1: 100, y1: 100 }, { x0: 120, y0: 0, x1: 220, y1: 100 }]).length, 2);
  // chains: a joins b, b joins c
  assert.equal(
    mergeTouching([
      { x0: 0, y0: 0, x1: 10, y1: 10 },
      { x0: 20, y0: 0, x1: 30, y1: 10 },
      { x0: 10, y0: 0, x1: 20, y1: 10 },
    ]).length,
    1
  );
});

test("a page with thousands of small pictures is handled without choking", () => {
  const many: Array<[number, unknown?]> = [];
  for (let i = 0; i < 4000; i++) many.push(...place(2, 2, (i % 100) * 6, Math.floor(i / 100) * 6));
  const t0 = Date.now();
  assert.deepEqual(findImageRegions(ops(many), OPS, PAGE), []);
  assert.ok(Date.now() - t0 < 2000);
});

// ---- which words are kept -------------------------------------------------------------------

const w = (text: string, confidence: number): OcrWord => ({ text, confidence });

test("low-confidence words are dropped and the rest keep their lines", () => {
  const out = imageTextBlock([
    [w("Total", 91), w("revenue", 88), w("l|", MIN_WORD_CONFIDENCE - 1), w("by", 90)],
    [w("region", 95), w("and", 93), w("quarter", 92)],
  ]);
  assert.equal(out, "Total revenue by\nregion and quarter");
});

test("a drawing that gives only noise adds nothing", () => {
  assert.equal(imageTextBlock([[w("|", 30), w("~", 22), w("lI", 41)], [w("—", 80), w("°", 75)]]), "");
  assert.equal(imageTextBlock([]), "");
});

test("a few stray letters are too little to keep", () => {
  assert.equal(imageTextBlock([[w("x", 90)], [w("y", 92)]]), "");
  assert.equal(imageTextBlock([[w("Fig", 90), w("3", 90)]]), "");
});

// ---- the engine call that returns words -----------------------------------------------------

test("recognizeLines asks the worker for blocks and returns words by line", async () => {
  const calls: unknown[][] = [];
  const client = new LocalOcrClient({
    idleUnloadMs: 0,
    createWorkerFn: async () => ({
      recognize: async (...args: unknown[]) => {
        calls.push(args);
        return {
          data: {
            text: "ignored",
            blocks: [
              {
                paragraphs: [
                  {
                    lines: [
                      { words: [{ text: "Hello", confidence: 91 }, { text: "world", confidence: 40 }] },
                      { words: [{ text: "again", confidence: 88 }] },
                    ],
                  },
                ],
              },
            ],
          },
        };
      },
      terminate: async () => undefined,
    }),
  });
  const lines = await client.recognizeLines({} as unknown as HTMLCanvasElement, "eng");
  assert.deepEqual(lines, [
    [w("Hello", 91), w("world", 40)],
    [w("again", 88)],
  ]);
  assert.deepEqual(calls[0][2], { blocks: true });
  client.dispose();
});

// ---- the export -----------------------------------------------------------------------------

const reader =
  (pages: Record<number, PageRead>) =>
  async (n: number): Promise<PageRead> =>
    pages[n] ?? { lines: [], rotated: [] };

const idx = (page: number, text: string, ocrExtracted = false) =>
  ({ page, text, ocrExtracted, extracted: true }) as unknown as IndexedPage;
const LONG = "This page has a real text layer with plenty of words on it.";

function fakeOcr(over: Partial<ImageOcr> = {}) {
  const log = { scanned: [] as number[], images: [] as number[] };
  const ocr: ImageOcr = {
    readScanned: async (n) => (log.scanned.push(n), `scan ${n}`),
    readImages: async (n) => (log.images.push(n), ""),
    ...over,
  };
  return { ocr, log };
}

test("without OCR a scan page stays empty and nothing is read from images", async () => {
  const { text } = await buildFullText({
    pageCount: 2,
    indexedPages: [idx(1, ""), idx(2, LONG)],
    read: reader({ 2: { lines: [LONG], rotated: [] } }),
  });
  assert.match(text, /===== Page 1 =====\n\[No text found on this page\]/);
  assert.ok(!text.includes(IMAGE_TEXT_LABEL));
});

test("with OCR every scan page is read whole, with no page limit", async () => {
  const pages = Array.from({ length: 150 }, (_, i) => idx(i + 1, ""));
  const { ocr, log } = fakeOcr();
  const { text } = await buildFullText({
    pageCount: 150,
    indexedPages: pages,
    read: reader({}),
    ocr,
  });
  assert.equal(log.scanned.length, 150);
  assert.deepEqual(log.images, []);
  assert.match(text, /===== Page 150 =====\nscan 150/);
  assert.match(text, /===== Page 1 =====\nscan 1\n/);
});

test("OCR text already in the index is reused, not read again", async () => {
  const { ocr, log } = fakeOcr();
  const { text } = await buildFullText({
    pageCount: 1,
    indexedPages: [idx(1, "from the index", true)],
    read: reader({}),
    ocr,
  });
  assert.match(text, /===== Page 1 =====\nfrom the index/);
  assert.deepEqual(log.scanned, []);
  assert.deepEqual(log.images, []);
});

test("a page with text only has its pictures read, and the block ends the page", async () => {
  const { ocr, log } = fakeOcr({
    readImages: async (n) => (n === 1 ? "Total revenue by region" : ""),
  });
  const { text } = await buildFullText({
    pageCount: 2,
    indexedPages: [idx(1, LONG), idx(2, LONG)],
    read: reader({
      1: { lines: [LONG], rotated: ["arXiv:2301.00001"] },
      2: { lines: [LONG], rotated: [] },
    }),
    ocr,
  });
  assert.deepEqual(log.scanned, []);
  const page1 = text.slice(text.indexOf("===== Page 1"), text.indexOf("===== Page 2"));
  assert.match(page1, /\[Rotated text\]\narXiv:2301\.00001\n\n\[Text in image, read by OCR\]\nTotal revenue by region\s*$/);
  // no text from pictures on page 2, so no block there
  assert.ok(!text.slice(text.indexOf("===== Page 2")).includes(IMAGE_TEXT_LABEL));
});

test("progress reports the OCR pass apart from the text pass", async () => {
  const seen: string[] = [];
  const { ocr } = fakeOcr();
  await buildFullText({
    pageCount: 2,
    indexedPages: [idx(1, LONG), idx(2, "")],
    read: reader({ 1: { lines: [LONG], rotated: [] } }),
    ocr,
    onProgress: (d, total, phase) => seen.push(`${phase}:${d}/${total}`),
  });
  assert.ok(seen.includes("text:2/2"));
  assert.ok(seen.includes("ocr:2/2"));
});

test("when OCR cannot run the text is still returned and the result says images were not read", async () => {
  let calls = 0;
  const { ocr } = fakeOcr({
    readScanned: async () => {
      calls++;
      throw new OcrUnavailableError("offline");
    },
    readImages: async () => {
      calls++;
      return "never";
    },
  });
  const { text, ocrUnavailable, ocrFailedPages } = await buildFullText({
    pageCount: 3,
    indexedPages: [idx(1, ""), idx(2, LONG), idx(3, LONG)],
    read: reader({ 2: { lines: [LONG], rotated: [] }, 3: { lines: [LONG], rotated: [] } }),
    ocr,
  });
  assert.equal(ocrUnavailable, true);
  assert.equal(calls, 1, "stops asking once the engine is known to be unavailable");
  assert.deepEqual(ocrFailedPages, []);
  assert.match(text, /===== Page 2 =====\nThis page has a real text layer/);
  assert.ok(!text.includes(IMAGE_TEXT_LABEL));
});

test("one page that fails in OCR is listed and the others carry on", async () => {
  const { ocr } = fakeOcr({
    readImages: async (n) => {
      if (n === 2) throw new Error("canvas too large");
      return `pic ${n}`;
    },
  });
  const { text, ocrFailedPages, ocrUnavailable, failedPages } = await buildFullText({
    pageCount: 3,
    indexedPages: [idx(1, LONG), idx(2, LONG), idx(3, LONG)],
    read: reader({ 1: { lines: [LONG], rotated: [] }, 2: { lines: [LONG], rotated: [] }, 3: { lines: [LONG], rotated: [] } }),
    ocr,
  });
  assert.deepEqual(ocrFailedPages, [2]);
  assert.deepEqual(failedPages, []);
  assert.equal(ocrUnavailable, false);
  assert.match(text, /pic 1/);
  assert.match(text, /pic 3/);
});

test("aborting stops the OCR pass and rejects", async () => {
  const ctl = new AbortController();
  const asked: number[] = [];
  const { ocr } = fakeOcr({
    signal: ctl.signal,
    readScanned: async (n) => {
      asked.push(n);
      ctl.abort();
      return "x";
    },
  });
  await assert.rejects(
    buildFullText({
      pageCount: 5,
      indexedPages: [1, 2, 3, 4, 5].map((n) => idx(n, "")),
      read: reader({}),
      ocr,
    }),
    (err: Error) => err.name === "AbortError"
  );
  assert.deepEqual(asked, [1]);
});

// ---- bug 1: a one-picture scan is not blank -------------------------------------------------

const fakePdf = (fnArray: number[]) =>
  ({
    getPage: async () => ({ getOperatorList: async () => ({ fnArray, argsArray: fnArray.map(() => null) }) }),
  }) as never;

test("a page with a single image paint operator counts as content", async () => {
  assert.equal(await pageHasRenderableImageContent(fakePdf([OPS.save, OPS.transform, OPS.paintImageXObject, OPS.restore]), 1, OPS), true);
  assert.equal(await pageHasRenderableImageContent(fakePdf([OPS.transform, OPS.paintInlineImageXObject]), 1, OPS), true);
  assert.equal(await pageHasRenderableImageContent(fakePdf([OPS.paintImageMaskXObject]), 1, OPS), true);
});

test("a page with a few non-image operators is still blank", async () => {
  assert.equal(await pageHasRenderableImageContent(fakePdf([OPS.save, OPS.transform, OPS.restore]), 1, OPS), false);
});

// ---- bug 2: no text twice -------------------------------------------------------------------

const PAGE_TEXT = "Quarterly Revenue by Région: Total revenue grew 12% in the third quarter.";

test("OCR lines the page text already holds are dropped, accents, case and punctuation aside", () => {
  assert.deepEqual(
    dropKnownLines(["TOTAL REVENUE grew 12 in the third quarter", "Quarterly revenue by region", "Net margin 4.5 percent"], PAGE_TEXT),
    ["Net margin 4.5 percent"]
  );
});

test("a line whose words are scattered far apart in the page text is kept", () => {
  const far = `${"alpha ".repeat(1)}${"filler ".repeat(60)}beta ${"filler ".repeat(60)}gamma`;
  assert.deepEqual(dropKnownLines(["alpha beta gamma"], far), ["alpha beta gamma"]);
});

test("new lines are kept when the page has no text", () => {
  assert.deepEqual(dropKnownLines(["Hello there world"], ""), ["Hello there world"]);
});

const pic = (...lines: string[]): OcrWord[][] => lines.map((l) => l.split(" ").map((x) => w(x, 90)));
const PROSE = "Max engineers reached 38.2 in March and 87.1 by the end of the year, as the report says.";

test("a chart whose few numbers also appear in the prose keeps all its labels", () => {
  const chart = pic("Max engineers", "38.2", "87.1", "Year to date results");
  assert.equal(pictureText([chart], PROSE), "Max engineers\n38.2\n87.1\nYear to date results");
});

test("a searchable scan adds nothing", () => {
  const scan = pic("Quarterly Revenue by Region", "Total revenue grew 12% in the third quarter");
  assert.equal(pictureText([scan], PAGE_TEXT), "");
});

test("a slide background with one new line keeps only that line", () => {
  const bg = pic(
    "Quarterly Revenue by Region",
    "Total revenue grew 12% in the third quarter",
    "Brand new caption here"
  );
  assert.equal(pictureText([bg], PAGE_TEXT), "Brand new caption here");
});

test("each picture is judged alone: a chart beside a background is kept, the background is not", () => {
  const bg = pic("Quarterly Revenue by Region", "Total revenue grew 12% in the third quarter");
  const chart = pic("Max engineers", "38.2", "87.1", "Year to date results");
  const text = `${PAGE_TEXT} ${PROSE}`;
  assert.equal(pictureText([bg, chart], text), "Max engineers\n38.2\n87.1\nYear to date results");
});

test("the export hands the page text to the reader and uses what comes back as it is", async () => {
  let given = "";
  const { text } = await buildFullText({
    pageCount: 1,
    indexedPages: [idx(1, PROSE)],
    read: reader({ 1: { lines: [PROSE, LONG], rotated: [] } }),
    ocr: fakeOcr({
      readImages: async (_n, pageText) => {
        given = pageText;
        return "38.2\n87.1\nMax engineers";
      },
    }).ocr,
  });
  assert.ok(given.includes("38.2") && given.includes("real text layer"));
  assert.match(text, /\[Text in image, read by OCR\]\n38\.2\n87\.1\nMax engineers\s*$/);
});

// ---- bug 3: "scanned" comes from the lines just read ---------------------------------------

test("empty index placeholders do not make a page with real text look scanned", async () => {
  const { ocr, log } = fakeOcr({ readScanned: async () => "WRONG ocr text" });
  const { text } = await buildFullText({
    pageCount: 2,
    indexedPages: [idx(1, ""), undefined as unknown as IndexedPage],
    read: reader({ 1: { lines: [LONG], rotated: [] }, 2: { lines: [LONG], rotated: [] } }),
    ocr,
  });
  assert.deepEqual(log.scanned, []);
  assert.deepEqual(log.images, [1, 2]);
  assert.ok(!text.includes("WRONG"));
  assert.match(text, /===== Page 1 =====\nThis page has a real text layer/);
});

test("a page whose index has text but whose PDF has none is still read whole", async () => {
  const { ocr, log } = fakeOcr();
  const { text } = await buildFullText({
    pageCount: 1,
    indexedPages: [idx(1, LONG)],
    read: reader({ 1: { lines: [], rotated: [] } }),
    ocr,
  });
  assert.deepEqual(log.scanned, [1]);
  assert.match(text, /scan 1/);
});

// ---- bug 4: sparse mode for pictures, language from the document ----------------------------

test("a picture is read in sparse mode and the mode is set back, even when reading fails", async () => {
  const events: string[] = [];
  let fail = false;
  const client = new LocalOcrClient({
    idleUnloadMs: 0,
    createWorkerFn: async () =>
      ({
        setParameters: async (p: Record<string, string>) => void events.push(`psm${p.tessedit_pageseg_mode}`),
        recognize: async () => {
          events.push("read");
          if (fail) throw new Error("boom");
          return { data: { blocks: [] } };
        },
        terminate: async () => undefined,
      }) as never,
  });
  const canvas = {} as unknown as HTMLCanvasElement;
  await client.recognizeLines(canvas, "eng", { sparse: true });
  assert.deepEqual(events, ["psm11", "read", "psm3"]);
  events.length = 0;
  fail = true;
  await assert.rejects(client.recognizeLines(canvas, "eng", { sparse: true }));
  assert.deepEqual(events, ["psm11", "read", "psm3"]);
  events.length = 0;
  fail = false;
  await client.recognizeLines(canvas, "eng");
  assert.deepEqual(events, ["read"]);
  client.dispose();
});

test("the OCR language follows the document text, and the interface only when there is none", () => {
  const vi = { text: "Đây là một đoạn văn tiếng Việt có đủ chữ cái để nhận biết ngôn ngữ của tài liệu." };
  const en = { text: "This is an English paragraph with enough letters to judge the language of it." };
  assert.equal(pickOcrLang([en, en], "vi"), "eng");
  assert.equal(pickOcrLang([vi, vi], "en"), "eng+vie");
  assert.equal(pickOcrLang([{ text: "" }, undefined], "vi"), "eng+vie");
  assert.equal(pickOcrLang([{ text: "12" }], "en"), "eng");
});

// ---- whole-page OCR quality ---------------------------------------------------------------

function pageClient(text: string, words: Array<[string, number]> | undefined) {
  const g = globalThis as unknown as { document?: unknown };
  const prev = g.document;
  g.document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ({
        fillRect() {},
        getImageData: () => {
          throw new Error("no pixels in tests");
        },
      }),
    }),
  };
  const pdf = {
    getPage: async () => ({
      getViewport: () => ({ width: 600, height: 800 }),
      render: () => ({ promise: Promise.resolve() }),
      getOperatorList: async () => ({}),
    }),
  };
  const client = new LocalOcrClient({
    idleUnloadMs: 0,
    createWorkerFn: async () =>
      ({
        recognize: async () => ({
          data: {
            text,
            blocks: words
              ? [{ paragraphs: [{ lines: [{ words: words.map(([t, c]) => ({ text: t, confidence: c })) }] }] }]
              : undefined,
          },
        }),
        terminate: async () => undefined,
      }) as never,
  });
  const run = () => client.recognizePage(pdf as never, 1, "eng");
  return {
    run,
    done: () => {
      client.dispose();
      g.document = prev;
    },
  };
}

test("a drawing's junk gives no page text", async () => {
  const junk: Array<[string, number]> = [["LS", 35], ["-~”", 20], [">", 15], ["a", 40], ["a“", 30]];
  const { run, done } = pageClient("LS -~” > a a“ ~~ ::", junk);
  assert.equal(await run(), null);
  assert.equal(pageHasRealText([junk.map(([t, c]) => w(t, c))]), false);
  done();
});

test("a real scan keeps all its words, uncertain ones too", async () => {
  const words: Array<[string, number]> = [
    ["The", 92], ["committee", 90], ["reviewed", 88], ["the", 91], ["annual", 87], ["budget", 85],
    ["carefuly", 41], ["and", 93], ["approved", 89], ["it", 90], ["wlth", 35], ["changes", 80],
  ];
  const { run, done } = pageClient(words.map(([t]) => t).join(" "), words);
  const page = await run();
  assert.ok(page && page.text.includes("carefuly") && page.text.includes("wlth"));
  done();
});

test("a short title page stays", async () => {
  const { run, done } = pageClient("UNIVERSAL DECLARATION", [["UNIVERSAL", 94], ["DECLARATION", 92]]);
  const page = await run();
  assert.ok(page && page.text.includes("UNIVERSAL DECLARATION"));
  done();
});

test("without word data the plain text is used as before", async () => {
  const { run, done } = pageClient("Plain text from an engine without words.", undefined);
  const page = await run();
  assert.ok(page && page.text.includes("Plain text"));
  done();
});
