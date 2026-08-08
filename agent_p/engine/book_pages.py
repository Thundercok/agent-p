"""On-demand PDF page text, independent of Qt, indexing and model inference."""
from __future__ import annotations

from contextlib import contextmanager
from pathlib import Path
import unicodedata

from agent_p.engine.page_finder_link import page_finder


class BookPageError(ValueError):
    """Expected page-read failure with a stable, non-sensitive code."""

    def __init__(self, code, message):
        self.code = code
        super().__init__(message)


def normalized(text: str) -> str:
    text = unicodedata.normalize("NFD", text.casefold())
    return "".join(c for c in text if unicodedata.category(c) != "Mn").replace("đ", "d")


@contextmanager
def open_pdf(path: Path):
    from pypdf import PdfReader

    with path.open("rb") as stream:
        reader = PdfReader(stream)
        if reader.is_encrypted and not reader.decrypt(""):
            raise BookPageError("encrypted_pdf", "PDF có mật khẩu; cần bản đã mở khóa để đọc nội dung.")
        yield reader


def check_cancel(context):
    callback = context.get("should_cancel")
    if callable(callback) and callback():
        raise ValueError("cancelled:execution_cancelled")


def page_metadata(path, reader, page, label):
    return {"path": str(path), "filename": path.name, "page": page,
            "page_label": label, "page_count": len(reader.pages),
            "page_numbering": "pdf_1_based", "extraction": "pdf_text"}


def search_pages(path, query, **options):
    """Pages containing the query words, found by page-finder."""
    if page_finder is None:
        raise BookPageError("page_search_unavailable", "Chưa cài page-finder nên chưa tìm được trang.")
    try:
        return page_finder.search_pages(path, query, **options)
    except page_finder.BookPageError as exc:
        raise BookPageError(exc.code, str(exc)) from exc


def read_page(path, page, *, max_chars=8000, context=None):
    check_cancel(context or {})
    with open_pdf(path) as reader:
        count = len(reader.pages)
        if not 1 <= page <= count:
            raise BookPageError("invalid_page", f"Trang phải nằm trong khoảng 1–{count}.")
        text = (reader.pages[page - 1].extract_text() or "").strip()
        check_cancel(context or {})
        if not text:
            raise BookPageError("no_text_page", "Trang này không có văn bản trích xuất; có thể là trang trắng hoặc scan/ảnh. OCR chưa chạy.")
        content = text[:max_chars]
        metadata = page_metadata(path, reader, page, reader.page_labels[page - 1])
        return {**metadata, "title": f"{path.name} · Trang PDF {page}",
                "found": True, "content": content,
                "total_chars": len(text), "truncated": len(text) > max_chars,
                "citation": {**metadata, "snippet": content[:500]},
                "notice": "Văn bản trích xuất từ trang PDF; nhãn PDF không xác nhận số trang in trên sách."}
