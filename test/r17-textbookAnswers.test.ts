import test from "node:test";
import assert from "node:assert/strict";
import {
  detectExerciseAnswerQuery,
  findAnswerKeyPageRange,
  isPageJumpQuery,
  locatePagesLocally,
} from "../src/lib/localPageLocator";
import { resolvePageInput } from "../src/lib/pageInput";
import { buildLiveSearchPreview, buildPriorityPageOrder } from "../src/lib/seamlessUx";
import { buildStudyCsv, buildStudyPlainText } from "../src/lib/studyExporter";
import type { IndexedPage, OutlineItem, PageSignals, StoredPdfMeta } from "../src/types";

const BASE_SIGNALS: PageSignals = {
  hasAbstract: false,
  hasIntro: false,
  hasMethod: false,
  hasExperiments: false,
  hasConclusion: false,
  hasLimitations: false,
  hasRelatedWork: false,
  hasReferences: false,
  hasAppendix: false,
  tableCount: 0,
  figureCount: 0,
  equationScore: 0,
  citationCount: 0,
};

function makePage(page: number, text: string, headings: string[] = []): IndexedPage {
  return {
    page,
    text,
    headings,
    captions: [],
    signals: { ...BASE_SIGNALS },
    extracted: true,
  };
}

/**
 * Simulates a ~900-page math textbook (modeled on Larson Precalculus / Stewart / OpenStax)
 * where:
 *  - Chapter 4 main text sits around pages 270–310 with lots of worked "Example ... Solution" pages
 *    AND an Exercises set at page 280.
 *  - Back-of-book "Answers to Odd-Numbered Exercises and Tests" spans A75–A187 (PDF pp. 780–892)
 *    under a SINGLE top-level TOC entry, with no sub-entries for Section 4.1 / 4.3 / 4.4.
 *  - Index starts at A187 (PDF p. 893).
 */
function buildLarsonStyleTextbook() {
  const totalPages = 900;
  const roman = [
    "i", "ii", "iii", "iv", "v", "vi", "vii", "viii",
    "ix", "x", "xi", "xii", "xiii", "xiv", "xv", "xvi",
  ];
  const pageLabels = Array.from({ length: totalPages }, (_, idx) => {
    const p = idx + 1;
    if (p <= 16) return roman[idx];
    if (p >= 780 && p <= 892) return `A${75 + (p - 780)}`;
    if (p >= 893) return `A${187 + (p - 893)}`;
    return String(p - 16);
  });

  const outline: OutlineItem[] = [
    { title: "Contents", page: 5, level: 0 },
    { title: "Chapter 1 Functions and Their Graphs", page: 20, level: 0 },
    { title: "Chapter 4 Trigonometry", page: 260, level: 0 },
    { title: "4.1 Radian and Degree Measure", page: 261, level: 1 },
    { title: "4.2 Trigonometric Functions: The Unit Circle", page: 270, level: 1 },
    { title: "4.3 Right Triangle Trigonometry", page: 274, level: 1 },
    { title: "4.4 Trigonometric Functions of Any Angle", page: 284, level: 1 },
    { title: "Answers to Odd-Numbered Exercises and Tests", page: 780, level: 0 },
    { title: "Index", page: 893, level: 0 },
  ];

  const pages: IndexedPage[] = Array.from({ length: totalPages }, (_, idx) =>
    makePage(idx + 1, `Textbook body page ${idx + 1}. Standard calculus and algebra notes.`)
  );

  pages[4] = makePage(
    5,
    "Contents\nChapter 4 Trigonometry 244\n4.3 Right Triangle Trigonometry 258\nAnswers to Odd-Numbered Exercises and Tests A75\nIndex A187",
    ["Contents"]
  );

  // Section 4.3 main chapter body — packed with worked "Example ... Solution" passages
  pages[273] = makePage(
    274,
    "Section 4.3 Right Triangle Trigonometry\nExample 1 Evaluating Trigonometric Functions\nUse the triangle to find the six trigonometric functions.\nSolution\nBy the Pythagorean Theorem, hyp = 5. So sin theta = 4/5.\nExample 2 Evaluating Trigonometric Functions of 45 degrees\nSolution\nUse an isosceles right triangle with side length 1.",
    ["4.3 Right Triangle Trigonometry", "Example 1", "Example 2"]
  );
  pages[274] = makePage(
    275,
    "4.3 Right Triangle Trigonometry\nExample 3 Applying Trigonometric Identities\nSolution\nUsing the fundamental identity sin^2 theta + cos^2 theta = 1, we obtain cos theta = 3/5.\nExample 4 Using a Calculator\nSolution\nSet the calculator to degree mode.",
    ["4.3 Right Triangle Trigonometry", "Example 3", "Example 4"]
  );
  pages[279] = makePage(
    280,
    "4.3 Exercises\nVocabulary and Concept Check\n1. Match each trigonometric function with its right triangle definition.\n3. Find the exact values of the six trigonometric functions.\n5. Evaluate sin theta and cos theta.\n15. Find the altitude of the triangle.",
    ["4.3 Exercises"]
  );

  // Back-of-book Answer Key (A75..A187 = PDF pp. 780..892)
  pages[779] = makePage(
    780,
    "Answers to Odd-Numbered Exercises and Tests\nChapter 1\nSection 1.1 (page 9)\n1. Function 3. Not a function 5. Domain: all real numbers 7. y = 2x + 1",
    ["Answers to Odd-Numbered Exercises and Tests", "Chapter 1"]
  );
  pages[814] = makePage(
    815,
    "Answers to Odd-Numbered Exercises and Tests\nChapter 4\nSection 4.1 (page 261)\n1. 120 degrees 3. pi/3 5. 5pi/6\nSection 4.2 (page 270)\n1. (1/2, sqrt(3)/2) 3. (-1, 0)",
    ["Chapter 4", "Section 4.1"]
  );
  // Section 4.3 answers start on PDF p. 817 (printed page A112) and continue on p. 818 (A113)
  pages[816] = makePage(
    817,
    "A112 Answers to Odd-Numbered Exercises\nSection 4.3 (page 280)\n1. sin theta = 3/5, cos theta = 4/5 3. tan theta = 5/12 5. csc theta = 13/5 7. sec theta = 2 9. cot theta = sqrt(3)/3 11. 45 degrees",
    ["Section 4.3 (page 280)"]
  );
  pages[817] = makePage(
    818,
    "A113 Answers to Odd-Numbered Exercises\n13. sin 30 = 1/2 15. altitude = 12.4 ft 17. 32.8 m 19. 60 degrees\nSection 4.4 (page 284)\n1. sin theta = -3/5 3. cos theta = -4/5",
    ["Section 4.4 (page 284)"]
  );

  // Index at A187 (PDF p. 893)
  pages[892] = makePage(
    893,
    "Index\nRight triangle trigonometry, 258, A112\nTrigonometric functions, 244",
    ["Index"]
  );

  return { pages, outline, pageLabels, totalPages };
}

test("detects Answer Key page range from outline and A-prefixed printed labels", () => {
  const { outline, pageLabels, totalPages } = buildLarsonStyleTextbook();
  const range = findAnswerKeyPageRange(outline, pageLabels, totalPages);
  assert.deepEqual(range, { start: 780, end: 892 });

  const labelOnlyRange = findAnswerKeyPageRange([], pageLabels, totalPages);
  assert.ok(labelOnlyRange);
  assert.equal(labelOnlyRange.start, 780);
});

test("parses EN/VI/mixed exercise-solution queries and avoids hijacking explicit worked-example asks", () => {
  const q1 = detectExerciseAnswerQuery("solution của 4.3");
  assert.ok(q1);
  assert.deepEqual(q1.sections, ["4.3"]);
  assert.equal(q1.wantsAnswers, true);

  const q2 = detectExerciseAnswerQuery("đáp án bài tập 4.3 #15");
  assert.ok(q2);
  assert.deepEqual(q2.sections, ["4.3"]);
  assert.equal(q2.problemNum, "15");
  assert.equal(q2.wantsAnswers, true);

  const q3 = detectExerciseAnswerQuery("solutions chapter 4");
  assert.ok(q3);
  assert.deepEqual(q3.chapters, ["4"]);
  assert.equal(q3.wantsAnswers, true);

  assert.equal(detectExerciseAnswerQuery("solution of example 2 in 4.3"), null);
});

test("lands 'solution của 4.3' on back-of-book Answer Key (A112 / PDF p. 817) instead of worked Examples", () => {
  const { pages, outline, pageLabels, totalPages } = buildLarsonStyleTextbook();

  for (const q of [
    "solution của 4.3",
    "solutions for 4.3",
    "answers 4.3",
    "đáp án 4.3",
    "giải bài tập 4.3",
  ]) {
    const hits = locatePagesLocally(q, pages, outline, totalPages, pageLabels);
    assert.ok(hits.length > 0, `expected hits for query: ${q}`);
    assert.equal(hits[0].page, 817, `query "${q}" should land on PDF p. 817 (A112), got ${hits[0].page}`);
    assert.equal(hits[0].role, "answer");
  }
});

test("follows continuation pages inside Answer Key when a specific exercise number is requested", () => {
  const { pages, outline, pageLabels, totalPages } = buildLarsonStyleTextbook();
  const hits = locatePagesLocally("solution 4.3 #15", pages, outline, totalPages, pageLabels);
  assert.ok(hits.length > 0);
  assert.equal(hits[0].page, 818);
});

test("still returns worked Example pages when the reader explicitly asks for an example", () => {
  const { pages, outline, pageLabels, totalPages } = buildLarsonStyleTextbook();
  const hits = locatePagesLocally("example 2 solution 4.3", pages, outline, totalPages, pageLabels);
  assert.ok(hits.length > 0);
  assert.equal(hits[0].page, 274);
});

test("supports direct jumps to printed book labels like A75, p. A75, and trang A112", () => {
  const { pages, outline, pageLabels, totalPages } = buildLarsonStyleTextbook();

  assert.equal(resolvePageInput("A75", totalPages, pageLabels), 780);
  assert.equal(resolvePageInput("p. A75", totalPages, pageLabels), 780);
  assert.equal(resolvePageInput("trang A112", totalPages, pageLabels), 817);

  assert.equal(isPageJumpQuery("A75", pageLabels), true);
  assert.equal(isPageJumpQuery("p. A112", pageLabels), true);
  assert.equal(isPageJumpQuery("trang A75", pageLabels), true);

  const directHit = locatePagesLocally("A75", pages, outline, totalPages, pageLabels);
  assert.equal(directHit[0]?.page, 780);

  const prefixedHit = locatePagesLocally("trang A112", pages, outline, totalPages, pageLabels);
  assert.equal(prefixedHit[0]?.page, 817);
});

test("prioritizes the Answer Key range right after the reader's current window during progressive indexing", () => {
  const allPages = Array.from({ length: 900 }, (_, i) => i + 1);
  const ordered = buildPriorityPageOrder(allPages, 1, { start: 780, end: 892 });

  assert.deepEqual(ordered.slice(0, 25), Array.from({ length: 25 }, (_, i) => i + 1));
  assert.equal(ordered[25], 780);
  assert.equal(ordered[25 + (892 - 780)], 892);
  assert.ok(ordered.indexOf(817) < ordered.indexOf(500));
});

test("attaches printed book labels to live type-ahead preview hits", () => {
  const { pages, outline, pageLabels, totalPages } = buildLarsonStyleTextbook();
  const preview = buildLiveSearchPreview("solutions for 4.3", pages, outline, totalPages, pageLabels);
  const answerHit = preview.find((h) => h.page === 817);
  assert.ok(answerHit);
  assert.equal(answerHit.printedLabel, "A112");
});

test("multi-format study export produces valid RFC-4180 CSV and clean plain text", () => {
  const { pages, outline, pageLabels } = buildLarsonStyleTextbook();
  const sampleMeta: StoredPdfMeta = {
    id: "doc-1",
    fileName: "Precalculus.pdf",
    fileSize: 1024 * 1024,
    pageCount: 900,
    lastPage: 274,
    zoom: 1.1,
    pinnedPages: [274, 817],
    highlights: [
      {
        id: "hl-1",
        page: 274,
        text: 'sin^2(theta) + cos^2(theta) = 1, "fundamental identity"',
        color: "yellow",
        note: "Memorize for quiz\nCheck Section 4.3",
        createdAt: 1730000000000,
      },
    ],
    notes: [
      {
        id: "n-1",
        page: 817,
        content: "Odd answers for 4.3 start on A112",
        source: "user",
        createdAt: 1730000000000,
        updatedAt: 1730000000000,
      },
    ],
    openedAt: 1730000000000,
  };

  const csv = buildStudyCsv(sampleMeta, outline, pages, pageLabels, {
    includePinned: true,
    includeHighlights: true,
    includeNotes: true,
    includePageExcerpts: false,
  });
  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.includes("A112"));
  assert.ok(csv.includes('""fundamental identity""'));
  assert.ok(csv.includes('"Memorize for quiz\nCheck Section 4.3"'));

  const txt = buildStudyPlainText(sampleMeta, outline, pages, pageLabels, {
    includePinned: true,
    includeHighlights: true,
    includeNotes: true,
    includePageExcerpts: false,
  });
  assert.ok(txt.includes("Precalculus"));
  assert.ok(txt.includes("A112"));
  assert.ok(txt.includes("Odd answers for 4.3 start on A112"));
  assert.ok(txt.includes("4.3 RIGHT TRIANGLE TRIGONOMETRY"));
});
