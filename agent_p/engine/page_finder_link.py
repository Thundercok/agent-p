"""Optional link to the page-finder repo. Agent-P runs without it.

AGENT_P_PAGE_FINDER names its src directory, or "off" to run without it.
"""
from __future__ import annotations

import importlib
import os
from pathlib import Path
import sys

_DEFAULT = Path.home() / "Documents/Github/page-finder/src"


def load():
    """The page_finder package, or None when it is not there."""
    where = os.environ.get("AGENT_P_PAGE_FINDER", "")
    if where == "off":
        return None
    folder = Path(where) if where else _DEFAULT
    if folder.is_dir() and str(folder) not in sys.path:
        sys.path.append(str(folder))
    try:
        return importlib.import_module("page_finder")
    except ModuleNotFoundError as exc:
        if exc.name != "page_finder":
            raise
        return None


page_finder = load()
