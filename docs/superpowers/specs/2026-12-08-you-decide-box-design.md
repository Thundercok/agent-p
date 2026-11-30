# "You decide" box + tighter replies — short design

## Why
The user has ADHD and struggles with long LLM replies.
The worst case is a decision buried at the end of a paragraph.
Goal: every question to the user is visible at a glance and answerable with one key.

## Goals
- Agent questions render in a separate box with numbered options.
- One key press answers (on an empty prompt).
- Replies get shorter bullets.

## Non-goals
- Dock / turn-card clutter (next step, items 3–4).
- Secret guard, `/log` summary (later).
- Harness work (parked).

## Anti-goals
- A box that invents options the agent never offered.
- Breaking normal typing: a typed reply must still work exactly as today.

## Approaches
- **A (picked): tagged block.** The reply-style prompt asks the agent to end with an `<ask>` block. Reliable on every lane.
- B: guess options from prose. Fragile; kept only as a question-line fallback.

## Design
**Block format** the agent writes (last thing in the reply):
```
<ask>
Restart Colima and retry kit check?
1. Yes, run it *
2. No, I'll do it myself
</ask>
```
- First line: the question. Then 0–4 numbered options. `*` marks the recommended one.
- No block → fallback: the last line ending in `?` moves into the box, no numbers.

**New module `rat_core/ask.py`**
- `parse_ask(text) -> (body, Ask | None)`: strips the block, returns the rest plus the parsed ask. Applies the fallback.
- `format_ask_box(ask, width) -> str`: the box, in `style.py` colors.

**Rendering** (`rat_core/ui/events.py`, both places a reply is printed)
- Print `body`, then the box, then the turn card as today.
- The parsed ask is stored as the shell's pending ask.

**Answering** (`rat_core/ui/prompter.py`)
- Keys `1`–`4`: if the buffer is empty and the pending ask has that option, submit the option's text as the reply.
- Otherwise the digit is typed as usual.
- Any submitted reply clears the pending ask.
- Placeholder while an ask is pending: `press 1–N · or type a reply`.

**Prompt tightening** (`DEFAULT_REPLY_STYLE`, in `rat_core/prompting.py`; drop the dead copy in `engine.py` if unused)
- Max ~12 words per bullet. No bold bullet titles.
- Questions to the user go only in the `<ask>` block, at most one per reply.

**Also strip `<ask>`** wherever replies are stored or replayed (`/log`, handoff), so raw tags never show.

## Calls I made (check these)
- Digit answers instantly, no Enter. To start a typed reply with a digit, the buffer must be non-empty first (type a space).
- Max 4 options.
- The fallback never numbers anything (anti-goal: no invented options).

## Left to the builder
- Exact box colors and wrapping width.
- Where the pending ask lives (shell state vs prompter attribute).

## Tests
- `parse_ask`: block with options, `*` recommended, no options, no block + trailing `?`, no question at all, malformed block.
- `format_ask_box` output under `NO_COLOR`.
- Reply-style string contains the `<ask>` instruction.
