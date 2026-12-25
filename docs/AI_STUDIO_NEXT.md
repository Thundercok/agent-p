# Việc tiếp theo cho Google AI Studio

Cập nhật: 2026-12-25. Làm từ trên xuống, mỗi việc một commit.

## Dán vào AI Studio

> Đọc `docs/AI_STUDIO_NEXT.md`, phần "Luật" trước. Làm việc số 1 trong "Việc cần làm", viết test trước,
> chạy `npm run lint`, `npm test`, `npm run build`, rồi dừng lại báo kết quả.

## Đang có gì

Cắt một công thức trên trang PDF (phím `C`), bấm **Chép LaTeX** dưới ảnh cắt.

| Phần | File |
|:---|:---|
| Xử lý ảnh, giải mã token (không cần mô hình, test được) | `src/lib/formulaOcr.ts` |
| Chạy mô hình: GPU trước, không được thì CPU | `src/workers/formulaWorker.ts` |
| Gọi worker, hủy, tự nhả bộ nhớ sau 2 phút | `src/lib/formulaReader.ts` |
| Nút, hỏi trước khi tải, tiến độ, kết quả | `src/components/SnipFormulaBar.tsx` |
| Nối vào khung ảnh cắt | `src/components/SplitReferencePane.tsx` |
| Test | `test/r29-formulaLatex.test.ts` |

- Mô hình: `breezedeus/pix2text-mfr` (MIT), tải từ Hugging Face, ghim một phiên bản, giữ trong Cache API.
- Kết quả lưu ở `SavedSnip.latex`, có trong bản sao lưu.

Đo trong Chrome trên 16 công thức mẫu, có đáp án và kết quả đọc trong `test/fixtures/formulas.json`:

- Đúng hẳn 13/16; sai 4/1.308 ký hiệu.
- Sai ở: ma trận Jacobian lớn mất hàng "…", Jacobian tổng quát thừa một "…", ma trận đơn vị thừa `\allowbreak` (vô hại).
- Công thức thường khoảng 2-7 giây; ma trận lớn nhất 34-48 giây (GPU, lúc máy đang bận).
- **Chưa thử:** Safari, Firefox, bản scan, chữ viết tay, tài liệu khác.

## Việc cần làm

1. **Xem trước công thức.** Vẽ LaTeX vừa đọc ngay dưới ảnh cắt để so bằng mắt.
   Xong khi: cả 16 `read` trong `test/fixtures/formulas.json` vẽ được; LaTeX hỏng thì hiện chữ thô, không làm vỡ thẻ.
   Gợi ý: KaTeX (MIT), chỉ tải khi có kết quả đầu tiên, font đi kèm app chứ không lấy từ CDN.
2. **Gọn khoảng trắng.** Mô hình trả `f ( x , y )`; cần `f(x,y)`.
   Xong khi: đúng trên 16 `read` đó, `\partial x` vẫn giữ dấu cách, chữ trong `\text{…}` không đổi, và công thức vẽ ra y như cũ.
3. **Đưa LaTeX vào file xuất.** `src/lib/studyExporter.ts` chưa xuất ảnh cắt.
   Xong khi: bản Markdown có tên ảnh cắt, số trang và `$$…$$`.
4. **Sửa tay.** Cho sửa LaTeX ngay trong thẻ rồi lưu lại vào `SavedSnip.latex`.
5. **Thử Safari và Firefox.** Ghi kết quả vào file này.

Không hợp với AI Studio (cần Python và máy có GPU): xuất lại bộ giải mã có KV cache để ma trận lớn chạy nhanh hơn.
Hiện mỗi token phải tính lại từ đầu.

## Luật

- App chạy hoàn toàn trên máy người đọc. **Không thêm Gemini API, khóa API hay máy chủ.**
- Không đưa lại `metadata.json` và `public/assets/aistudio/` (đã gỡ ở commit `6086bb8`).
- Mô hình chỉ tải sau khi người đọc đồng ý và đã thấy dung lượng (`src/lib/modelConsent.ts`).
- `onnxruntime-web` phải đúng phiên bản mà `@huggingface/transformers` đang dùng. Nâng thì nâng cả hai.
- Chữ trên giao diện đi qua `t("…")` và có bản dịch trong `src/lib/i18n.vi.ts` (thiếu là test báo lỗi).
- Dùng Node 22.18 trở lên và Bun. Chỉ commit `bun.lock`, không commit `package-lock.json` hay `dist/`.
