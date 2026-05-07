import { test } from "node:test";
import assert from "node:assert/strict";
import { installAutoWorker, lastGenerateExcerpt } from "./support/autoWorker";
import { page } from "./helpers";

function longVietnamesePage() {
  const filler = Array.from({ length: 40 }, (_, i) => `Đoạn văn số ${i} mô tả dữ liệu đầu vào và cách xử lý trước khi huấn luyện.`).join(" ");
  return page(12, `${filler} Kết luận: phương pháp đề xuất chính xác hơn mọi mô hình cơ sở. ${filler}`);
}

test("a Vietnamese question points the model at the part of the page it is about", async () => {
  installAutoWorker(() => ({ ok: true, text: "ok" }));
  const { TinyLmClient } = await import("../src/lib/tinyLmClient");
  const client = new TinyLmClient();
  await client.streamFlipBrief("kết luận", longVietnamesePage(), () => undefined);
  assert.ok(lastGenerateExcerpt().includes("Kết luận"), "excerpt missed the 'Kết luận' passage");
});

test("the same question typed without accents also finds it", async () => {
  installAutoWorker(() => ({ ok: true, text: "ok" }));
  const { TinyLmClient } = await import("../src/lib/tinyLmClient");
  const client = new TinyLmClient();
  await client.streamFlipBrief("ket luan", longVietnamesePage(), () => undefined);
  assert.ok(lastGenerateExcerpt().includes("Kết luận"), "excerpt missed the 'Kết luận' passage");
});
