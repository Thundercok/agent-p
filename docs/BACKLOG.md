# Backlog

Items agreed but not yet scheduled. Newest first.

## 2026-12-13

### Learned routing, token-saving routes, GitHub context (new, watch after real use)
- Learned router (`agent_p_core/learned_router.py`): Thompson-sampling bandit per task tier (light · routine · complex) over lanes. Reward: turn completed, not rejected, project check not failed; the user's next prompt being a correction re-counts the turn as a failure. Cost: provider tokens / 200k, weight 0.3 (`AGENT_P_BANDIT_COST`). Old evidence decays 0.98 per update in the tier (`AGENT_P_BANDIT_DECAY`). These numbers are untuned.
- Modes (`/router <mode>`, `p router <mode>`, `AGENT_P_ROUTER` wins): `order` (learns nothing), `shadow` (default: routes as before, learns, logs its pick in `routing.jsonl` notes), `learned` (picks among the lanes the usual rules allow, after 5 observations in the tier; ollama only competes for light work). `/router fit` warm-starts from `runlog.jsonl`; `/router reset` clears it. State: `router_bandit.json` in the state dir.
- Token-saving rules in `choose_agent`: (1) sticky lane: when the chat's last turn ran on a stateful lane that still holds a conversation and is healthy, keep it, because a switch resends the history (`AGENT_P_STICKY_ROUTING=0` turns it off); (2) a light question with no local model goes to `agy-cheap` instead of the first premium lane (`AGENT_P_CHEAP_LIGHT=0`).
- GitHub context (`agent_p_core/github_ctx.py`): only for prompts about GitHub work (PR, CI, workflow, issue, release, `#N`). Adds `[GITHUB] owner/name · branch · workflows` read from `.git`. For a question about a failing CI run it fetches the latest run on the branch with `gh` and attaches its failing log lines, compressed locally (cap 6000 chars). In the `github` workspace (folder named github, or one with `projects.json`) a prompt about projects or naming one gets the live project ids. `AGENT_P_GITHUB=0` turns all of it off.
- `/gh`: repo, branch, workflows, last 5 runs and open PRs (needs `gh`); in the `github` workspace, each project's GitHub repo and branch.
- Watch: does shadow mode's pick differ from the fixed order often, and on which tier? Is the correction penalty too noisy (any "try again" counts)? Does sticky routing keep a chat on a lane whose quota is low but still above the floor?
- Not verified: real `gh run view --log-failed` output size and format on the owner's machine; learned mode on real turns.

### Status check against the code (main 70bcd95)
- Done since they were logged: `/projects` (2026-12-09), `/brainstorm` (2026-12-11), the `token_diet.py` split (2026-12-08), lean Claude settings (2026-12-10). Marked below.
- Still open: the real-DB reranker latency test (2026-12-06). `ARCHITECTURE.md` for `agent_p/` vs `agent_p_core/`, the agy `/usage` reset times and the remaining readline keys were done later the same day.
- Grown back: `engine.py` is 851 lines (529 after the 2026-12-08 split), `store.py` 720 (586).

### CI (done)
- `381f977`: the toolbar's budget alert is computed inside the toolbar cache, so `test_toolbar_cache_avoids_repeated_probes` passes again.
- `da53f0e`: the explicit-core-bootstrap work (PR #8, closed unmerged) is on main; the flaky `test_execution_manager_concurrent_queue_cancel_and_view_replay` race is fixed.
- `70bcd95`: the macOS full suite also runs when `agent_p_core/`, `uv.lock` or `.github/workflows/` change, because the Linux core job runs only a fixed list of tests (`test_jobs.py` is not in it).

## 2026-12-11

### Done
- Key step 1: ^T is back to readline (swap letters); mode is Shift+Tab only. Next step (^E → `/steps`, ^G → `/pin`) waits for the owner.
- Long pastes (8+ lines or 800+ chars) show as `[pasted #N · L lines]` and are sent in full. Titles and echoes stay short; the repo radar ignores pasted text. A label recalled from history after a restart is sent as plain text.
- Claude turns skip user-level settings and re-add `~/.claude/CLAUDE.md`: measured 27.0k → 16.6k base context. `AGENT_P_CLAUDE_USER=1` restores user plugins and hooks.

### ~~Idea~~ (done)
- ~~`/brainstorm`: a near-empty subchat for ideation.~~ Done: `/brainstorm [topic · back · promote]` opens an isolated subchat in architect mode (`agent_p_core/commands/cmd_session.py`, `tests/test_tui_features.py::test_brainstorm_isolated_subchat_back_and_promote`).

## 2026-12-10

### Free the shell's standard editing keys (done 2026-12-13)
- Goal: Agent-P's prompt behaves like bash/zsh (readline) and Claude Code, so habits carry over both ways.
- Keep: ^C stop · ^D quit · ^L clear · ^R history search · ^J newline · Shift+Tab mode · ^O switcher · Ctrl-^ and `/-` previous chat.
- Give back to readline, move Agent-P's action to a slash command:

| Key | Standard meaning | Agent-P today | Move to |
|---|---|---|---|
| ^A | line start | agent picker | `/agent` |
| ^E | line end | toggle steps | `/steps` |
| ^P / ^N | history prev / next | project / new chat | `/p` / `/new` |
| ^F | cursor right | file ref picker | `@` (as in Claude Code) |
| ^G | abort | pin | `/pin` |
| ^T | swap 2 letters | mode | Shift+Tab only |
| ^X | prefix (^X^E = edit in $EDITOR) | archive | `/archive` (^X stays inside the ^O picker) |

- Also: add ^X^E (edit prompt in `$EDITOR`); update the dock key hints and `/help`.
- Risk: muscle memory for ^A/^P. Ship with a one-time notice listing the moves.
- Done 2026-12-13: ^A ^E ^P ^N ^F ^G ^X are no longer bound in `agent_p_core/ui/prompter.py`, so prompt_toolkit's readline defaults apply. ^X^E opens the prompt in `$VISUAL`/`$EDITOR` and puts the text back unsent (bash would run it; here it would start a turn). `/steps` mid-turn with folded steps shows or hides the dock tree. Placeholder, dock, `/help` and `/help all` name the commands; a one-time notice (`notice_readline-keys` in the state dir) lists the moves. `@` + Tab was already the file picker. Tests: `tests/test_readline_keys.py`.

### Claude context: real size and auto-rotate (new, watch after real use)
- Found: 58 recent Claude turns read 28M cached tokens; each turn resent 165-218k (~$2). Agent-P's own prompt averaged ~750 chars.
- Cause: `claude --resume` resends the whole CLI chat. Agent-P counted only input+output, so it saw ~3k and never trimmed.
- Fix: Claude turns now record the last call's full context (cache reads included) and cache-read tokens.
- Above `AGENT_P_ROTATE_TOKENS` (default 80k, 0 = off) the next turn starts a fresh CLI chat, fed by Agent-P's recent turns, rolling summary and state block. The card shows `↻ fresh agent chat`.
- Watch: does the agent lose too much (files it had read)? Base cost of a fresh chat is ~30-35k (system, tools, 52 MCP servers).
- Done: lean mode passes `--strict-mcp-config` (plus the project's `.mcp.json` if any); `AGENT_P_CLAUDE_MCP=1` loads all. Base 35.6k → 26.2k.
- Context meter reworked: `SessionTurn.context_tokens` holds only what a CLI reported per model call (Claude `assistant` usage; agy `step_update` agent_response usage, cache reads included). Unknown → no bar, "context size not reported". Sizes before a /trim or /handoff are ignored. Past turns backfilled from raw logs (528 of 623; Gemini, Codex and Ollama stay unknown).
- ~~Next (opt-in only): `--setting-sources project,local` cuts base to 13.2k, but drops user plugins, hooks, user permission rules and possibly `~/.claude/CLAUDE.md`. Measure what is lost first.~~ Done (2026-12-11, see above): now the default, with `~/.claude/CLAUDE.md` re-added through `--append-system-prompt` (`adapters/claude_code.py::_settings_args`); `AGENT_P_CLAUDE_USER=1` loads everything.

## 2026-12-09

### ~~Agent-P reads other projects (read-only)~~ (done)
- Goal: browse and read files in any project catalogued in `~/github/projects.json`.
- Idea: `/projects` lists live projects; `/projects <id> [path]` lists or reads files.
- Confine reads to the project dir; skip `.env` and secret-looking files.
- Done: `agent_p_core/commands/cmd_projects.py` (`/projects <id> [path[:start-end]]`, path confinement, `.env` and credential files blocked; `.env.example` and similar templates allowed). Test: `tests/test_tui_features.py::test_projects_browser_blocks_secrets_and_traversal`.

## 2026-12-08 (parked: harness direction)

### agent_p_core as an agent harness
- Plan in `docs/HARNESS_PLAN.md` (tasks with acceptance checks, adapter protocol, traces, evals, delegation loop, MCP).
- **Parked by owner:** the harness is being built in a separate repo. agent_p_core focuses on being a good agent TUI for now. Revisit later; Phase 1 (adapter protocol) is still worth doing for the TUI's sake.

## 2026-12-08 (after shell overhaul b277627, merged with origin f3fe95d)

### Next shell overhaul: candidates
- ~~**One style layer.**~~ Done: every color now comes from `agent_p_core/style.py` (role-named, honors `NO_COLOR`); `tests/test_style_layer.py` blocks raw codes.
- ~~**One routing path.**~~ Done: `@interactive` registers a line's async picker next to its plain handler; the shell calls `dispatch_command_async` for every line and for ^O/^P/^A. `/pin` hands back `CommandResult.ready_prompt`. `tests/test_one_routing_path.py` keeps picker calls out of `shell.py`.
- ~~**`agy-orch` in the dock.**~~ Done: `CYCLE_AGENTS`, `RUNTIME_MODELS` and the adapter default models are built from one lane table, `agent_p_core/lanes.py`; `tests/test_lanes.py` checks config and adapters name only known lanes.
- ~~**Split `engine.py`.**~~ Done: 982 → 529 lines. Moved out: `intent.py` (routing on the prompt, local confidence), `outcomes.py` (result dataclasses, race scoring), `prompting.py` (missed turns, mode prefix, reply style), `probe.py` (runtime probe), `handoff.py` (trim and handoff). `smooth_bar`/`diff_stats` went to `ui/text.py`; the diff-file regex now lives once in `ledger.DIFF_FILE_RE`. `tests/test_engine_prompt_pinned.py` pins the exact prompts sent.
- ~~**Split `store.py`.**~~ Done: 886 → 586 lines. Quota caches moved to `quota_store.py` (`QuotaCache`, mixed into `WorkspaceStore`); atomic writes to `jsonio.py`.
- ~~**Big modules left:** `token_diet.py` (756).~~ Done in 903c8a0: `token_diet.py` is a 61-line facade over `token_diet_radar.py` (502) and `token_diet_surgical.py` (395). Largest now: `engine.py` (851), `store.py` (720), `runtime.py` (695).

### ~~Verifier number check still finds the agent's own reply~~ (done)
- Claims are now checked only against what the agent did not write (`verifier.evidence_log`); numbers may also come from the prompt. Replayed on 175 stored runs: 40 went from "verified" to "low".
- Watch for noise after real use: numbers inside inline code (`\033`, `id 2038`), thresholds the agent read in an earlier turn of the same conversation, and percentages it worked out itself. Skipping numbers in backticks is the first thing to try if `/why` gets noisy.

### Selected quota highlighted (new)
- `lanes.quota_pool(agent, model)` says which limit a turn uses: `claude`, `agy-claude` or `agy-gemini` (Antigravity counts Claude and Gemini models apart, so the model decides; `agy-orch` uses Gemini).
- Dock: the selected agent's quota is marked `▸` and bold (or `▸ name not synced`). ^A palette: a line under the list shows the quota of the entry under the cursor.
- Fix: the engine charged agy-claude with a pinned Gemini model to the Claude quota; spend now goes to `quota_pool`.

### /env, /do and /f (new, watch after real use)
- `/env` lists keys (values hidden), `/env set KEY` (hidden prompt; `KEY=VALUE` on the line is refused because it lands in prompt history), `/env rm KEY`, `/env edit`. The project's `.env` reaches agent CLIs (via `lifeline.popen`), the project check, `!cmd` and the subshell. Changing it adds `.env` to `.gitignore` and restarts that project's warm agents.
- `/do` lists what the last reply asked for (keys, commands, files it names that exist in the project, links); `/do N` acts (files open in `$EDITOR` at `:LINE`). The turn card shows `→ reply asks for: …` and a `/do` hint; files already listed on the card are not counted again.
- `/f [words]` fuzzy-finds any project file (fzf with preview; git's tracked and new files, ignored ones left out) and opens it in `$EDITOR`. Without fzf: substring matches by number.
- Watch: the card hint may fire on replies that only mention a variable name, a file or a link. If noisy, show it only for keys and runnable commands.
- Later: an fzf picker for `/do` with no number.

### Tune the quiet hint after real use
- `ui/dock.py::_quiet_hint`: 30s threshold rising to 90s (15% of turn age), `· ^C?` after 3 min. Adjust if it cries wolf or stays silent on real stalls.

### ~~Web desk type errors (upstream, not from the merge)~~ (resolved in Web Desk v1.0.0)
- Dead legacy files removed and `tsc --noEmit` now passes with 0 errors in CI (`web` job).

## 2026-12-07

### Verify tonight's UX changes in a real session (do first)
- `/reload`, then: narrow the window (ghost prompts gone? scrollback intact?), check dock rows, `/open` after a real turn, `/allow` after a blocked command, `/trim` (does "low signal %" rise and do turns speed up?).
- If scrollback is lost on narrowing: replace the clear-screen with a precise erase of only the old prompt rows.

### ~~Long turns still feel blind~~ (done in b277627)
- Dock headline now shows elapsed · tokens · step, plus a "quiet Ns" hint.

### Reply style
- `DEFAULT_REPLY_STYLE` in `engine.py` is prepended to every prompt. Watch whether replies get too thin or verifier claims drop; tune or disable via `WAKEUP_REPLY_STYLE`.

### chat-vitals as its own repo (later)
- Only when building for other people. `agent_p_core/vitals.py` is stdlib-only and can be lifted out; `health.py` depends on wakeup's turn store.
- Prior art: Claude Code's status line already shows context %. A public version should lead with what it lacks: correction/thrash/unverified-claim health and cross-tool (Claude Code + Antigravity).

### Old Claude Code history for `chat-vitals`
- `~/.claude/projects/-Users-thundercock2-Documents-Github-chat-vitals` (5.6 MB, 2 chats). Undecided: archive, delete, or keep.

## 2026-12-06

### ~~Clarify or rename `agent_p/` vs `agent_p_core/`~~ (option a done 2026-12-13)
- **Context:** `agent_p/` is the older desktop app (~170 files import it, including all of `tests/`, `experiments/`, `main.py`, packaging). `agent_p_core/` is the newer terminal shell.
- **Options:** (a) add a root `ARCHITECTURE.md` explaining the split (cheap); (b) rename `agent_p/` to a distinct name (large blast radius).
- **Status:** option (a) done: root `ARCHITECTURE.md` (package split, entry points, bootstrap, CI jobs). Option (b), the rename, is not done.

### ~~Break up `dispatch_command`~~ (done in b277627)
- `agent_p_core/commands/dispatch.py` is ~770 lines, mostly one `if` chain. Split into per-command handlers behind a registry keyed by the `SLASH_COMMANDS` table.

### ~~Verify quota sync end to end~~ (done 2026-12-08)
- Live check: claude 79%/43% vs real 79/44; agy-gemini 20/90 vs real 21/89. Found and fixed: the Claude probe returned nothing when `claude -p` exited 1 (max-turns) in the repo folder; it now runs in a temp folder and reads stdout whatever the exit code.
- The prepaid ledger (`.rat_prepaid_quota.json`) is the web desk's own budget, not a provider quota: no sync needed. The file is ignored and not tracked.
- ~~Not done: agy `/usage` prints reset times that Agent-P does not parse yet.~~ Done 2026-12-13: `parse_usage` reads the reset column, `/quota sync` stores it, the quota screen shows the printed reopen time, and a passed reset reopens the window in `effective_agy_quota`.

### Housekeeping
- ~~Run the full test suite on a normal machine.~~ Done 2026-12-08: all pass except `test_semantic_reranker.py::test_reranker_real_db_latency` (latency assert on the real DB).
- ~~Run `npm run build` to confirm the `useWorkspaceStore.ts` rename.~~ Moot: upstream removed `src/state/` (merge f3fe95d).
