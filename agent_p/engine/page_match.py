"""Question terms and page markers of an extracted document.

Choosing the best page is done by the optional page-finder repo; without it
best_page and page_window return None and callers read from the opening.
"""
from __future__ import annotations

import re
import unicodedata

from agent_p.engine.page_finder_link import page_finder

PAGE_MARKER = re.compile(r"--- Page (\d+)(?: \(Scanned OCR\))? ---")

# Question scaffolding that says nothing about where the answer lives.
STOPWORDS = frozenset({
    "cho", "khi", "nào", "thì", "của", "các", "những", "này", "được", "không", "như", "thế",
    "với", "trong", "bài", "một", "gì", "sao", "bao", "nhiêu", "hãy", "giúp", "mình", "tôi",
    "bạn", "có", "và", "ra", "dùng", "làm", "mấy", "đâu", "nêu", "về", "từ", "phần", "đoạn",
    "trang", "tài", "liệu", "tóm", "tắt", "giải", "thích", "là", "hay", "hoặc", "nhau",
    "slide", "slides", "nằm", "nói", "chương", "chapter", "mục", "section", "tệp",
    "the", "and", "for", "what", "where", "which", "how", "why", "when", "does", "this",
    "that", "with", "from", "about", "summary", "summarize", "explain", "document", "page",
})


def _norm(text: str) -> str:
    return unicodedata.normalize("NFC", text or "").lower()


def query_terms(question: str) -> list[str]:
    """Content words of a question, in order, without duplicates."""
    seen: list[str] = []
    for m in re.finditer(r"[a-z0-9à-ỹ]+(?:-[a-z0-9à-ỹ]+)+|[^\W_]+", _norm(question)):
        word = m.group(0)
        if "-" in word:
            if word not in STOPWORDS and word not in seen:
                seen.append(word)
            for part in word.split("-"):
                if len(part) >= 3 and part not in STOPWORDS and part not in seen:
                    seen.append(part)
        elif (len(word) >= 3 or (len(word) == 2 and word.isdigit())) and word not in STOPWORDS and word not in seen:
            seen.append(word)
    return seen


def split_pages(content: str) -> list[tuple[int, int, int]]:
    """(page number, start offset, end offset) for each marked page."""
    marks = list(PAGE_MARKER.finditer(content or ""))
    return [(int(m.group(1)), m.start(), marks[i + 1].start() if i + 1 < len(marks) else len(content))
            for i, m in enumerate(marks)]


def _with_default_model(options: dict) -> dict:
    if options.get("slm_fallback") and options.get("model_client") is None:
        options["model_client"] = _LocalKeywordModel()
    return options


class _LocalKeywordModel:
    """The local model page-finder asks for slide words, built only when asked."""

    def chat_with_meta(self, *args, **kwargs):
        from agent_p.config import config
        from agent_p.engine.slm import SLMEngine
        client = SLMEngine(model="qwen3:4b-instruct", ollama_url=config.ollama_url)
        return client.chat_with_meta(*args, **kwargs)


def best_page(content: str, terms: list[str], **options) -> tuple[int, int, int] | None:
    if page_finder is None:
        return None
    return page_finder.best_page(content, terms, **_with_default_model(options))


def page_window(content: str, terms: list[str], max_chars: int, **options) -> dict | None:
    if page_finder is None:
        return None
    return page_finder.page_window(content, terms, max_chars, **_with_default_model(options))
