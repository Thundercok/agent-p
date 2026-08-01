# Backlog

Items agreed but not yet scheduled. Newest first.

## 2026-12-08 (parked: harness direction)

### rat_core as an agent harness
- Plan in `docs/HARNESS_PLAN.md` (tasks with acceptance checks, adapter protocol, traces, evals, delegation loop, MCP).
- **Parked by owner:** the harness is being built in a separate repo. rat_core focuses on being a good agent TUI for now. Revisit later; Phase 1 (adapter protocol) is still worth doing for the TUI's sake.

## 2026-12-08 (after shell overhaul b277627, merged with origin f3fe95d)

### Next shell overhaul: candidates
- ~~**One style layer.**~~ Done: every color now comes from `rat_core/style.py` (role-named, honors `NO_COLOR`); `tests/test_style_layer.py` blocks raw codes.
- **One routing path.** `shell.py` intercepts `/c`, `/archived`, `/p`, `/agent`, `/doctor`, `/pin` before `dispatch_command` to run the async pickers, while the registry holds sync twins of the same commands. Let a handler be async and drop the intercept list.
- **`agy-orch` in the dock.** Known to `config.py` and the agent picker, missing from `CYCLE_AGENTS` (^A) and `RUNTIME_MODELS` (`/model`) in `ui/theme.py`.
- **Big modules left:** `engine.py` (982), `store.py` (760), `token_diet.py` (755).

### Tune the quiet hint after real use
- `ui/dock.py::_quiet_hint`: 30s threshold rising to 90s (15% of turn age), `· ^C?` after 3 min. Adjust if it cries wolf or stays silent on real stalls.

### Web desk type errors (upstream, not from the merge)
- `npx tsc --noEmit` fails on `origin/main` too: 17 errors in `ExtensionHost.tsx`, `PreviewWallpaperStage.tsx` (imports deleted `engine/companionState`), `CornerPeekCompanion.tsx`, `DebugLabDrawer.tsx`, `DeskComposer.tsx`. Nothing imports these files; front-end owner to delete or fix.

## 2026-12-07

### Verify tonight's UX changes in a real session (do first)
- `/reload`, then: narrow the window (ghost prompts gone? scrollback intact?), check dock rows, `/open` after a real turn, `/allow` after a blocked command, `/trim` (does "low signal %" rise and do turns speed up?).
- If scrollback is lost on narrowing: replace the clear-screen with a precise erase of only the old prompt rows.

### ~~Long turns still feel blind~~ (done in b277627)
- Dock headline now shows elapsed · tokens · step, plus a "quiet Ns" hint.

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

### ~~Break up `dispatch_command`~~ (done in b277627)
- `rat_core/commands/dispatch.py` is ~770 lines, mostly one `if` chain. Split into per-command handlers behind a registry keyed by the `SLASH_COMMANDS` table.

### Verify quota sync end to end
- Compare `/status` against real Antigravity and Claude usage pages.
- `server.ts` keeps a separate prepaid-token ledger (`.rat_prepaid_quota.json`) that rat_core never syncs with; confirm whether that one matters.

### Housekeeping
- Run the full test suite on a normal machine: 13 tests failed only because of sandbox file and network limits (`test_agentic_finder`, `test_frcot`, `test_portability_and_performance`, `test_rat`, `test_semantic_reranker`).
- ~~Run `npm run build` to confirm the `useWorkspaceStore.ts` rename.~~ Moot: upstream removed `src/state/` (merge f3fe95d).
