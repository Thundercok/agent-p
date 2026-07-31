# RAT Vision — Unified Local Assistant & Power-User Agent Harness

## 1. What `rat` Is
`rat` (`Thundercok/deterministic-local-assistant`) is **one unified local product with two progressive layers**:
- **General-User Shell (default):** Clean, zero-friction local UI (Spotlight, timetable, local search, chat) designed for everyday users on local devices.
- **Power-User Core (`rat_core`, benchmark-gated):** A multi-agent "PI agency" harness for daily engineering and research work:
  1. **Isolated execution:** Every coding/research task runs in its own `git worktree`, never mutating the user's active working tree directly.
  2. **Pluggable headless adapters:** Routes tasks across local models and scriptable headless CLIs (e.g., Claude Code; Codex CLI when installed).
  3. **Zero trust in self-reports:** No agent's "done" summary is accepted at face value. Every claim is checked deterministically against raw evidence (actual test output, `git diff`, files, and numbers appearing in logs).
  4. **Selective delegation & token efficiency:** Inspired by our SLSC epistemic calibration findings (`verified` vs `low` uncertainty signals) and NVIDIA SoL-Pi token-efficiency mechanisms (treated strictly as a future comparison baseline, never copying external numbers as facts): cheap/local agents and deterministic toolkits handle routine steps first; stronger agents are invoked selectively when evidence is `low` or verification fails.

## 2. Architecture: Core vs. Shell Split
| Layer | Scope | Change Policy |
|---|---|---|
| **Core (`rat_core/`)** | `adapters/`, `worktree.py`, `runlog.py`, `verifier.py`, future router & context/token manager | **Benchmark-gated:** every change must pass unit tests and passive regression checks. |
| **Shell (`rat/ui/`, `rat/cli.py`, `packaging/`)** | UI, TUI, keybindings, Spotlight, timetable, packaging | **Free to iterate** for zero-friction UX; communicates with `rat_core` via the JSON contract (`case_brief` / `case_report`). |

## 3. Passive Benchmarking Rule
1. **Every run is logged:** `rat_core/runlog.py` appends every task execution (task ID, agent, version, budget, tokens, wall seconds, verifier verdict, raw log paths) to an append-only JSONL log.
2. **Weekly frozen regression set:** Representative real tasks from the run log are promoted weekly into a frozen local regression suite to gate changes to `rat_core`.
3. **External benchmarks:** Public benchmarks (e.g., SWE-bench Verified, Terminal-Bench) are reserved strictly for external claims, always with pinned dataset and harness versions.

## 4. Non-Goals for v0 Skeleton
- No new TUI or UI overhaul inside this milestone.
- No automatic router heuristics or network-calling unit tests.
- No deletion or relocation of existing `rat/` or `reasoning/` modules.
