"""Agent-P Core — benchmark-gated multi-agent harness (adapters, worktree, runlog, verifier)."""

# Pre-rebrand RAT env names and state dirs are carried over before any module reads them.
from agent_p_core.legacy import bridge_legacy_env as _bridge_legacy_env
from agent_p_core.legacy import run_startup_migrations as _run_startup_migrations

_bridge_legacy_env()
_run_startup_migrations()
