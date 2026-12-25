import test from "node:test";
import assert from "node:assert/strict";
import { mergeExerciseMatches, splitExercises } from "../src/lib/exerciseSearch";
import { TinyLmClient } from "../src/lib/tinyLmClient";
import type { IndexedPage, PageMatch } from "../src/types";

function makePage(page: number, text: string): IndexedPage {
  return {
    page,
    text,
    headings: [],
    captions: [],
    signals: {
      hasAbstract: false, hasIntro: false, hasMethod: false, hasExperiments: false,
      hasConclusion: false, hasLimitations: false, hasRelatedWork: false, hasReferences: false,
      hasAppendix: false, tableCount: 0, figureCount: 0, equationScore: 0, citationCount: 0,
    },
    extracted: true,
  };
}

const numbers = (pages: IndexedPage[]) => splitExercises(pages).map((e) => `${e.page}:${e.number}`);

/** Subspace theory repeats the words "union", "subspace" and "three" far more than exercise 3 does. */
function algebraBook(): IndexedPage[] {
  return [
    makePage(1, "1C Subspaces\nA subspace is a subset closed under addition.\nThe sum of three subspaces is a subspace. A subspace contains zero. Three subspaces may intersect; every subspace sum is a subspace."),
    makePage(2, "Exercises 1C\n1 Show that the plane is closed under scaling.\n2 Give an example of a set that is not closed\nunder addition.\n3 Prove that the union of three subspaces is a subspace only when one\ncontains the other two."),
    makePage(3, "Section 1C Subspaces 25\n4 Find the dimension of the space of polynomials.\n5 Prove that the empty set is not a space."),
    makePage(4, "2A Span\nA list spans when every vector is a combination.\n6 Vectors are drawn in the figure."),
  ];
}

test("splits an exercise set that runs across a page break and stops at the next section", () => {
  assert.deepEqual(numbers(algebraBook()), ["2:1", "2:2", "2:3", "3:4", "3:5"]);
});

test("keeps an exercise's continuation lines with it", () => {
  const second = splitExercises(algebraBook())[1];
  assert.match(second.text, /not closed under addition/);
});

test("reads dotted numbers and Vietnamese exercise labels", () => {
  assert.deepEqual(numbers([makePage(1, "4.3 Exercises\n1. Find the angle.\n2. find the side.")]), ["1:1", "1:2"]);
  assert.deepEqual(numbers([makePage(1, "Bài tập\nBài 1: Tính góc.\nBài 2: Tìm cạnh huyền.")]), ["1:1", "1:2"]);
});

test("ignores numbered lists outside an exercise set, and answer keys", () => {
  assert.deepEqual(numbers([makePage(1, "Our method\n1. Collect data.\n2. Train a model.")]), []);
  assert.deepEqual(numbers([makePage(1, "Answers to Odd-Numbered Exercises\n1. 45\n3. 60")]), []);
});

test("a contents line naming the exercises does not open an exercise set", () => {
  assert.deepEqual(numbers([makePage(1, "Exercises 1A 10\n1 Vector Spaces\n2 Linear Maps")]), []);
});

test("picks up pages added to the same array while the book is still being read", () => {
  const pages = algebraBook();
  const all = pages.splice(2);
  assert.equal(splitExercises(pages).length, 3);
  pages.push(...all);
  assert.equal(splitExercises(pages).length, 5);
});

const theory: PageMatch = { page: 1, score: 50, reason: "theory", highlight: "subspace" };

test("adds the exercise a vague description points at, with the exercise as the highlight", () => {
  const out = mergeExerciseMatches("union of three subspaces contains the other", [theory], algebraBook(), 5);
  const hit = out.find((m) => m.page === 2);
  assert.ok(hit);
  assert.match(hit.reason, /3/);
  assert.match(hit.highlight, /^Prove that the union of three subspaces/);
});

const fivePages: PageMatch[] = [1, 4, 5, 6, 7].map((page) => ({ ...theory, page }));

test("without the word exercise, page results keep their order and the exercise comes last", () => {
  const out = mergeExerciseMatches("union of three subspaces contains the other", fivePages, algebraBook(), 5);
  assert.deepEqual(out.map((m) => m.page), [1, 4, 5, 6, 2]);
});

test("asking for an exercise moves it up beside the best page", () => {
  for (const q of ["exercise about the union of three subspaces", "problem on union of three subspaces"]) {
    const out = mergeExerciseMatches(q, fivePages, algebraBook(), 5);
    assert.deepEqual(out.map((m) => m.page).slice(0, 2), [1, 2], q);
  }
});

test("the word exercise itself does not count as a match", () => {
  const pages = [makePage(1, "Exercises 1C\n1 This exercise needs a vector.\n2 Find the angle.")];
  assert.deepEqual(mergeExerciseMatches("exercise about a vector", [theory], pages, 5), [theory]);
});

test("never returns more than the limit, and keeps the best page match first on a tie", () => {
  const out = mergeExerciseMatches("union of three subspaces contains the other", [theory], algebraBook(), 1);
  assert.deepEqual(out.map((m) => m.page), [1]);
});

test("leaves the results alone when the question is not about an exercise's topic", () => {
  const pages = algebraBook();
  for (const q of [
    "what is a subspace",
    "exercise 3 section 1.3",
    "\"three subspaces\"",
    "page 3",
    "photosynthesis in leaves",
  ]) {
    assert.deepEqual(mergeExerciseMatches(q, [theory], pages, 5), [theory], q);
  }
});

test("the app's search finds the exercise and honours the excluded page", async () => {
  const lm = new TinyLmClient();
  const pages = algebraBook();
  const q = "exercise about the union of three subspaces";
  const hits = await lm.searchHybrid(q, pages, [], pages.length, []);
  assert.match(hits.find((m) => m.page === 2)?.highlight ?? "", /^Prove that the union/);
  const without = await lm.searchHybrid(q, pages, [], pages.length, [], { excludePage: 2 });
  assert.ok(without.every((m) => m.page !== 2));
});

/** Laid out like OpenStax Precalculus 2e, as pdf.js extracts it. */
function openStaxBook(): IndexedPage[] {
  return [
    makePage(1, "1.2 SECTION EXERCISES\nVerbal\n1 . Why does the domain differ\nfor different functions?\n2 . How do we determine the domain?\n1.2 • Domain and Range 51"),
    makePage(2, "Algebraic\nFor the following exercises, find the domain of each function using interval notation.\n3 . 4 . 5 .\n6 . 7 . 8 .\n9 . Find the range of the\nsquare root function.\n52 1 • Functions"),
    makePage(3, "Review Exercises\n1 . Is the relation a function?\nPractice Test\n1 . Sketch the parabola.\n2 . Shift the graph left."),
    makePage(4, "Answer Key\nChapter 1\n1.2 Section Exercises\n1 . The domain depends on the values allowed.\n3 . All real numbers.\nReview Exercises\n1 . Yes it is a function.\nPractice Test\n1 . The parabola opens upward."),
  ];
}

test("reads 'SECTION EXERCISES' headings, '1 .' numbering, review sets and practice tests, not the answer key", () => {
  assert.deepEqual(numbers(openStaxBook()), ["1:1", "1:2", "2:3", "2:6", "2:9", "3:1", "3:1", "3:2"]);
});

test("directions for a group belong to the exercises after them, not the one before", () => {
  const found = splitExercises(openStaxBook());
  assert.doesNotMatch(found[1].text, /interval notation/);
  assert.match(found[2].text, /interval notation/);
  assert.match(found[2].opening, /^For the following exercises, find the domain/);
  assert.match(found[4].opening, /^Find the range/);
});

test("exercises in the chapter after a chapter's answers are still found", () => {
  const pages = [
    makePage(1, "1.1 Exercises\n1. Find the angle.\nAnswers\n1.1 Exercises\n1. It is forty degrees."),
    makePage(2, "2.1 Exercises\n1. Find the side."),
  ];
  assert.deepEqual(numbers(pages), ["1:1", "2:1"]);
});
