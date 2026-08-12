> **Out of date.** Written before the RAT / Agent-P split (2026-12-15). The harness (`rat_core`) and Web Desk now live in
> `Thundercok/recursive-agentic-tasking`. Here the package is `agent_p/` and the state dir is `~/.agent-p`
> (`AGENT_P_STATE_DIR`). Sections about `rat_core`, the Web Desk, `bun` and `rat` as the harness command no longer apply.

# RAT

<p align="center">
  <strong>Local-first coding &amp; document workbench: multi-agent worktree races, verified diffs, hybrid document search with page citations, En–Vi translation, study quizzes, and smart notes.</strong>
</p>

<p align="center">
  <a href="https://github.com/Thundercok/agent-p/actions/workflows/ci.yml"><img src="https://github.com/Thundercok/agent-p/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status" /></a>
  <a href="https://react.dev/"><img src="https://img.shields.io/badge/Web%20Desk-v1.0.0%20React%2019%20%2F%20TS-3f624c?style=flat-square" alt="RAT Desk v1.0.0 React 19 and TypeScript" /></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-22%2B-339933?style=flat-square" alt="Node.js 22+" /></a>
  <a href="https://www.python.org/"><img src="https://img.shields.io/badge/Python-3.11%2B%20(CI%203.12)-3776AB?style=flat-square" alt="Python 3.11+ (CI 3.12)" /></a>
  <a href="https://developer.apple.com/metal/"><img src="https://img.shields.io/badge/Desktop-macOS%20PyQt6%20%2F%20MLX-111111?style=flat-square" alt="macOS PyQt6 and MLX" /></a>
</p>

<p align="center">
  <img src="docs/images/web_desk_home.jpg" alt="RAT Desk stationery home surface" width="85%" />
</p>

> [!NOTE]
> RAT ships three coordinated layers in one repository:
> 1. **RAT Desk Web (`v1.0.0`)** — React 19 + TypeScript + Express 5 workbench with a handcrafted linen stationery UI, server-backed local workspace storage, modular external tools, and a live bridge to `rat_core` and the RAT CLI.
> 2. **`rat_core` Orchestrator** — Python multi-agent worktree runner, verifier, quota/vitals ledger, token diet, and interactive terminal shell.
> 3. **Native macOS Desktop (`rat/`)** — PyQt6 / Qt Quick menu-bar assistant, global hotkeys, SQLite FTS5 + embedding search, local MLX/Ollama Q&amp;A, offline En–Vi translation, CLI, and MCP stdio server.


**RAT is a personal AI assistant designed to help its owner get things done through adaptive model selection, tool use, persistent context, and reliable execution.** It is built for daily use by one owner on one Mac. From Dec 11 to Dec 14 2026 it was named Agent-P.

### Install the `rat` command

```bash
uv sync                    # creates .venv with the declared dependencies
zsh tools/install_rat.sh   # writes ~/.local/bin/rat (and p -> rat), a launcher for this checkout
rat                        # opens the desk
```

- `tools/install_rat.sh` refuses to overwrite a `rat` or `p` that is not its own launcher.
- Add `~/.local/bin` to `PATH` if the script says it is missing.

### Upgrading from Agent-P

- `p` still works: the installers point it at `rat`, and the web and Qt desks accept `/p <cmd>` as well as `/rat <cmd>`.
- On first start, `~/.agent-p` moves back to `~/.rat`, and `~/.local/state/agent-p` back to `~/.local/state/rat`.
  The symlink the Agent-P build left at the RAT path is replaced, and a symlink is left at the Agent-P path. Nothing is copied or deleted.
- If both directories are real, nothing is merged; the app logs a warning.
- `AGENT_P_*` environment variables still work: each is copied to `RAT_*` when that name is unset.
- `import agent_p` / `import agent_p_core` still resolve, to `rat` / `rat_core`.
- Project instruction files named `Agent-P.md`, `AGENT_P.md` or `.agent-p/instructions.md` are still read, after `RAT.md` and `.rat/instructions.md`.
- The macOS app bundle identifier is `io.github.thundercok.rat` again. macOS may ask again for Accessibility and other permissions.

---

## Contents

- [Overview](#1-overview)
- [Current Status](#current-status)
- [Visual Preview](#visual-preview)
- [What RAT Does](#2-what-rat-does)
- [Architecture](#3-architecture)
- [Privacy &amp; Data Boundaries](#4-privacy--data-boundaries)
- [Standalone Use &amp; Integration Boundary](#5-standalone-use--integration-boundary)
- [Getting Started](#6-getting-started)
- [Usage](#7-usage)
- [Testing &amp; CI/CD](#8-testing--cicd)
- [Current Scope &amp; Known Limitations](#9-current-scope--known-limitations)
- [Roadmap](#10-roadmap)
- [License](#11-license)

---

## 1. Overview

RAT combines a calm, tactile stationery workspace with deterministic local tooling:

- **RAT Desk Web (`v1.0.0`)**: Starts as a compact Companion Card with watercolor/ink-blot hover contours and unfolds via a paper-tear transition into a full-height workbench. Supports multi-agent `rat_core` races with inline verified diffs and safe two-step patch undo, live execution trace and vitals drawers, randomized editorial rubber-stamp status badges (`VERIFIED` / `DRAFT` / `REJECTED`), unified English slash commands, and toggleable modular tools (Documents, Notes, En–Vi Translation, Quizzes).
- **`rat_core` Python Bridge**: Exposes live orchestration (`/api/rat-core/*`) and safe CLI execution (`/api/rat/exec`) directly to the web desk while remaining runnable standalone as a terminal shell (`rat_core`).
- **Native macOS App &amp; CLI (`rat/`)**: Menu-bar resident assistant with global hotkeys, hybrid FTS5 + vector search over local folders, local MLX/Ollama document Q&amp;A, offline En–Vi translation, and an MCP stdio server for external coding agents.

## Current Status

As of 7 December 2026 (`v1.0.0`):

| Area | State |
|---|---|
| Web Desk (`v1.0.0`) UI, workbench, modular tools &amp; `/rat` commands | Working in both development (`bun run dev`) and production (`npm run build && npm run start`). |
| Web Desk ↔ `rat_core` &amp; Python CLI bridge | Connected end-to-end: live races, verified diffs, undo patch check/apply, quota/vitals telemetry, history, evolve, and `/rat` commands. |
| Workspace persistence | Server-backed local JSON workspace (`.rat_workspace.json`) with automatic browser `localStorage` fallback and JSON export/import. |
| Web Desk AI features (chat, doc Q&amp;A, translation, quizzes) | Uses local Python/`rat_core` when available; falls back to server-side Gemini routes when `GEMINI_API_KEY` is configured. |
| `rat_core` Python core &amp; shell | Working; pure-Python unit &amp; guardrail suite runs on Linux CI (`ubuntu-latest`, Python 3.12). |
| Native macOS PyQt6 app, CLI &amp; MCP server | Working; full desktop test suite runs on macOS CI (`macos-latest`, Python 3.12). |
| GitHub Actions CI/CD | 3 automated jobs: Web Desk (lint, 61 tests, Vite build, live Node 22 health &amp; SPA smoke test), Linux `rat_core` tests, and macOS desktop suite. |

---

## Visual Preview

### Web Desk

The desk opens on a woven linen canvas with a warm cream paper look for day and candlelit bark parchment for night.

<p align="center">
  <img src="docs/images/web_desk_search.jpg" alt="Search result on the web desk with page number and matching snippet" width="48%" />
  <img src="docs/images/web_desk_lantern.jpg" alt="RAT Desk in dark candlelit theme" width="48%" />
  <br>
  <em>Left: hybrid search result with page citation · Right: dark theme</em>
</p>

<p align="center">
  <img src="docs/images/web_desk_reader.jpg" alt="Page reader open at the matching page with highlighted query terms" width="85%" />
  <br>
  <em>Page reader opened from a search hit with matched terms highlighted</em>
</p>

<details>
<summary><strong>Native desk (PyQt6), screenshots from November 2026</strong></summary>

<p align="center">
  <img src="docs/images/omnibar_search.png" alt="Native desk search" width="85%" />
</p>
<p align="center">
  <img src="docs/images/document_desk.png" alt="Native document desk" width="48%" />
  <img src="docs/images/chat_assistant.png" alt="Native assistant chat" width="48%" />
</p>

</details>

---

## 2. What RAT Does

### Web Desk (`v1.0.0`)

1. **Multi-Agent Coding &amp; Race Flow**: Run single-lane or parallel multi-agent `rat_core` tasks in isolated git worktrees with live progress rails, inline verified diffs, and two-step conflict-checked patch undo.
2. **Stationery Conversation Stream**: Dashed `ASK` and reply slips with dynamic ink-pad rubber stamps (`VERIFIED`, `DRAFT`, `REJECTED`) that animate on status updates, lift on bubble hover, and randomize their tilt subtly per stamp.
3. **Command Palette &amp; Slash Commands**: Unified English commands (`/rat status`, `/rat search`, `/rat dedup`, `/rat tools`, `/rat doctor`, etc.) backed by `/api/rat/exec` with clean browser fallbacks when Python is unavailable.
4. **Modular External Tools**: Toggleable drawer panels for **Documents** (PDF, Markdown, TXT, JSON, CSV; hybrid keyword + fuzzy search with capped 0–100% match scores and highlighted page reader), **Notes** (Markdown notes with export), **Translate** (En–Vi), and **Quizzes**.
5. **Vitals &amp; Trace Inspection**: Inspect per-message execution traces, candidate race outcomes, quota telemetry, and 5-signal chat health vitals without cluttering the writing surface.

### `rat_core` &amp; Native Python App

1. **Worktree Orchestration (`rat_core`)**: Isolated git worktree execution, multi-agent racing, verification verdicts, permission rules, token diet, quota sync, and an interactive terminal shell.
2. **Hybrid Local Search (`rat/`)**: Indexes local folders with SQLite FTS5 + vector embeddings across PDF, Word, PowerPoint, Excel, and source files.
3. **Local Q&amp;A &amp; Translation (`rat/`)**: Local Ollama/MLX document Q&amp;A, offline En–Vi translation models, quote-grounded study quizzes, macOS global hotkeys, and an MCP stdio server.

---

## 3. Architecture

Package boundaries, entry points, startup bootstrap and CI jobs are described in [ARCHITECTURE.md](ARCHITECTURE.md).

```text
rat
│
├── Web Desk v1.0.0 (React 19 + TypeScript + Express 5)
│   ├── server.ts                 Express 5 entry point (Vite dev middleware & dist-web/ prod server)
│   ├── server/                   env.ts, gemini.ts, localStore.ts, ratCoreBridge.ts, aiRoutes.ts
│   ├── src/App.tsx               Top-level desk orchestration (Companion Card <-> Workbench)
│   ├── src/components/           ConversationView, MessageComposer, RubberStamp, QuietStatusBar,
│   │                             CommandPalette, ExecutionTraceDrawer, VitalsDrawer, etc.
│   ├── src/engine/               Workspace store, slash commands, ratCoreBridge, hybrid search,
│   │                             raceProgress, markdown preview, and unit tests (*.test.ts)
│   ├── src/hooks/                Workspace persistence & rat_core synchronization hooks
│   └── src/tools/                Modular external tool panels (Documents, Notes, Translate, Quiz)
│
├── RAT Core Orchestrator (Python 3.11+ / 3.12)
│   └── rat_core/                 Multi-agent engine, worktrees, verifier, vitals, quota sync,
│       ├── adapters/             Agent adapters (Claude Code, Antigravity, Gemini, Ollama)
│       ├── commands/             Modular slash-command registry & handlers
│       └── ui/                   Terminal blocks, dock meter, prompter, and style layer
│
├── Native macOS Desktop & CLI (Python)
│   ├── main.py                   Entry point for PyQt6 desk, CLI, and MCP server
│   ├── rat/                      os/, ui/, engine/, crawler/, kernel/
│   └── reasoning/                Reasoning runtime
│
├── .github/workflows/ci.yml      3-job CI pipeline (web, python-core, python-desktop)
├── packaging/RAT.spec            PyInstaller macOS .app bundle spec
├── tools/                        Build, model preparation, and latency/quality scripts
├── tests/                        Python unit, guardrail, and desktop integration tests
└── docs/                         Architecture contracts, backlog, and visual previews
```

---

## 4. Privacy &amp; Data Boundaries

### Web Desk

- **Local-first by default**: Projects, threads, notes, and document indexes persist to `.rat_workspace.json` on the local host (with browser `localStorage` fallback). `.rat_workspace.json` is gitignored.
- **Optional Gemini API routes**: Chat, document Q&amp;A, translation, and quiz fallbacks only send request payloads to Google Gemini when `GEMINI_API_KEY` is configured on the server. Keys are never exposed to the browser.
- **Environment loading**: `server/env.ts` automatically loads `.env` and `.env.local` without overriding host-provided environment variables.
- **Network binding**: The Express server binds to `0.0.0.0` by default (required for container and Cloud Run health probes). For strict local-only workstation use, set `HOST=127.0.0.1` in `.env` since the local server has no authentication layer and can invoke allowlisted `/api/rat/exec` and `/api/rat-core/*` commands.
- **Fonts**: Typography (`Patrick Hand`, `Be Vietnam Pro`, `JetBrains Mono`) loads from Google Fonts.

### Python App (`rat/` &amp; `rat_core/`)

- Indexing and search run locally. Data only leaves the machine when online translation fallback, cloud coding agents, explicit web reading, or a cloud API key is enabled.

---

## 5. Standalone Use &amp; Integration Boundary

RAT runs standalone from this repository with zero dependency on external sibling repos:

- **Web Desk mode**: Run `bun run dev` (development) or `npm run build && npm run start` (production).
- **Standalone Python / CLI mode**: Run `uv run python main.py` or `rat_core` directly from the repository root.
- **Agent / MCP mode**: Use structured `--json` (`rat.cli/1`) output or connect an MCP client to `python main.py mcp`.

---

## 6. Getting Started

```bash
git clone https://github.com/Thundercok/agent-p.git
cd rat
```

### Web Desk (`v1.0.0`)

Requires **Node.js 22+** and **[Bun](https://bun.sh)**.

```bash
bun install --frozen-lockfile
cp .env.example .env
```

Edit `.env` to optionally add `GEMINI_API_KEY`, set `HOST=127.0.0.1` for loopback-only local use, or point `RAT_PYTHON_BIN` / `RAT_CLI_ENTRY` to a custom Python environment. `server/env.ts` loads `.env` automatically on startup.

### Python (`rat_core` &amp; Native Desktop)

Requires **Python 3.11+** (3.12 pinned in CI) and **[`uv`](https://github.com/astral-sh/uv)**.

```bash
# Full desktop + core environment (macOS recommended)
uv sync --python 3.12 --group dev
```

---

## 7. Usage

### Web Desk

```bash
# Development (Express + Vite middleware on port 3000)
bun run dev

# Production build (outputs to dist-web/) and Node 22 server
npm run build
NODE_ENV=production npm run start
```

Open `http://localhost:3000`.

| Shortcut / Input | Action |
|---|---|
| `Shift+Tab` | Cycle composer mode (`build`, `plan`, `architect`, `ask`) |
| `⌘K` | Open Jump &amp; Command Palette |
| `⌘⇧R` | Toggle parallel multi-agent `race` mode |
| `/rat status`, `/rat search <q>`, `/rat dedup`, `/rat tools` | Execute structured workspace &amp; CLI commands |
| `Esc` | Dismiss active popover, drawer, or palette |

### Native Desktop &amp; CLI

```bash
# Launch native desk or quick PDF mode (macOS)
uv run --python 3.12 python main.py
uv run --python 3.12 python main.py quick-pdf

# Common CLI commands
uv run --python 3.12 python main.py index
uv run --python 3.12 python main.py search "quarterly report"
uv run --python 3.12 python main.py status
uv run --python 3.12 python main.py doctor
```

### Agent CLI (`rat.cli/1`) &amp; MCP Server

Supported commands with `--json` emit a single structured envelope (`{"schema": "rat.cli/1", "command", "argv", "ok", "exit_code", "data", "view"}`) to stdout with exit codes `0` (ok), `1` (failed), `2` (invalid), and `3` (refused by guardrail).

For MCP clients (Claude Code, Cursor, Native), configure stdio transport:

```json
{
  "command": "uv",
  "args": ["run", "--directory", "/path/to/rat", "python", "main.py", "mcp"]
}
```

### macOS Desktop Bundle

```bash
zsh tools/build_app.sh
```

Builds `dist/RAT.app` (kept completely separate from the web desk's `dist-web/` directory).

---

## 8. Testing &amp; CI/CD

### Local Checks

```bash
# Web Desk: type-check, unit tests (61 tests), and production bundle
bun run lint
bun run test
bun run build

# Pure-Python rat_core & architectural guardrails (Linux / macOS)
uv run --no-project --python 3.12 \
  --with pytest --with rich --with prompt-toolkit --with jsonschema --with httpx \
  pytest -q \
    tests/test_rat_core.py tests/test_agy_usage.py tests/test_command_registry.py \
    tests/test_dock_meter.py tests/test_open_file.py tests/test_permissions.py \
    tests/test_quota_sync.py tests/test_style_layer.py tests/test_turn_display.py \
    tests/test_architecture_anti_overengineering.py

# Full native desktop suite (macOS)
QT_QPA_PLATFORM=offscreen QT_QUICK_BACKEND=software uv run --python 3.12 pytest -q
```

### GitHub Actions Pipeline (`.github/workflows/ci.yml`)

Every push and pull request to `main` (and manual `workflow_dispatch`) runs three parallel jobs:

1. **`web` (`ubuntu-latest`, Node 22 + Bun)**: frozen lockfile install, `tsc --noEmit`, 61 TypeScript unit tests, Vite production build to `dist-web/`, and a live `node server.ts` smoke test verifying both `/api/health` (`"ok":true`) and `/` SPA HTML delivery.
2. **`python-core` (`ubuntu-latest`, Python 3.12 via `uv`)**: fast pure-Python test pass over `rat_core` and anti-overengineering guardrails.
3. **`python-desktop` (`macos-latest`, Python 3.12 via `uv`)**: full PyQt6/MLX desktop and crawler test suite with offscreen Qt rendering.

---

## 9. Current Scope &amp; Known Limitations

- **PDF text extraction in browser**: Reads up to the first 60 pages per uploaded PDF; scanned image-only pages are not OCR'd in the browser.
- **No built-in auth on local Express server**: Keep the server on a trusted network or set `HOST=127.0.0.1` for single-machine use.
- **Native desktop is macOS-first**: Menu-bar resident mode, global hotkeys, and Apple Silicon MLX acceleration target macOS; `rat_core` and the Web Desk run cross-platform on Linux and macOS.

---

## 10. Roadmap

- [x] Connect Web Desk screens to the `rat_core` orchestrator and `/api/rat/exec` Python CLI bridge.
- [x] Fix production `npm run start` (`node server.ts`), Express 5 wildcard routing, and separate `dist-web/` build output.
- [x] Add full Web Desk + Linux `rat_core` + macOS desktop jobs to GitHub Actions CI.
- [x] Standardize UI and slash commands on crisp English with server-backed local workspace persistence.
- [ ] Route `/api/ask`, `/api/translate`, and `/api/quiz` through the local Python engine automatically when no Gemini key is set.
- [ ] Unify remaining async picker routing inside `rat_core/shell.py`.
- [ ] Export health reports with JSON schema validation.

---

## 11. License

Copyright (C) 2026 Thundercok.

The source code of RAT is released under the [MIT License](LICENSE).

Packaged macOS desktop builds bundle [PyQt6](https://www.riverbankcomputing.com/software/pyqt/) (GPL v3); a distributed `.app` bundle is therefore subject to GPL v3 as a whole. Offline translation models are OPUS-MT / Argos models under CC-BY-4.0; see `rat/assets/translation/ATTRIBUTION.txt`.
