import { test } from "node:test";
import assert from "node:assert/strict";
import { locatePagesLocally } from "../src/lib/localPageLocator";
import { filler, page } from "./helpers";

function book() {
  const pages = Array.from({ length: 8 }, (_, i) => page(i + 1, filler(i + 1)));
  pages[2] = page(3, "注意力机制是一种重要的方法。它让模型关注输入的不同部分。");
  pages[5] = page(6, "Механизм внимания позволяет модели смотреть на разные части входа.");
  return pages;
}

test("a Chinese query finds the Chinese page", () => {
  const pages = book();
  const res = locatePagesLocally("注意力机制", pages, [], pages.length);
  assert.equal(res[0]?.page, 3, JSON.stringify(res));
});

test("a Russian query finds the Russian page", () => {
  const pages = book();
  const res = locatePagesLocally("механизм внимания", pages, [], pages.length);
  assert.equal(res[0]?.page, 6, JSON.stringify(res));
});
