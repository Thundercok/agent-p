# Agent-P

A local-first macOS assistant for working with documents and everyday desktop tasks.

Agent-P is the native desktop application in this repository. It is separate from [RAT](https://github.com/Thundercok/recursive-agentic-tasking), the agent harness split into its own repository on 15 December 2026.

## What it does

- Indexes and searches local documents using keyword and vector retrieval.
- Supports document Q&A and page-grounded results.
- Provides offline Vietnamese–English translation.
- Includes a native macOS desktop interface, CLI workflows, and an MCP server.
- Uses local MLX/Ollama models where configured; cloud-backed features require explicit provider configuration.

## Requirements

- Python 3.11 or later.
- macOS for native desktop integration; Apple Silicon is the primary target.
- [uv](https://docs.astral.sh/uv/) for environment management.

## Setup

From the repository root:

```bash
uv sync --python 3.12 --group dev
```

Launch the desktop application:

```bash
uv run --python 3.12 python main.py
```

Run CLI commands:

```bash
uv run --python 3.12 python main.py status
uv run --python 3.12 python main.py search "search terms"
uv run --python 3.12 python main.py quick-pdf
```

## Development

Run the test suite on macOS:

```bash
QT_QPA_PLATFORM=offscreen QT_QUICK_BACKEND=software uv run --python 3.12 pytest -q
```

See the source tree and tests for implementation details. Documentation for the RAT harness and Web Desk belongs to the [RAT repository](https://github.com/Thundercok/recursive-agentic-tasking).

## License

MIT. See [LICENSE](LICENSE).
