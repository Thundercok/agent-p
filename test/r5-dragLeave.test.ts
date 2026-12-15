import { test } from "node:test";
import assert from "node:assert/strict";
import { leftDropArea } from "../src/lib/dragFiles.ts";

const child = { name: "child" };
const outside = { name: "outside" };
const area = { contains: (n: unknown) => n === child };

test("leaving the window from over a child hides the drop overlay", () => {
  assert.equal(leftDropArea(area, null), true);
});

test("moving onto a child keeps the overlay", () => {
  assert.equal(leftDropArea(area, child), false);
});

test("moving to an element outside the area hides it", () => {
  assert.equal(leftDropArea(area, outside), true);
});
