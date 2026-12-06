# Backlog

Items agreed but not yet scheduled. Newest first.

## 2026-12-07

### Verify tonight's UX changes in a real session (do first)
- `/reload`, then: narrow the window (ghost prompts gone? scrollback intact?), check dock rows, `/open` after a real turn, `/allow` after a blocked command, `/trim` (does "low signal %" rise and do turns speed up?).
- If scrollback is lost on narrowing: replace the clear-screen with a precise erase of only the old prompt rows.

### Long turns still feel blind
- User picked this; deferred until real-use feedback. Idea: show current step + elapsed + tokens in the dock while running.

### Reply style
- `DEFAULT_REPLY_STYLE` in `engine.py` is prepended to every prompt. Watch whether replies get too thin or verifier claims drop; tune or disable via `WAKEUP_REPLY_STYLE`.

### chat-vitals as its own repo (later)
- Only when building for other people. `rat_core/vitals.py` is stdlib-only and can be lifted out; `health.py` depends on wakeup's turn store.
- Prior art: Claude Code's status line already shows context %. A public version should lead with what it lacks: correction/thrash/unverified-claim health and cross-tool (Claude Code + Antigravity).

### Old Claude Code history for `chat-vitals`
- `~/.claude/projects/-Users-thundercock2-Documents-Github-chat-vitals` (5.6 MB, 2 chats). Undecided: archive, delete, or keep.

## 2026-12-06

### Clarify or rename `rat/` vs `rat_core/`
- **Context:** `rat/` is the older desktop app (~170 files import it, including all of `tests/`, `experiments/`, `main.py`, packaging). `rat_core/` is the newer terminal shell.
- **Options:** (a) add a root `ARCHITECTURE.md` explaining the split (cheap); (b) rename `rat/` to a distinct name (large blast radius).
- **Status:** deferred by owner; no change made.

### Break up `dispatch_command`
- `rat_core/commands/dispatch.py` is ~770 lines, mostly one `if` chain. Split into per-command handlers behind a registry keyed by the `SLASH_COMMANDS` table.

### Verify quota sync end to end
- Compare `/status` against real Antigravity and Claude usage pages.
- `server.ts` keeps a separate prepaid-token ledger (`.rat_prepaid_quota.json`) that rat_core never syncs with; confirm whether that one matters.

### Housekeeping
- Run the full test suite on a normal machine: 13 tests failed only because of sandbox file and network limits (`test_agentic_finder`, `test_frcot`, `test_portability_and_performance`, `test_rat`, `test_semantic_reranker`).
- Run `npm run build` to confirm the `useWorkspaceStore.ts` rename.
