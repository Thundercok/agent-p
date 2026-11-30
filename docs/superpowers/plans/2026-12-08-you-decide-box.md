# "You decide" box Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agent questions show in a numbered box; one key answers; replies get shorter bullets.

**Architecture:** The agent ends a reply with an `<ask>` block (asked for in the reply-style prompt). `rat_core/ask.py` parses and hides it and draws the box. The event view stores the parsed ask per session; the prompter binds digit keys to it.

**Tech Stack:** Python 3, prompt_toolkit, rich, pytest.

**Spec:** `docs/superpowers/specs/2026-12-08-you-decide-box-design.md`

## Global Constraints
- Colors only from `rat_core/style.py`; `NO_COLOR` gives plain text.
- `rat_core/ask.py` imports nothing from rat_core except `style`.
- Tree has the user's uncommitted WIP in `ui/events.py`, `ui/prompter.py`, `ui/text.py`: edit narrowly, commit nothing unless asked.

## Review Focus
- Block split across streamed paragraphs → no tag text leaks (`test_hide_across_chunks`).
- Unclosed `<ask>` (truncated reply) → still parsed, nothing leaks (`test_unclosed_block`).
- Question inside a code fence is not taken by the fallback (`test_fallback_skips_code_fence`).
- Stale ask after the next submit → cleared (prompter clears on every submit; view clears on TurnStarted).
- More than 4 options → none dropped; keys go up to 9 (`test_many_options_kept`).

---

### Task 1: `rat_core/ask.py`
**Files:** Create `rat_core/ask.py`, `tests/test_ask.py`

**Produces:**
- `@dataclass Ask(question: str, options: list[str], recommended: int | None, tagged: bool)`
- `hide_ask(text: str, in_ask: bool = False) -> tuple[str, bool]` — removes `<ask>…</ask>` spans, carries state across chunks.
- `parse_ask(text: str) -> tuple[str, Ask | None]` — body without block, plus ask. Fallback: last non-empty line ending `?`, outside code fences, moved out of body, `tagged=False`, no options.
- `format_ask_box(ask: Ask, width: int | None = None) -> str`

Option lines: `1.` / `1)` / `-` / `*` prefixes. Recommended: trailing `*` or `(recommended)`. Up to 9 options kept.

Tests: options + recommended; no options; no block + trailing `?`; no question → `None`; unclosed block; chunks; code fence; many options; box under NO_COLOR has `YOU DECIDE`, `1 `, `recommended`, `press 1–2`.

### Task 2: Show it (`rat_core/ui/events.py`, `rat_core/ui/text.py`, `rat_core/commands/cmd_session.py`)
- `ShellEventView.pending_ask: dict[str, Ask]`, `self.in_ask: dict[str, bool]`.
- ParagraphEvent: run `hide_ask` first; skip if empty.
- TurnFinished (not cancelled, no error): `parse_ask(outcome.response_text)` → set or pop `pending_ask`.
- `_emit_finished`: non-streamed prints body; both paths print the box before the turn card.
- `render_reply_ansi(text) -> str` in `ui/text.py` (markdown body + box); used for unread replay and `/log`.

### Task 3: Answer it (`rat_core/ui/prompter.py`)
- Keys `1`–`9`, filter: buffer empty and pending ask has that option → set buffer text to the option, `validate_and_handle()`.
- Placeholder when an ask with options is pending: `press 1–N to answer · or type a reply`.
- On any submit: pop `pending_ask` for the session.

### Task 4: Reply style (`rat_core/prompting.py`, `tests/test_engine_prompt_pinned.py`)
- Bullets under 12 words, no bold titles, one `<ask>` block for decisions, 2–4 options, `*` on the pick.

### Task 5: Verify
Run: `.venv/bin/python -m pytest tests -q -x` → all pass.
