import { test } from "node:test";
import assert from "node:assert/strict";
import { locatePagesLocally } from "../src/lib/localPageLocator";
import { filler, page } from "./helpers";

test("a quoted phrase made only of common words still finds its page", () => {
  const pages = Array.from({ length: 10 }, (_, i) => page(i + 1, filler(i + 1)));
  pages[6] = page(7, "The coach shrugged and said: it is what it is, and we play on Sunday.");
  const res = locatePagesLocally('"it is what it is"', pages, [], pages.length);
  assert.equal(res[0]?.page, 7, JSON.stringify(res));
});
