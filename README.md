# Deterministic Local Assistant (RAT)
<p align="center">
  <strong>A document assistant for macOS: search your files, ask questions with page citations, translate English and Vietnamese, and make study quizzes.</strong>
</p>

<p align="center">
  <a href="https://github.com/Thundercok/deterministic-local-assistant/actions/workflows/ci.yml"><img src="https://github.com/Thundercok/deterministic-local-assistant/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status" /></a>
  <a href="https://www.python.org/"><img src="https://img.shields.io/badge/Python-3.11%2B-blue.svg?style=flat-square" alt="Python 3.11+" /></a>
  <a href="https://developer.apple.com/metal/"><img src="https://img.shields.io/badge/Platform-macOS%20(Apple%20Silicon)-black?style=flat-square" alt="macOS Apple Silicon" /></a>
  <a href="https://react.dev/"><img src="https://img.shields.io/badge/Web%20desk-React%20%2F%20TypeScript-5b774e?style=flat-square" alt="React and TypeScript web desk" /></a>
  <a href="https://www.riverbankcomputing.com/software/pyqt/"><img src="https://img.shields.io/badge/Native%20desk-PyQt6%20%2F%20Qt%20Quick-41CD52.svg?style=flat-square" alt="PyQt6 native desk" /></a>
</p>

<p align="center">
  <img src="docs/images/web_desk_home.jpg" alt="RAT Desk home screen: the Chuột chat box on a paper background with leaves and flowers" width="85%" />
</p>

> [!IMPORTANT]
> RAT has two separate parts. The **Python app** does its work on your Mac by default, with a few online exceptions.
> The new **web desk** sends text to Google Gemini for chat, questions, translation and quizzes.
> See [Privacy & Data Boundaries](#4-privacy--data-boundaries).

---

## Contents

- [Overview](#1-overview)
- [Current Status](#current-status)
- [Visual Preview](#visual-preview)
- [What RAT Actually Does](#2-what-rat-actually-does)
- [Architecture](#3-architecture)
- [Privacy & Data Boundaries](#4-privacy--data-boundaries)
- [Standalone Use & Integration Boundary](#5-standalone-use--integration-boundary)
- [Getting Started](#6-getting-started)
- [Usage](#7-usage)
- [Testing & Reliability](#8-testing--reliability)
- [Current Scope & Known Limitations](#9-current-scope--known-limitations)
- [Roadmap](#10-roadmap)
- [License](#11-license)

---

## 1. Overview

RAT helps you find, read and ask about your own documents. Its mascot, Chuột ("mouse" in Vietnamese), speaks Vietnamese.

- **Web desk (RAT Desk)**: the new look, built with React and TypeScript. It runs in the browser on files you add to it.
- **Python app**: a menu-bar app with a global hotkey and a native desk (PyQt6 / Qt Quick), a command-line tool, and an MCP server for agents. It searches folders on your Mac.

The web desk has its own search code. Its screens do not use the Python engine, its index or its local models yet. The web server has a first bridge to the Python CLI (`/api/rat/exec`), but no screen you can open calls it.

## Current Status

As of 3 December 2026:

| Part | State |
|---|---|
| Python app and CLI | Works. The full test suite passes in CI on macOS. |
| Web desk: adding files, search, page reader, notes, `/rat` commands | Works in development mode, without any API key. |
| Web desk: chat, questions, translation, quizzes | Needs a Gemini API key. Not available offline. |
| Web desk: `npm start` (production mode) | Broken. See [Known Limitations](#9-current-scope--known-limitations). |
| Web desk calling the Python CLI | Started. The server route exists, but it is not connected to the screens. |
| Floating window for the web desk | Prototype with a hotkey. Not packaged as an app yet. |
| Workbench screens (`src/views/`) and reasoning harness | Code is in the repository, but the app does not open it. |

---

## Visual Preview

### Web desk

The desk opens as one small chat box. When you type something, a sheet opens above it with the right tool. There is a cream paper look for day and a lantern look for night. The screens below use a small sample file.

<p align="center">
  <img src="docs/images/web_desk_search.jpg" alt="Search result on the web desk with the page number and matching text" width="48%" />
  <img src="docs/images/web_desk_lantern.jpg" alt="The same desk in the night look" width="48%" />
  <br>
  <em>Left: search result with its page · Right: night look</em>
</p>

<p align="center">
  <img src="docs/images/web_desk_reader.jpg" alt="Page reader open at the matching page with the search words highlighted" width="85%" />
  <br>
  <em>Page reader, opened from a search result, with the search words highlighted</em>
</p>

<details>
<summary><strong>Native desk (PyQt6), screenshots from November 2026</strong></summary>

These were added on 14 November 2026. The answer screen has changed since then.

<p align="center">
  <img src="docs/images/omnibar_search.png" alt="Native desk search" width="85%" />
</p>
<p align="center">
  <img src="docs/images/document_desk.png" alt="Native document desk" width="48%" />
  <img src="docs/images/chat_assistant.png" alt="Native assistant chat" width="48%" />
</p>

</details>

---

## 2. What RAT Actually Does

### Python app

1. **Search**: indexes local folders and combines keyword search (SQLite FTS5) with meaning-based search (vector embeddings).
2. **Documents**: reads text and page numbers from PDF, Word, PowerPoint, Excel and source files.
3. **Questions**: answers with a small local model through Ollama or MLX.
4. **Translation**: English and Vietnamese models that run on your Mac.
5. **Quizzes**: keeps a question only if its quote is found in the source text.
6. **Mac actions**: global hotkey, opening apps and files.
7. **Code review and health checks** from the command line.

### Web desk

1. **Files**: PDF, Markdown, TXT, JSON and CSV. Only the first 60 pages of a PDF are read. Scanned pages have no text, because there is no OCR.
2. **Search**: ranks pages by keywords and by similar spelling, in the browser. It does not use an embedding model.
3. **Page reader**: opens the matching page and highlights the words you searched for.
4. **Chat**: with no files added, Gemini replies and suggests a tool. Without a key, Chuột shows a fixed message and the same tools.
5. **Questions, translation, quizzes**: written by Gemini. Each answer to a question is compared with the source pages by word overlap and by the numbers in it. This is a rough check, not proof that the answer is right. Translations and quizzes are not checked.
6. **Notes**: save answers and excerpts, and download them as Markdown.

---

## 3. Architecture

```
deterministic-local-assistant
│
├── Web desk (React + TypeScript)
│   ├── server.ts             Express server: Gemini routes, and routes for the Python CLI and the harness
│   ├── src/App.tsx           Main screen and state
│   ├── src/components/       Chuột's card, input box, reader, translate, quiz, notes
│   ├── src/engine/           Search, input routing, slash commands, file reading
│   └── src/views/, src/transport/, src/state/
│                             Workbench screens, not opened by the app yet
│
├── Python app
│   ├── main.py               Entry point for the desk and the CLI
│   ├── rat/os/               Menu-bar app, hotkey, crash protection, health checks
│   ├── rat/ui/               Native desk (PyQt6 & Qt Quick)
│   ├── rat/engine/           Search, local models, translation, quizzes, verification
│   ├── rat/crawler/          File reading, indexing, SQLite storage
│   ├── rat/kernel/           Registered operations used by the desk, CLI and MCP server
│   └── reasoning/            Reasoning runtime
│
├── tests/                    Python tests
├── tools/                    Build and measurement scripts
└── docs/                     Plans and images
```

---

## 4. Privacy & Data Boundaries

### Python app

Indexing and search run on your Mac. Text can leave your Mac in these cases:

- **Translation**: the default setting, `automatic`, uses the local models first. It uses Google's online translation if the models are missing, or if the languages are not English and Vietnamese. Online services can also step in when a translation fails. Choose the `local` setting to never go online.
- **Document questions** (such as the `ask` command): if the local model cannot answer and a Gemini or OpenAI key is set, text from your files goes to that provider (up to 12,000 characters for `ask`).
- **Web reading**: opens a public page when you ask for it.

### Web desk

- **Any message when no files are added**: a message that is not a translation, quiz, note, library or `/rat` command goes to Gemini. This includes `tìm:` searches.
- **Questions**: sends your question and the text of the matching pages (up to 4) to Gemini.
- **Translation**: sends the text you translate to Gemini. English text of 18 words or more, with no question mark at the end, is treated as a translation request. This can happen without typing `dịch:`.
- **Quizzes**: sends up to the first 12 pages of the document to Gemini, at most 1,600 characters each.
- **Search (with files added), reader, notes and `/rat` commands**: run in the browser.
- **Storage**: files and notes are kept in the browser's `localStorage`, unencrypted.
- **Fonts**: loaded from Google Fonts.
- **Network**: the server listens on `127.0.0.1`, so only your Mac can reach it. There is no login. Setting `HOST=0.0.0.0` opens it to every device on your network, so do that only on a network you trust.
- **Python commands**: `/api/rat/exec` runs RAT commands from a fixed list, and anything that can reach the server can call it. Some of them change things, such as `runs pause` and `tool run`. It only works when the server's Python has RAT's packages installed.
- **Harness**: `/api/harness/run` sends the request to `HARNESS_API_URL` if you set it. If that is not set or fails, it uses Gemini when a key is set. The current screens do not call it.

---

## 5. Standalone Use & Integration Boundary

RAT runs on its own and does not need any other repository in this GitHub profile to be open.

- **Standalone mode:** run the desk or the CLI directly from this repository.
- **Agent mode:** use the JSON CLI output or connect an MCP client to the stdio server.
- **Extension mode:** other projects can offer their own tools through documented contracts. They should not need to import RAT internals.

RAT does not install or turn on other projects by itself.

---

## 6. Getting Started

```bash
git clone https://github.com/Thundercok/deterministic-local-assistant.git
cd deterministic-local-assistant
```

### Python app

You need macOS (Apple Silicon recommended), Python 3.11+ and [`uv`](https://github.com/astral-sh/uv).

```bash
uv sync
```

### Web desk

You need [Bun](https://bun.sh) and Node.js 22.13 or newer.

```bash
bun install --frozen-lockfile
```

A Gemini key is only needed for chat, questions, translation and quizzes. Copy the example file and put your key in `.env` (git ignores it):

```bash
cp .env.example .env
```

The server does not read `.env` by itself. Load it in the same terminal before starting:

```bash
set -a; source .env; set +a
```

The other settings in `.env.example` are optional. `PORT` and `HOST` choose where the server listens. `RAT_PYTHON_BIN` and `RAT_CLI_ENTRY` choose how the server starts the Python CLI; set both together, for example `.venv/bin/python` and `main.py`. `HARNESS_API_URL` and `HARNESS_API_TOKEN` point to an outside reasoning service.

The Python app also reads `GEMINI_API_KEY`. Use a different terminal for it if you do not want it to use Gemini.

---

## 7. Usage

### Web desk

```bash
bun run dev
```

Then open `http://localhost:3000`.

| Type this | What it does |
|---|---|
| A question | Answers from your files, with the page |
| `tìm: <words>` | Searches your files |
| `ghi chú: <text>` | Saves a note |
| `dịch: <text>` | Translates between English and Vietnamese |
| `quiz: <topic>` | Makes a quiz from a document |
| `/rat status`, `/rat search`, `/rat dedup`, `/rat tools` | Runs a command on the desk |

Keys: `⌘K` or `/` goes to the input box, `⌘1` to `⌘3` open a search result, and `Esc` goes back or hides the desk.

### Floating window (prototype)

Shows the web desk in a small window that stays on top of other apps. It needs the Python app and the web desk to be set up, and it starts the web server by itself.

```bash
uv run --with pyobjc-framework-WebKit python tools/float_prototype.py
```

Press `⌥⇧Space` to show or hide it. This does not work while the native desk is running, because both use the same hotkey. To quit, use the 🐭 icon in the menu bar. It uses port 3987, so files and notes added at `localhost:3000` do not appear in it.

### Native desk

```bash
# Open the desk
uv run python main.py

# Open PDF mode
uv run python main.py quick-pdf
```

The default hotkey is `⌥⇧Space` for the desk and `⌥⇧R` to read the selected text.

### CLI Commands

```bash
# Index folders
uv run python main.py index

# Search
uv run python main.py search "báo cáo tài chính quý 3"

# Ask about an indexed document
uv run python main.py ask "contract_2026.pdf" "What are the payment terms?"

# Chat offline with one indexed file, using a local MLX model
uv run python main.py ask-file /path/to/doc.pdf --model-path /path/to/mlx-model

# Find duplicate files and document versions
uv run python main.py dedup

# Review code (local changes or a GitHub pull request)
uv run python main.py review
uv run python main.py review 5 --repo owner/repo

# Show index status, or run health checks
uv run python main.py status
uv run python main.py doctor
```

### Using RAT from an agent

People and agents such as Claude Code can call the same CLI. In examples below, `rat` is shorthand for `uv run python main.py` from the repository root; it is not a separately installed executable by default. With `--json`, supported commands print one JSON object to stdout:
`{"schema": "rat.cli/1", "command", "argv", "ok", "exit_code", "data", "view"}`. Agents parse
`data`. `view` is the ViewSpec used for display; logs go to stderr. Nothing asks for input interactively.

Exit codes: `0` ok · `1` failed · `2` invalid command · `3` refused on purpose (the label desk is locked
because the run's `analyze.py` has not run, the named run is not the active one, or a research MLX job is running).

```bash
rat runs status --json            # active run, current step, elapsed time, estimated time left, MLX jobs
rat runs list --json
rat runs pause <run> --json       # SIGSTOP the job tree; <run> is required and must be the active run
rat runs resume <run> --json      # SIGCONT
rat papers add <pdf>... --json    # copy into ~/.rat/papers and index
rat papers ask "<question>" --json  # answer + citations [{n, file, page, snippet}]
rat labels --json                 # which runs are open or locked for labelling
rat labels export <run> --json    # human labels from ~/.rat/labels/<run>.jsonl
rat labels report <run> --json    # Cohen's κ and the confusion matrix
rat tool list --json              # RAT's registered operations
rat tool run <operation> --args '{...}' --json
rat ui <command>                  # open the same command as a view in the desk
rat mcp                           # run RAT's core tools as an MCP stdio server
rat native-sync "<query>"         # sync local hits & stale-revision supersedes links into Native (withnative/native)
```

For MCP clients (Claude Code, Cursor, Native), point stdio transport to:

```json
{
  "command": "uv",
  "args": ["run", "--directory", "/path/to/deterministic-local-assistant", "python", "main.py", "mcp"]
}
```

The run monitor only reads `audit/*/run.log` and the process table. The monitored research workflow is intentionally decoupled from RAT: it does not import RAT, so its execution does not depend on the desktop assistant being open. Only explicit `pause`/`resume` commands act on a run. The human-oriented commands (`search`, `ask-file`, and others) remain available; agents should prefer the structured `rat tool run` interface.

---

## 8. Testing & Reliability

```bash
# Python: full suite, as CI runs it
QT_QPA_PLATFORM=offscreen QT_QUICK_BACKEND=software uv run pytest -q

# Web desk: tests and type check
bun run test
bun run lint
```

CI runs the Python suite on macOS for every push and pull request to `main`. It does not check the web desk yet.

Last local run, 2 December 2026: 1512 Python tests passed, 5 skipped, 3 expected failures. Web desk, 3 December 2026: 12 of 12 tests passed and the type check was clean. The 5 storage tests in `src/storage/` also pass, but `bun run test` does not run them.

---

## 9. Current Scope & Known Limitations

### Web desk

- **`npm start` crashes**: the route `app.get('*')` in `server.ts` is not valid in Express 5. Use `bun run dev`.
- **`bun run build` can delete files**: it empties `dist/` first, and the Mac app build (`tools/build_app.sh`) uses the same folder. Move anything you need out of `dist/` before building.
- **The health route can be wrong about Python**: `/api/health` says the Python bridge is ready when it finds `main.py`, even if Python cannot run it.
- **The Python bridge stops any command after 12 seconds.**
- **Match scores can go above 100%** in search results.
- **All three step stickers turn green on a plain search**, even though no answer was checked.
- **Browser storage is limited**: a large library may not be saved, and the app does not warn you.

### Python app

- **macOS first**: the menu-bar app and hotkeys need macOS.
- **Model size depends on memory**: 16 GB is a practical start for small local models.
- **Packaged app not proven**: installing the `.app` on a clean Mac has not been tested.

---

## 10. Roadmap

- [ ] Connect the web desk screens to the Python CLI bridge.
- [ ] Serve `/api/ask`, `/api/translate` and `/api/quiz` from the Python engine, so the web desk can work without Gemini.
- [ ] Fix `npm start` and the shared `dist/` folder of the web desk.
- [ ] Check the web desk in CI.
- [ ] Remove hardcoded user preferences from the Python config.
- [ ] Separate the background file watcher from the desk.
- [ ] Export health reports with JSON schema validation.
- [ ] Expand the CLI beyond macOS.

---

## 11. License

Copyright (C) 2026 Thundercok.

The source code of RAT is released under the [MIT License](LICENSE).

Packaged desktop builds bundle [PyQt6](https://www.riverbankcomputing.com/software/pyqt/), which is licensed under the GPL v3; a distributed `.app` bundle is therefore subject to the GPL v3 as a whole. The offline translation models are OPUS-MT / Argos models under CC-BY-4.0; see `rat/assets/translation/ATTRIBUTION.txt`.
