# Architecture

Agent-P is one Python program with several front doors. This file says where each door starts,
what lives in each package, and what CI runs.
For the product overview see [README.md](README.md). For open work see [docs/BACKLOG.md](docs/BACKLOG.md).

> The multi-agent harness and the Web Desk were split out on 2026-12-15 into
> [`Thundercok/recursive-agentic-tasking`](https://github.com/Thundercok/recursive-agentic-tasking).
> Nothing here imports them.

## Entry points

`main.py` calls `agent_p.main.main()`, which calls `agent_p.app.router.route_request(argv)`.
The router picks one door by the first argument:

| Door | Trigger | Code |
|------|---------|------|
| Desk (Qt Quick) | no argument, `quick-pdf`, a `.pdf` path | `agent_p/ui/quick_app.py` |
| CLI | `search`, `index`, `ask`, `ask-file`, `pages`, `dedup`, `status`, `doctor`, `review` | `agent_p/cli.py` |
| View commands | `runs`, `papers`, `label`, `labels`, `tool`, `ui` | `agent_p/cli_views.py` |
| MCP server | `mcp` | `agent_p/mcp_server.py` |
| Native bridge | `native-sync` | `agent_p/native_bridge.py` |
| Background daemon | `--daemon`, `install-daemon`, `uninstall-daemon` | `agent_p/os/daemon.py`, `agent_p/os/app.py` |
| Shell integration | `init-shell`, `install-shell` | `agent_p/os/shell_integration.py` |

Every door ends in the same engine and kernel, so a feature built once shows up in the desk, the CLI and MCP.

## Packages

| Path | Role |
|------|------|
| `agent_p/app/` | `router.py`: argument routing and resident-app launch. |
| `agent_p/crawler/` | Scans folders, extracts text (PDF, Office, source), chunks it, writes the SQLite index, watches for changes, dedups. |
| `agent_p/engine/` | Search (FTS5 + vectors + rerank), page finder (`book_pages.py`), Q&A, translation, quizzes, notes, verification, completion. |
| `agent_p/kernel/` | The capability layer: `contracts.py`, `registry.py`, `dispatcher.py`, `view_spec.py`, plus one module per capability in `capabilities/` (documents, finder, translation, quiz, smart notes, web, code review, ...). |
| `agent_p/ui/` | PyQt6 controllers and the QML in `ui/quick/`. |
| `agent_p/os/` | macOS glue: hotkeys, menu bar, permissions, single instance, daemon, diagnostics, crash shield. |
| `agent_p/plugins/` | External tool packs and their manifest. |
| `agent_p/research/` | Run, paper and label desks behind the view commands. |
| `agent_p/reasoning/` | Reasoning runtime, strategies and the policy bundle used by the desk. |
| `agent_p/assets/`, `agent_p/bin/` | Mascot, icons, bundled translation models; native helpers (`agent-p-hotkey`, `apple_translate`). |
| `tools/` | Developer scripts: build the app and helpers, fetch pinned models, measure latency and search quality, UI screenshots. |
| `packaging/` | `AgentP.spec` (PyInstaller). |
| `tests/` | One file per area, run one process per file (see CI). |
| `experiments/` | Research scripts and their logged output. Not shipped. |
| `docs/` | Plans, audits and design notes. |

## The capability layer

`agent_p/kernel` is the seam between front doors and the engine.
A capability registers named operations with a JSON schema in a `CapabilityRegistry`.
The MCP server lists those operations as tools, the CLI view commands call them, and the desk's assistant dispatches to them.
Page citations come from one place, `engine/book_pages.py`, so `agent-p pages`, search hits and answers agree.

## State

| What | Where |
|------|-------|
| State dir | `~/.agent-p`, or `AGENT_P_STATE_DIR` |
| Index | `<state dir>/agent_p_index.db` (an old `rat_index.db` is renamed on first start) |
| Config | `<state dir>/config.json` |
| API keys | macOS Keychain, service `io.github.thundercok.agent-p.api` (an old `vn.rat.mini.api` entry is still read) |
| App bundle id | `io.github.thundercok.agent-p` |
| LaunchAgent | `io.github.thundercok.agent-p.daemon` (the old `com.antigravity.rat.daemon` is removed on install) |

## Data leaving the machine

Only on an explicit opt-in: online translation fallback, a cloud agent, web reading, or a cloud API key.
Indexing, search and local Q&A stay on the Mac.

## CI

`.github/workflows/ci.yml` runs on `macos-latest` with Python 3.12 and Qt offscreen.
It runs each `tests/test_*.py` as its own `pytest` process, because several Qt tests crash when they share a process.
Exit code 5 (a module that skips itself) counts as a pass.
Run one file locally with `uv run python -m pytest tests/test_book_pages.py`.

## Build

`tools/build_app.sh` builds the `.app` with PyInstaller using `packaging/AgentP.spec`.
Before it, fetch the pinned models with `tools/prepare_translation_models.py` and `tools/prepare_embedding_model.py`;
their hashes live in `tools/translation_models.lock.json` and `tools/embedding_model.lock.json`.
`tools/build_hotkey.sh` rebuilds `agent_p/bin/agent-p-hotkey` from `tools/hotkey.c`.
