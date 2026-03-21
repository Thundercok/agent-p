import { test } from "node:test";
import assert from "node:assert/strict";
import { locatePagesLocally } from "../src/lib/localPageLocator";
import { page, filler } from "./helpers";

const pages = [
  page(1, "Một đồ thị G được gọi là có hướng nếu mỗi cạnh của đồ thị đều được gán một chiều xác định từ đỉnh đầu tới đỉnh cuối."),
  page(2, "Hướng dẫn cài đặt phần mềm theo hướng từng bước, hướng tới người mới bắt đầu học lập trình."),
  page(3, "Bộ nhớ đệm giữ các khối dữ liệu dùng gần đây để truy cập nhanh hơn."),
  page(4, filler(4)),
];

test("Vietnamese content words are not dropped as stopwords after accents are folded", () => {
  const top = locatePagesLocally("đồ thị có hướng", pages, [], 4);
  assert.equal(top[0]?.page, 1, "đồ thị (graph) must count, not fold to the stopword 'do'");
  assert.equal(locatePagesLocally("bộ nhớ", pages, [], 4)[0]?.page, 3, "nhớ (memory) is a content word");
});

test("Vietnamese query glue is still ignored, typed with or without accents", () => {
  assert.equal(locatePagesLocally("tìm trang nói về đồ thị", pages, [], 4)[0]?.page, 1);
  assert.equal(locatePagesLocally("tim trang noi ve bo nho dem", pages, [], 4)[0]?.page, 3);
});
