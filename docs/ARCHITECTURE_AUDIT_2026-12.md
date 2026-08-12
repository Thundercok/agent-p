# Agent-P Architecture Audit

**Repository:** `Thundercok/agent-p`  
**Branch inspected:** `main`  
**Audit date:** 2026-12-13  
**Scope:** Execution architecture, state ownership, package boundaries, startup/import lifecycle, and persistence test coverage.

> This is a source-level audit based on selected files from the inspected `main` branch. No local test suite or runtime experiment was executed, and no production state migration was observed. Revalidate findings against the working tree before implementation.

## Executive summary

Agent-P currently contains three distinct execution and conversation systems:

1. **Agent-P Desk:** React/TypeScript application with persistent browser/server workspace storage.
2. **Agent-P Core:** Python orchestration engine with persistent sessions, execution history, routing, and quota state.
3. **Native Desktop:** PyQt6 application with its own assistant runtime and in-memory conversation lifecycle.

These systems have different responsibilities and persistence models. Their separation is not inherently a defect. The most consequential risks are at their boundaries: initialization, cancellation, conversation identity, and state ownership.

**Overall assessment:** Preserve the existing major boundaries for now. Improve contracts and initialization guarantees before considering broad package restructuring.

## Findings

### P1 — Address first

#### 1. Import-time initialization and migration

Importing `agent_p` imports `agent_p_core`. The Core package initializer invokes the legacy environment bridge and startup migrations.

Consequences:
- Import can copy legacy `RAT_*` environment variables into `AGENT_P_*` names.
- Import can migrate legacy state directories and create symlinks.
- A package import therefore performs application-level initialization and can affect the filesystem.

The migration implementation has safeguards and dedicated unit tests. This is not evidence of an observed production data-loss incident.

**Recommendation:** Make package imports passive. Move compatibility bridging and migration invocation into an explicit bootstrap function called by the relevant application entry points. Verify every entry point still performs required initialization.

Evidence:
- `agent_p/__init__.py`
- `agent_p_core/__init__.py`
- `agent_p_core/legacy.py`
- `tests/test_legacy_migration.py`

#### 2. Inconsistent cancellation forwarding

`AgentPApplication.execute()` forwards `cancel_event` to chat-turn execution, but the inspected single-task dispatch does not forward it to `engine.execute_once()`.

This is an inconsistency in the application execution contract. The TypeScript streaming bridge has a separate subprocess-abort mechanism, so this finding does not establish that every Desk cancellation fails.

**Recommendation:** Ensure cancellation reaches every execution operation consistently. Add tests for single, chat-turn, and race cancellation.

Evidence:
- `agent_p_core/application.py`
- `agent_p_core/execution_contracts.py`
- `agent_p_core/engine.py`
- Adapter process-management code in `agent_p_core/adapters/`
- `server/agentPCoreExecutors.ts`

#### 3. Desk and Core conversation identity are not synchronized

Desk persists conversation messages in `.rat_workspace.json` and browser storage. Core persists sessions through `WorkspaceStore`.

The inspected Desk Core execution routes use single/race operations and do not pass the Desk conversation ID into Core. Core's persistent `chat_turn` lifecycle is therefore not the normal execution path for those Desk requests.

**Recommendation:** Decide explicitly whether Desk is a standalone conversation product using Core as a task executor, or whether Desk conversations should use Core's persistent session lifecycle. If the latter, introduce explicit conversation-ID mapping and lifecycle rules.

Do not merge the stores before making this product decision.

Evidence:
- `src/hooks/useTurnExecution.ts`
- `src/hooks/useAgentPCore.ts`
- `server/agentPCoreExecutionRoutes.ts`
- `agent_p_core/application.py`
- `agent_p_core/store.py`

### P2 — Improve next

| Finding | Assessment | Recommendation |
|---|---|---|
| Three state systems | Desk, Core, and Native Desktop have different ownership and persistence semantics | Document ownership and synchronization boundaries |
| Test state isolation | `tests/conftest.py` sets `AGENT_P_STATE_DIR`, but not `WAKEUP_STATE_DIR` | Explicitly isolate both migration targets and test overrides |
| Core import-integrity coverage | `tests/test_imports_resolve.py` does not include `agent_p_core` in its package list | Extend import-integrity coverage to Core |
| Dependency boundary | Unified `pyproject.toml` includes desktop dependencies, while Core CI installs a smaller dependency set | Preserve the minimal Core environment and document dependency groups |
| Codex adapter | Registered but explicitly raises `NotImplementedError` | Hide it from usable choices or implement it |

### P3 — Monitor

- `server/env.ts` defaults the host to `0.0.0.0`. This may be intentional for container deployment; document the network-exposure expectations for local use.
- `WakeupEngine` has broad orchestration responsibilities. Its size alone is not proof that it should be split.
- Native `agent_p` contracts and Core `agent_p_core` contracts have similar names but distinct semantics. Do not unify them based on naming alone.

## Existing architecture worth preserving

- **Adapter abstraction:** `AgentAdapter`, `AgentResult`, and `Budget` provide a useful provider boundary. Keep provider-specific process handling inside adapters.
- **Headless Core:** Core can execute without loading the native Qt application and is invoked directly by the Express bridge.
- **Lazy native imports:** The router defers heavyweight UI and platform-specific imports until the relevant path is selected.
- **Worktree isolation:** Core uses isolated Git worktrees for suitable executions and has a snapshot mechanism intended to avoid modifying the user's actual Git index.
- **Persistence tests:** `tests/test_agent_p_core.py` already covers multi-chat storage, session isolation, queues, ledger replay, handoff, and related workflows. Core persistence is not broadly untested.

## Recommended target principle

**A package should be safe to import. An application should explicitly initialize itself. A runtime should explicitly acquire the resources it needs.**

Keep the major execution boundaries while making their contracts explicit:

- User interfaces: React Desk, Native Qt Desktop, CLI.
- Application boundaries: explicit requests, responses, events, and cancellation.
- Core: orchestration, adapters, execution, persistent sessions, routing, and verification.
- Native Assistant: native capabilities, UI runtime, document workflows, and local integrations.
- Persistence: each subsystem owns its data, with documented synchronization and migration rules.

## Implementation roadmap

1. **Make Core initialization explicit.** Introduce a bootstrap function, call it from actual application entry points, and remove automatic migration invocation from `agent_p_core/__init__.py`. Add subprocess import tests using temporary home and state directories.
2. **Fix cancellation propagation.** Ensure single, chat-turn, and race operations have consistent cancellation semantics; test each path.
3. **Define Desk/Core conversation ownership.** Document whether Core is a task executor or the persistent conversation backend for Desk.
4. **Strengthen boundary tests.** Cover Core import integrity, both migration override variables, and import-time side effects.
5. **Document state ownership.** Specify which application owns each state file and how any synchronization is performed.
6. **Review adapter availability and dependency groups.** Make unavailable adapters explicit and retain the lean Core test environment.

Do not combine these changes with a large package reorganization.

## Coverage and confidence notes

The inspected tests provide meaningful functional coverage for:
- Legacy environment bridging and migration behavior.
- Multi-project and multi-chat state.
- Turn persistence and chat lifecycle.
- Session configuration, queues, and unread state.
- Ledger replay and handoff.
- Quota cache and synchronization behavior.

Remaining coverage opportunities include:
- Store construction being side-effect-free.
- Missing state reads remaining read-only.
- Core-wide import-integrity checks.
- Independent migration override behavior.
- Package import not unexpectedly touching user state.

These are proposed tests, not confirmed runtime defects.

## What this audit does not establish

- No full local execution or test suite was performed.
- No actual production state migration was observed.
- No performance benchmark was conducted.
- No complete dependency graph was generated for every Python module.
- No evidence establishes that the three conversation systems must be merged.
- No evidence establishes that `WakeupEngine` must be split immediately.

## Final verdict

**Keep the architecture. Tighten the contracts.**

The highest-value work is to make imports passive, cancellation consistent, conversation ownership explicit, and persistence boundaries testable. Preserve the adapter, worktree, and headless-Core boundaries unless later evidence demonstrates a concrete reason to change them.

Before implementation, revalidate each finding against the current working tree and run focused tests.
