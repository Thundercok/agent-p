# Agent-P

**Local-first macOS assistant and document toolkit.** Search your files, ask questions about them, translate En–Vi, and make study quizzes. All of it runs on your Mac.

[![CI](https://github.com/Thundercok/agent-p/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Thundercok/agent-p/actions/workflows/ci.yml)
![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B%20(CI%203.12)-3776AB?style=flat-square)
![macOS](https://img.shields.io/badge/Desktop-macOS%20PyQt6%20%2F%20MLX-111111?style=flat-square)

<p align="center">
  <img src="docs/images/document_desk.png" alt="Agent-P document desk" width="48%" />
  <img src="docs/images/chat_assistant.png" alt="Agent-P assistant chat" width="48%" />
</p>

> [!NOTE]
> Agent-P was split from RAT on 2026-12-15.
> The multi-agent harness (`rat_core`) and the Web Desk now live in
> [`Thundercok/recursive-agentic-tasking`](https://github.com/Thundercok/recursive-agentic-tasking).
> This repo holds only the `agent_p/` package.

## What it does

- **Hybrid search**: SQLite FTS5 plus vector embeddings over local folders. Reads PDF, Word, PowerPoint, Excel and source files. Hits cite the page.
- **Page finder**: `python main.py pages book.pdf "binary search"` lists PDF pages containing every query word, accent-insensitive.
- **Local Q&A**: asks questions about a file or folder with local MLX or Ollama models.
- **Translation**: offline En–Vi models (OPUS-MT / Argos).
- **Study quizzes**: questions grounded in quotes from your documents.
- **Notes**: smart notes saved from answers.
- **Menu-bar desk**: PyQt6 / Qt Quick app with global hotkeys.
- **CLI and MCP**: headless commands, plus an MCP stdio server for coding agents.

## Privacy

- Indexing and search run locally.
- Data leaves the machine only if you turn on online translation fallback, a cloud agent, web reading or a cloud API key.
- State lives in `~/.agent-p`. Set `AGENT_P_STATE_DIR` to move it.

## Install

Needs **Python 3.11+** (CI uses 3.12) and [`uv`](https://github.com/astral-sh/uv). macOS is the main target.

```bash
git clone https://github.com/Thundercok/agent-p.git
cd agent-p
uv sync --python 3.12 --group dev
```

## Use

```bash
uv run python main.py              # open the desk
uv run python main.py quick-pdf    # quick PDF mode
uv run python main.py index        # scan and index folders
uv run python main.py search "quarterly report"
uv run python main.py ask-file <file>
uv run python main.py dedup
uv run python main.py status
uv run python main.py doctor
uv run python main.py review       # multi-lens review of a local diff or GitHub PR
```

### Agent output

With `--json`, supported commands print one envelope to stdout:

```json
{"schema": "rat.cli/1", "command": "...", "argv": [], "ok": true, "exit_code": 0, "data": {}, "view": {}}
```

Exit codes: `0` ok, `1` failed, `2` invalid, `3` refused by guardrail.
The schema id still reads `rat.cli/1`.

### MCP server

```json
{
  "command": "uv",
  "args": ["run", "--directory", "/path/to/agent-p", "python", "main.py", "mcp"]
}
```

### App bundle

```bash
zsh tools/build_app.sh
```

Builds `dist/Agent-P.app`, ad-hoc signed. macOS may ask for Accessibility and other permissions.

## Environment variables

| Variable | Use |
|---|---|
| `AGENT_P_STATE_DIR` | State directory (default `~/.agent-p`) |
| `AGENT_P_DB_PATH` | Index database path |
| `AGENT_P_HOTKEY` | Global hotkey (default `option_shift_space`) |
| `AGENT_P_QUICKLOOK_HOTKEY` | Quick-look hotkey (default `option_shift_r`) |
| `AGENT_P_PROFILE_NAME` | Profile name |
| `AGENT_P_DOCUMENT_MODEL_PATH` | Local document model |
| `AGENT_P_DOCUMENT_MODEL_PRELOAD` | Preload the document model |

## Layout

```text
agent_p/        app, crawler, engine, kernel, os, plugins, research, ui, cli, mcp_server
reasoning/      reasoning runtime
packaging/      AgentP.spec (PyInstaller)
tools/          build, model prep, latency and quality scripts
tests/          unit, guardrail and desktop tests
docs/           plans, audit, backlog, images
main.py         entry point
```

More in [ARCHITECTURE.md](ARCHITECTURE.md) (still partly about the old layout).

## Tests

```bash
QT_QPA_PLATFORM=offscreen QT_QUICK_BACKEND=software uv run --python 3.12 python -m pytest -q
```

CI (`.github/workflows/ci.yml`) runs on macOS and runs each `tests/test_*.py` in its own process.
A file that skips itself (pytest exit 5) counts as a pass.

## Limits

- macOS first: menu bar, hotkeys and MLX target Apple Silicon.

## License

Copyright (C) 2026 Thundercok. Source code is under the [MIT License](LICENSE).

A packaged `.app` bundles [PyQt6](https://www.riverbankcomputing.com/software/pyqt/) (GPL v3), so a distributed bundle is subject to GPL v3 as a whole.
Offline translation models are OPUS-MT / Argos under CC-BY-4.0. See `agent_p/assets/translation/ATTRIBUTION.txt`.
