# Backlog

Items agreed but not yet scheduled. Newest first.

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
- Run `git rm --cached .rat_prepaid_quota.json` (now in `.gitignore`, still tracked).
- Run the full test suite on a normal machine: 13 tests failed only because of sandbox file and network limits (`test_agentic_finder`, `test_frcot`, `test_portability_and_performance`, `test_rat`, `test_semantic_reranker`).
- Run `npm run build` to confirm the `useWorkspaceStore.ts` rename.
