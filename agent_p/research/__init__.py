"""Read-only helpers for the NCKH research repo (run logs, intervention files).

Agent-P reads files from the research repo and never writes into it. Everything Agent-P
produces for research (labels, paper index copies) lives under ``AGENT_P_DIR``.
"""
from __future__ import annotations

import os
from pathlib import Path

DEFAULT_RESEARCH_REPO = Path.home() / "Documents" / "Github" / "multi-step-structured-reasoning"


def research_repo() -> Path:
    return Path(os.environ.get("AGENT_P_RESEARCH_REPO") or DEFAULT_RESEARCH_REPO).expanduser()
