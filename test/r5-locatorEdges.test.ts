import { test } from "node:test";
import assert from "node:assert/strict";
import { locatePagesLocally } from "../src/lib/localPageLocator";
import { page, filler } from "./helpers";

test("a one-character Chinese or Japanese query finds the page that contains it", () => {
  const pages = [page(1, filler(1)), page(2, "二叉树是一种重要的数据结构，每个节点最多有两个子节点。"), page(3, filler(3))];
  assert.deepEqual(locatePagesLocally("树", pages, [], 3).map((m) => m.page).slice(0, 1), [2]);
  assert.equal(locatePagesLocally("二叉树", pages, [], 3)[0]?.page, 2);
  assert.equal(locatePagesLocally("猫", [page(1, "我的猫很可爱。"), page(2, "狗")], [], 2)[0]?.page, 1);
  const longer = [page(1, "我的猫很可爱。它每天都在窗边睡觉，喜欢吃鱼。"), page(2, "狗在院子里跑来跑去，非常开心。")];
  assert.equal(locatePagesLocally("猫", longer, [], 2)[0]?.page, 1);
});

test("search does not crash while only some pages are indexed (holes in the pages array)", () => {
  const sparse: ReturnType<typeof page>[] = [];
  sparse[4] = page(5, "Attention mechanisms let the decoder look at every encoder state.");
  assert.equal(locatePagesLocally("attention decoder", sparse, [], 10)[0]?.page, 5);
});
