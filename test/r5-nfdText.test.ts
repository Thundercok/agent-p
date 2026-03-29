import { test } from "node:test";
import assert from "node:assert/strict";
import { countOccurrences, exactFind } from "../src/lib/exactFind";
import { TinyLmClient } from "../src/lib/tinyLmClient";
import { fakeStaticModel } from "./support/fakeStaticModel";
import { embedStatic, toInt8 } from "../src/lib/staticEmbedder";
import { page } from "./helpers";

// Some PDFs give their text with accents as separate combining marks (NFD), while a typed query is NFC.
const nfd = (s: string) => s.normalize("NFD");

test("exact find matches a typed Vietnamese phrase on a page whose text is decomposed (NFD)", () => {
  assert.equal(countOccurrences(nfd("Kết luận: mô hình tốt hơn. Kết luận cuối."), "Kết luận"), 2);
  assert.equal(exactFind([{ page: 1, text: nfd("Phần Kết luận") }], "kết luận", 1).total, 1);
});

test("the search excerpt picks the matching sentence on a decomposed (NFD) page", async () => {
  const model = fakeStaticModel({ ket: [1, 0, 0, 0, 0, 0, 0, 0], luan: [0, 1, 0, 0, 0, 0, 0, 0], du: [0, 0, 1, 0, 0, 0, 0, 0] });
  const text = nfd("Phần này mô tả dữ liệu đầu vào và cách xử lý dữ liệu. Kết luận: phương pháp đề xuất tốt hơn mọi mô hình cơ sở.");
  const pages = [page(1, text), page(2, "Unrelated English filler text about nothing at all here.")];
  const vectors = pages.map((p) => ({ page: p.page, chunkIndex: 0, heading: "", text: p.text, vector: toInt8(embedStatic(model, p.text)) }));
  const c = new TinyLmClient({}, { loadSearchModel: async () => model });
  await c.init();
  const r = await c.searchHybrid("ket luan", pages, [], 2, vectors);
  assert.equal(r[0]?.page, 1);
  assert.match(r[0].highlight.normalize("NFC"), /^Kết luận/);
  c.dispose();
});
