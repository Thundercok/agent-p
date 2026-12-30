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
| Vẽ công thức để so với ảnh (KaTeX, tải khi cần) | `src/components/FormulaPreview.tsx`, `src/lib/formulaPreview.ts` |
| Nối vào khung ảnh cắt | `src/components/SplitReferencePane.tsx` |
| Test | `test/r29-formulaLatex.test.ts`, `test/r30-formulaPreview.test.ts` |

- Mô hình: `breezedeus/pix2text-mfr` (MIT), tải từ Hugging Face, ghim một phiên bản, giữ trong Cache API.
- Kết quả lưu ở `SavedSnip.latex`, có trong bản sao lưu.

Đo trong Chrome trên 16 công thức mẫu, có đáp án và kết quả đọc trong `test/fixtures/formulas.json`:

- Đúng hẳn 13/16; sai 4/1.308 ký hiệu.
- Sai ở: ma trận Jacobian lớn mất hàng "…", Jacobian tổng quát thừa một "…", ma trận đơn vị thừa `\allowbreak` (vô hại).
- Công thức thường khoảng 2-7 giây; ma trận lớn nhất 34-48 giây (GPU, lúc máy đang bận).
- **Chưa thử:** Safari, Firefox, bản scan, chữ viết tay, tài liệu khác.

## Việc cần làm

1. **Xong — Gọn khoảng trắng.** `tidyFormulaLatex` trong `src/lib/formulaOcr.ts` (được gọi khi hoàn tất trong `src/workers/formulaWorker.ts`) đổi `f ( x , y )` thành `f(x,y)`, giữ dấu cách sau lệnh TeX như `\partial x`, `\times 1`, giữ nguyên `\text{…}`, và đã kiểm tra với cả 16 mẫu `read` + KaTeX (`test/r57-formulaPolish.test.ts`).
2. **Xong — Đưa LaTeX vào file xuất.** `src/lib/studyExporter.ts` xuất ảnh cắt có `latex` (tên, số trang, khối `$$…$$` trong Markdown; đồng thời hỗ trợ `.txt`, `.csv` có chặn công thức bảng tính, và `.pdf`), kèm tuỳ chọn `Formulas ({n})` trong `src/components/ExportModal.tsx`.
3. **Xong — Sửa tay.** `src/components/SnipFormulaBar.tsx` có nút **Edit** mở ô sửa kèm xem trước KaTeX trực tiếp, lưu lại vào `SavedSnip.latex` qua `SplitReferencePane.tsx`.
4. **Thử Safari và Firefox.** Chưa thử trong môi trường này (chỉ chạy Node tests và Vite build). Ghi kết quả vào file này khi thử trên Safari/Firefox.

Không hợp với AI Studio (cần Python và máy có GPU): xuất lại bộ giải mã có KV cache để ma trận lớn chạy nhanh hơn.
Hiện mỗi token phải tính lại từ đầu.

## Luật

- App chạy hoàn toàn trên máy người đọc. **Không thêm Gemini API, khóa API hay máy chủ.**
- Không đưa lại `metadata.json` và `public/assets/aistudio/` (đã gỡ ở commit `6086bb8`).
- Mô hình chỉ tải sau khi người đọc đồng ý và đã thấy dung lượng (`src/lib/modelConsent.ts`).
- `onnxruntime-web` phải đúng phiên bản mà `@huggingface/transformers` đang dùng. Nâng thì nâng cả hai.
- Chữ trên giao diện đi qua `t("…")` và có bản dịch trong `src/lib/i18n.vi.ts` (thiếu là test báo lỗi).
- Dùng Node 22.18 trở lên và Bun. Chỉ commit `bun.lock`, không commit `package-lock.json` hay `dist/`.
