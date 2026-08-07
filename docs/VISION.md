# Agent-P Vision

## Current product

Agent-P is a local-first workbench for people who move between coding, documents, research, and everyday computer tasks. It has three related surfaces in one repository:

- **Agent-P Desk Web** — a browser-based workbench for conversations, project work, document search, notes, translation, quizzes, and orchestration.
- **agent_p_core** — the Python terminal workspace and orchestration layer: provider adapters, isolated worktrees, multi-agent runs, verification, quota telemetry, chat vitals, and handoff.
- **Native macOS app** — the established desktop surface for local search, document workflows, local-model assistance, translation, and system integration.

These surfaces share capabilities, but they are not interchangeable. Their dependencies, execution boundaries, and supported platforms are documented separately in the root README and the relevant package documentation.

## Product principle

Reduce the number of steps between a user's intention and a completed, inspectable action.

Agent-P should not become another chat window that merely describes what could be done. It should help users find the right local context, invoke the right tool, and show enough evidence for the user to understand what happened.

The product is local-first, not local-only. Local processing is the default where practical; cloud providers and network tools remain explicit, configurable lanes.

## Trust model

Agent-P does not treat an agent's completion message as proof.

- Coding tasks should run in isolated Git worktrees rather than directly in the user's active checkout.
- Verification should inspect actual diffs, test output, command results, and artifacts.
- Results should distinguish verified claims from unverified summaries and rejected changes.
- External commands and network-capable providers must remain behind explicit configuration and permission boundaries.
- Logs and handoff summaries should preserve provenance without pretending to retain every detail of a long conversation.

A verifier can reduce unsupported claims; it cannot prove arbitrary correctness. The UI must communicate the limits of each verdict.

## Current engineering focus

The near-term focus is a dependable, traditional terminal workspace and a coherent shared core. Keep the interaction direct and keyboard-first. Do not turn the TUI into a system-monitor dashboard or a decorative multiplexer.

The larger agent-harness direction is intentionally parked as a separate research track. Do not expand the core into a general framework until the adapter contract, trace format, evaluation set, and delegation loop have concrete acceptance tests.

## Architecture boundaries

| Area | Responsibility | Change policy |
|---|---|---|
| `agent_p_core/` | Terminal workspace, provider adapters, worktrees, verification, quota/vitals, handoff | Keep modular; test behavior and guardrails |
| `agent_p/` | Native macOS application and its document/search workflows | Preserve desktop behavior and platform-specific contracts |
| Web Desk | Browser UI, local workspace persistence, API bridge, modular tools | Keep server/browser boundaries explicit; never expose secrets to the browser |
| Research integrations | Experimental evaluators and optional plugins | Keep optional; do not make the core depend on a research prototype |

## Non-goals

- Claiming that agent output is hallucination-free or universally correct.
- Requiring cloud APIs for ordinary local workflows.
- Rebuilding every capability as an autonomous agent.
- Turning the terminal interface into a btop/tmux-style status dashboard.
- Treating experimental research results as shipped product capabilities.

## Decision rule

Prefer the smallest change that makes a real workflow more reliable. Keep a feature only when it has a clear user-facing purpose, a defined failure mode, and a way to verify its behavior.
