# Split plan: RAT (harness) and Agent-P (desktop assistant)

Status: **plan only. No code has moved.** Written 2026-12-14 from a read of imports, `pyproject.toml`, CI and `server/`.
Lines marked *(verify)* were not checked in code.

## Decision

Option A. Two products, two repos:

| Product | Becomes | Today | Role |
|---|---|---|---|
| **RAT** (Recursive Agentic Tasking, T chosen 2026-12-14) | new repo `rat` | `rat_core/`, `tools/` harness parts | Agent harness: route a prompt to an agent CLI, run in git worktrees, verify, quota/vitals, `rat` terminal shell |
| **Agent-P** | this repo, `agent-p` | `rat/`, `reasoning/`, `main.py` | Personal assistant on one Mac: menu bar, hotkeys, document search with citations, translation, MCP server |

The Web Desk (`server.ts`, `server/`, `src/`, `package.json`, `bun.lock`, `vite.config.ts`, `index.html`, `public/`) **moves to RAT** (decided 2026-12-14).

## Why the seam is clean

- `rat_core` imports nothing from `rat` or `reasoning` (grep: 0 hits).
- `rat` imports `rat_core` in 2 places: `rat/__init__.py` (bare import, no side effects) and `rat/main.py` (`bootstrap.initialize`).
- Tests: 51 files touch only `rat_core`, 107 touch only the desktop, 1 touches both.
- The Web Desk reaches both through subprocesses (`python -m rat.main`, `rat_core.config`, `rat_core.store`), not imports.

## Package names after the split

The current names are inverted from the products. Fix them in the same move.

| Now | After | Note |
|---|---|---|
| `rat_core` | `rat` (in repo `rat`) | harness |
| `rat` | `agent_p` (in repo `agent-p`) | desktop |
| `agent_p`, `agent_p_core` shims | drop `agent_p_core`; the `agent_p` shim dir is replaced by the real package | shims exist for the Dec 11 to 14 Agent-P rename |

`import rat` would change meaning (desktop to harness). Old `import rat` callers break by design. Do the rename on the new repo, not here.

## Coupling to cut (the real work)

1. **Startup import.** `rat/main.py` calls `rat_core.bootstrap.initialize` (legacy env bridge, `~/.agent-p` to `~/.rat` migration). Decide: Agent-P depends on RAT as a package, or each repo owns its own small bootstrap. Prefer the dependency, so migration code lives once.
2. **Shared state dirs.** Both use `~/.rat` and `~/.local/state/rat`. Agent-P needs its own dir, e.g. `~/.agent-p` (the old one, which still exists on this Mac), with a migration. Unpicked: which files in `~/.rat` belong to which side *(verify)*.
3. **`rat` command.** `tools/install_rat.sh` writes `~/.local/bin/rat` for the desk, and `rat_core.cli` also defines `rat`/`wakeup`. After the split `rat` = harness shell and `p` = Agent-P *(verify what each launcher runs today)*.
4. **Project instruction files.** `RAT.md`, `.rat/instructions.md`, `.rat/hooks.json` are harness concepts. Agent-P should read them only if it keeps using the harness.
5. **Dependencies.** `pyproject.toml` has one flat list (PyQt6, MLX, fastembed, ctranslate2 and so on). Harness needs a short list (`rich`, `prompt-toolkit`, `psutil`, `httpx` *(verify)*). Desktop keeps the rest plus `verified-document-intake`.
6. **`uv.lock`.** Regenerate in each repo. `uv.lock` pins `verified-document-intake` at `e4e193b`; re-lock in Agent-P.
7. **CI.** `ci.yml` has a path filter for `rat/|rat_core/|agent_p/…` and a fixed list of ~40 pure-Python core tests. Split into two workflows; the core list becomes the harness repo's whole suite.
8. **Packaging.** `packaging/RAT.spec`, `tools/build_app.sh`, bundle id `io.github.thundercok.rat` stay with the desktop, and the bundle id must change (macOS will ask for Accessibility again, as after the last rename).
9. **Docs.** `ARCHITECTURE.md`, `docs/HARNESS_PLAN.md`, `docs/RESOURCE_POLICY.md`, `docs/CONTRACT.md` go to RAT; `docs/VISION.md`, `product_plan.md`, UI plans stay.

## Files by destination (first pass)

| To RAT repo | Stay in Agent-P |
|---|---|
| Web Desk: `server.ts`, `server/`, `src/`, `package.json`, `bun.lock`, `tsconfig.json`, `vite.config.ts`, `index.html`, `public/`, `dist-web/` | |
| `rat_core/` | `rat/` (renamed `agent_p/`), `reasoning/`, `main.py` |
| 51 core-only tests | 107 desktop-only tests |
| `docs/HARNESS_PLAN.md`, `RESOURCE_POLICY.md`, `CONTRACT.md` | `docs/product_plan.md`, `ui_overhaul_*`, `VISION.md` |
| `tools/routing_report.py` *(verify)* | `tools/` build, hotkey, model and UI-shot scripts |
| The 1 mixed test: decide per test | |

## Web Desk consequences (decided: moves to RAT)

- Its main path is already harness-only: `server/ratCoreExecutors.ts` spawns `rat_core.application`, and the diagnostics and `dietStore.ts` import `rat_core.*`. These need only the `rat_core` to `rat` rename.
- **One coupling back to the desktop:** `/api/rat/exec` in `server/ratCoreExecutionRoutes.ts` runs the desktop CLI (`main.py`, else `python -m rat.main`, via `detectPythonRunner` in `server/ratCoreExecutors.ts`) and relays the `rat.cli/1` envelope. After the split that CLI is Agent-P's.
  - Cleanest: RAT calls the `p` / `agent_p` CLI as an optional external tool (env `RAT_CLI_BIN`-style override already exists), and the Web Desk works without it.
  - Check which Web Desk features need it (document search, quizzes, notes) and mark them "needs Agent-P" in the UI. *(verify)*
- The `rat.cli/1` schema name belongs to the desktop CLI; keep it or version it as `agent-p.cli/1` with a compat window.
- `server/legacyEnv.ts` (`AGENT_P_*` to `RAT_*`) goes with RAT.
- CI: the `web` job moves to RAT's workflow. Agent-P keeps only the Python jobs.
- Node 22 and bun leave Agent-P's toolchain, so its CI and README get simpler.
- The README's "three layers" becomes: RAT = Core + Web Desk; Agent-P = native desktop + CLI + MCP server.

## Order of work

1. ~~Pick the T and repo names~~ Done: Tasking; repos `rat` and `agent-p`.
2. Web Desk goes with RAT. Decide how `/api/rat/exec` reaches the Agent-P CLI.
3. Create `rat` repo with `git filter-repo` from `rat_core/` plus its tests and docs, to keep history. Do not touch this repo yet.
4. In the new repo: rename `rat_core` to `rat`, trim `pyproject.toml`, port CI, get its suite green per file (`python -m pytest <file>`; the whole-suite run is unreliable).
5. In this repo: add `rat` as a dependency, delete `rat_core/`, rename `rat/` to `agent_p/`, update imports, state dir, launchers, bundle id, CI.
6. Run the desktop suite per file; compare with the baseline of 2079 passed, 2 failed (`test_reranker_real_db_latency` and one other).
7. Update `~/github/PROJECTS.md`, `projects.json`, `CLAUDE.md` and `AGENTS.md`.
8. Tag both repos before and after; keep this repo's pre-split tag for rollback.

## Open questions

- **Web Desk to desktop CLI:** how `/api/rat/exec` finds Agent-P (env var, `PATH`, or dropped).
- **Does Agent-P need RAT at all?** If the desktop only calls `bootstrap.initialize`, a copy of that one function removes the dependency.
- **Where is the `p` alias?** README says `p` is a launcher for `rat` today.
- **Repo visibility and names:** `Thundercok/rat` availability, public or private.
- **Back-compat window:** how long `~/.agent-p`, `AGENT_P_*` and `/p` keep working.

## Risks

- Third rename in 4 days (Agent-P on Dec 11, back to RAT on Dec 14): the migration code already has two layers of aliases. Do not add a third; remove the old ones in the split.
- 279M of model files sit under `rat/assets` and `tools/*.lock.json`; they stay with the desktop.
- Whole-suite test runs hide failures; use per-file runs.
