"""Carry-over from the pre-rebrand RAT install: env names and state directories.

- Env: a ``RAT_*`` variable is copied to ``AGENT_P_*`` when the new name is unset.
  Nothing is removed and an explicit ``AGENT_P_*`` value always wins.
- State: the old state directory is renamed to its new name, and a symlink is left
  at the old path so older binaries and scripts still resolve it. Nothing is copied
  and nothing is deleted. A directory that exists at both paths is never merged;
  it is reported as a conflict.

Migrations are skipped when the state location is overridden by env or when running
under pytest, so tests never touch the real user state.
"""

from __future__ import annotations

import logging
import os
from pathlib import Path

logger = logging.getLogger("agent_p.legacy")

LEGACY_ENV_PREFIX = "RAT_"
ENV_PREFIX = "AGENT_P_"


def bridge_legacy_env(environ: dict | None = None) -> list[str]:
    """Copy ``RAT_*`` to ``AGENT_P_*`` where the new name is unset. Returns the names set."""
    env = os.environ if environ is None else environ
    copied: list[str] = []
    for key in list(env):
        if not key.startswith(LEGACY_ENV_PREFIX):
            continue
        new_key = ENV_PREFIX + key[len(LEGACY_ENV_PREFIX):]
        if new_key not in env:
            env[new_key] = env[key]
            copied.append(new_key)
    return copied


def migrate_state_dir(legacy: Path, current: Path) -> str:
    """Rename ``legacy`` to ``current`` and leave a symlink at ``legacy``.

    Returns one of:
      ``moved``     renamed now, symlink created
      ``linked``    new dir already present, old path was missing: symlink created
      ``current``   nothing to do (new dir present, old path is a symlink or absent)
      ``conflict``  both are real directories; left untouched
      ``absent``    no legacy data
    """
    legacy_real = legacy.is_dir() and not legacy.is_symlink()
    current_real = current.is_dir() and not current.is_symlink()

    if legacy_real and current_real:
        return "conflict"
    if legacy_real:
        current.parent.mkdir(parents=True, exist_ok=True)
        os.rename(legacy, current)
        legacy.symlink_to(current)
        return "moved"
    if current_real and not legacy.exists() and not legacy.is_symlink():
        legacy.symlink_to(current)
        return "linked"
    if current_real:
        return "current"
    return "absent"


def run_startup_migrations(home: Path | None = None) -> list[str]:
    """Migrate the default state dirs once. Returns the status per directory."""
    if "PYTEST_CURRENT_TEST" in os.environ:
        return []
    home = home or Path.home()
    results: list[str] = []
    targets = []
    if not os.environ.get("AGENT_P_STATE_DIR"):
        targets.append(("state", home / ".rat", home / ".agent-p"))
    if not os.environ.get("WAKEUP_STATE_DIR"):
        targets.append(("wakeup", home / ".local" / "state" / "rat", home / ".local" / "state" / "agent-p"))
    for label, legacy, current in targets:
        try:
            status = migrate_state_dir(legacy, current)
        except OSError as exc:
            logger.error("state migration failed for %s (%s -> %s): %s", label, legacy, current, exc)
            status = f"error:{exc}"
        if status == "conflict":
            logger.warning("both %s and %s exist; not merged. Check them by hand.", legacy, current)
        elif status in ("moved", "linked"):
            logger.info("state dir %s -> %s (%s); old path kept as symlink", legacy, current, status)
        results.append(f"{label}:{status}")
    return results
