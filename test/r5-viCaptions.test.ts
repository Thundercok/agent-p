import "./support/register.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const items = (lines: string[]) =>
  lines.map((str, i) => ({ str, hasEOL: true, transform: [10, 0, 0, 10, 50, 800 - i * 14], width: str.length * 5 }));
const fakePdf = (lines: string[]) =>
  ({
    getPage: async () => ({
      getViewport: () => ({ width: 612, height: 792 }),
      getTextContent: async () => ({ items: items(lines) }),
    }),
  }) as any;

test("Vietnamese table and figure captions (Bảng, Hình) are detected like English ones", async () => {
  const { extractIndexedPage } = await import("../src/lib/pdfEngine.ts");
  const vi = await extractIndexedPage(
    fakePdf(["Bảng 2: So sánh độ chính xác của các mô hình", "Kết quả cho thấy Bảng 2 và Hình 3 minh họa rõ."]),
    1
  );
  assert.deepEqual(vi.captions, ["Bảng 2: So sánh độ chính xác của các mô hình"]);
  assert.equal(vi.signals.tableCount >= 1, true);
  assert.equal(vi.signals.figureCount >= 1, true);
});
