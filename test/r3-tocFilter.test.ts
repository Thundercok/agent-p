import { test } from "node:test";
import assert from "node:assert/strict";
import { matchesOutlineQuery } from "../src/lib/studyFilter";

test("typing a page number in the contents filter matches that page, not every page containing the digit", () => {
  assert.equal(matchesOutlineQuery("12", { title: "Limits", page: 12 }), true);
  assert.equal(matchesOutlineQuery("12", { title: "Series", page: 112 }), false);
  assert.equal(matchesOutlineQuery("1", { title: "Derivatives", page: 10 }), false);
});

test("the contents filter ignores Vietnamese accents", () => {
  assert.equal(matchesOutlineQuery("chuong 2", { title: "Chương 2. Đạo hàm", page: 30 }), true);
  assert.equal(matchesOutlineQuery("dao ham", { title: "Chương 2. Đạo hàm", page: 30 }), true);
});

test("a section number in the title still matches", () => {
  assert.equal(matchesOutlineQuery("3.2", { title: "3.2 Chain rule", page: 41 }), true);
  assert.equal(matchesOutlineQuery("iv", { title: "Preface", page: 4, label: "iv" }), true);
});
