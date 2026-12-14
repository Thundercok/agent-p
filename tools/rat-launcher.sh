#!/bin/zsh
# `rat` (also `p`, `wakeup`, `heyrat`) — thin wrapper delegating to `rat_core.cli` (and `chats` for Claude Code sidebar).
set -euo pipefail

BIN="${0:A:h}"
RAT_REPO="${RAT_REPO:-${AGENT_P_REPO:-$HOME/Documents/Github/agent-p}}"
RAT_PY="$RAT_REPO/.venv/bin/python"
[[ -x "$RAT_PY" ]] || RAT_PY="python3"

if (( $# == 0 )); then
  exec env PYTHONPATH="$RAT_REPO" "$RAT_PY" -m rat_core.cli
fi

case "$1" in
  chats)
    shift
    exec "$BIN/chats" "$@"
    ;;
  msg|messenger)
    shift
    exec "$BIN/msg" "$@"
    ;;
  -p|--project)
    exec env PYTHONPATH="$RAT_REPO" "$RAT_PY" -m rat_core.cli shell "$@"
    ;;
  shell|tui|status|vitals|history|quota|evolve|run|-h|--help)
    exec env PYTHONPATH="$RAT_REPO" "$RAT_PY" -m rat_core.cli "$@"
    ;;
  *)
    exec env PYTHONPATH="$RAT_REPO" "$RAT_PY" -m rat_core.cli run "$@"
    ;;
esac
