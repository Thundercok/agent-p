# Agent-P Quality Map

**Assessment date:** 12 December 2026  
**Repository:** [Thundercok/agent-p](https://github.com/Thundercok/agent-p)  
**Scope:** Static review of the default branch at `309e88f12560165ea7d5faed3f201014d3773cbd`, including source, tests, documentation, and GitHub Actions.

> This is an engineering assessment, not a claim that the application was executed or manually tested during this review. "Implemented" means visible in source or tests; "unverified" means the available repository evidence does not establish end-to-end behavior.

## Executive assessment

Agent-P has moved beyond a prototype. It has a substantial Python core, a native macOS application, a web desk, provider adapters, persistent state, isolated execution, verification, background jobs, and CI coverage across web, Linux core, and macOS desktop.

The next quality gains are unlikely to come from adding another major capability. They are more likely to come from proving that the existing capabilities compose reliably, recover from interruption, expose honest status, and behave consistently across interfaces.

**Primary recommendation:** run a focused reliability pass against a small set of golden workflows before starting another broad feature or refactor.

## 1. Product promises

The product direction visible in the README and vision material can be summarized as:

- Local-first operation, with explicit external provider integrations.
- A persistent, keyboard-first workspace for conversations and work.
- Multiple model/provider lanes behind a coherent interface.
- Delegated research and execution where it improves the main workflow.
- Isolated, inspectable changes rather than opaque agent edits.
- Evidence-based verification instead of trusting agent self-reports.
- Useful desktop and document workflows beyond coding.

These promises should be treated as product contracts. A feature is not complete merely because its command or UI exists; the complete user workflow must be reliable and recoverable.

## 2. Architecture map

| Surface | Main responsibility | Quality question |
|---|---|---|
| `agent_p_core/` | Python orchestration, adapters, sessions, execution, worktrees, jobs, verification, telemetry | Can the core recover safely from provider/process failures? |
| `agent_p/` | Native macOS application, local desktop integrations, document/search workflows | Does desktop behavior remain consistent with core concepts? |
| Web Desk | React interface, Express server, local workspace and API bridge | Are network exposure and execution boundaries explicit? |
| Provider adapters | Claude, Gemini/Antigravity, Codex, Ollama and related lanes | Are capabilities, usage reporting, cancellation, and errors normalized honestly? |

Do not merge or rename these surfaces merely to make the tree look cleaner. First identify the user-facing contracts that should be shared and the implementation details that should remain separate.

## 3. Golden workflows

These are the workflows that should define Agent-P's quality. Each needs a repeatable happy-path test and deliberate failure/recovery tests.

### A. Start, resume, and rotate a conversation

**Relevant implementation:** session/store modules, rolling summary, provider adapters, Claude context-rotation path.

**Evidence visible in the repository:**
- Persistent session state and provider conversation identifiers.
- Context accounting includes cached input where provider usage data is available.
- Claude context rotation can start a fresh CLI conversation using stored history/state.
- Tests exist for context rotation and preservation behavior.

**Still unverified end-to-end:**
- Whether user decisions, constraints, and important file discoveries survive a long real session.
- Whether a fresh provider process loses implicit context that was never captured in the summary.
- Whether usage data is handled consistently across providers.

**Acceptance criteria:**
- Explicit decisions and constraints survive rotation.
- The user can tell when a provider conversation has been restarted.
- Missing usage information is represented as unknown, not fabricated.
- Recovery behavior is tested after interruption, not only during normal rotation.

### B. Delegate a lookup to Scout

**Relevant implementation:** Claude adapter/prompting and Scout delegation instructions.

**Evidence visible in the repository:**
- Scout is positioned as a read-only lookup/research helper.
- The main agent is encouraged to delegate multi-file discovery.
- Recent changes adjust when the main Claude lane should use Scout.

**Still unverified end-to-end:**
- Whether delegation triggers reliably when appropriate.
- Whether returned file/line references are accurate and sufficient.
- Whether delegation reduces main-context consumption in practice.
- How incomplete, stale, or failed Scout results are surfaced.

**Acceptance criteria:**
- Scout does not modify project files.
- Findings include verifiable file paths and line references.
- Failed or partial delegation is explicit.
- Context savings and lookup accuracy are measured on representative tasks.

### C. Run a long task in the background

**Relevant implementation:** `agent_p_core/jobs.py`.

**Evidence visible in the repository:**
- Detached/background job handling and persistent job records.
- Result association with the originating chat.
- Completion delivery uses a claim/rename pattern intended to prevent duplicate delivery.
- Tests cover lifecycle behavior, chat association, cancellation, and process isolation.

**Still unverified end-to-end:**
- Recovery after the Agent-P process or machine restarts.
- Multiple Agent-P instances competing to deliver the same result.
- Cancellation races, orphaned processes, and commands that never terminate.
- Large output and log retention behavior.

**Acceptance criteria:**
- Job states are unambiguous: running, completed, failed, cancelled, or lost.
- A result is delivered to the correct conversation at most once.
- Results remain recoverable after application restart.
- A failed or unknown job is never shown as successful.

### D. Generate, verify, and review a change

**Relevant implementation:** `agent_p_core/worktree.py`, `engine.py`, and `verifier.py`.

**Evidence visible in the repository:**
- Git worktree isolation for execution.
- Diff capture that accounts for staged and untracked changes.
- Verification checks against raw output, test claims, file references, and numeric claims.
- Project checks and bounded check-fix/escalation paths.
- Tests cover worktree isolation and examples of unsupported/contradicted claims.

**Important limitation:** a `verified` verdict means the claims checked by the verifier are supported by the available evidence. It does not prove arbitrary code correctness, completeness, security, or suitability.

**Still unverified end-to-end:**
- Conflicting edits during parallel agent races.
- Recovery of preserved worktrees after crashes.
- Whether all generated artifacts relevant to a task are included in review.
- Whether the UI makes the verifier's limitations clear.

**Acceptance criteria:**
- Every proposed change has a reviewable diff.
- Failed checks cannot silently become successful outcomes.
- The original checkout remains untouched until the user chooses to integrate changes.
- Verdicts explain exactly what evidence was checked and what remains unknown.

### E. Evaluate conversation health

**Relevant implementation:** health/vitals modules, run log, efficiency reporting.

**Evidence visible in the repository:**
- Heuristics for corrections, failures, context consumption, repeated edits/thrashing, topic shifts, and noisy tool output.
- Recommendations such as trimming, handing off, or rewinding.
- Per-call telemetry and efficiency summaries.

**Still unverified:**
- Whether health warnings predict conversations that actually become unproductive.
- False-positive and false-negative rates.
- Whether recommendations improve completion, quality, or token efficiency.
- Whether scores can be compared across providers with different telemetry.

**Acceptance criteria:**
- Every warning has an explainable reason and supporting evidence.
- Unknown measurements stay unknown.
- Recommendations are evaluated against subsequent outcomes.
- The system does not cause unnecessary resets or interruptions.

## 4. Cross-cutting quality assessment

| Area | Repository evidence | Remaining proof needed |
|---|---|---|
| Automated regression | CI has web, Linux core, and macOS desktop lanes; latest inspected run passed | Clean-machine installation and real workflows |
| Execution isolation | Worktree implementation and tests | Crash recovery, overlapping work, and cleanup |
| Verification | Deterministic evidence checks and tests | User-facing clarity and limits of verdicts |
| Conversation recovery | Persistent state and rotation tests | Semantic continuity over long real sessions |
| Background execution | Job lifecycle tests | Restart, multi-instance, and orphan recovery |
| Session intelligence | Implemented heuristics and tests | Predictive validity and measurable usefulness |
| Provider interoperability | Shared adapter abstractions | Live provider parity and honest unknown states |
| Privacy/network | Local-first design and network-boundary tests | Safe default server exposure and explicit opt-in |
| Documentation | Vision, contract, product plan, backlog, and README exist | Reconcile overlapping or stale statements |
| Release readiness | CI and migration/launcher code exist | Upgrade, backup, recovery, uninstall, and clean install |

A passing CI run is evidence of regression health for the covered tests. It is not evidence that every provider, desktop interaction, or long-running workflow works correctly in production.

## 5. Risks and inconsistencies

### P0 — Decide and enforce the Web Desk network policy

At the assessed revision, `server/env.ts` defaults `HOST` to `0.0.0.0`. The README documents `HOST=127.0.0.1` as the local-only override. The server does not appear to provide built-in authentication.

For a single-owner local-first application, requiring users to know and set a loopback override is a weak default. Decide explicitly between:
1. local mode: bind to loopback by default; and
2. LAN/container mode: explicit opt-in with appropriate access controls and clear warnings.

Do not simply change the bind address without checking container/Cloud Run deployment assumptions and health probes.

### P1 — Clarify what verification means

Keep the distinction between:
- process success,
- project check success,
- claims supported by raw evidence, and
- actual correctness of the resulting change.

These are different things. The UI and documentation should not collapse them into one green "verified" label.

### P1 — Establish one current documentation source of truth

The repository contains several overlapping planning/contract documents. Some roadmap statements appear older than the implementation and current backlog.

Recommended treatment:
- README: concise current product description, installation, security defaults, and links.
- VISION: stable product intent and non-goals.
- QUALITY_MAP: current quality status and evidence gaps.
- BACKLOG: actionable, prioritized engineering work.
- Historical plans/contracts: mark as historical or superseded where appropriate.

Avoid maintaining multiple documents that independently claim to be the authoritative roadmap.

### P1 — Test real recovery, not only isolated functions

The largest quality gap is the distance between unit-level evidence and complete workflow behavior under interruption. Focus on process death, application restart, provider failure, incomplete output, and concurrent activity.

### P2 — Make cross-surface contracts explicit

Define shared semantics for sessions, jobs, execution outcomes, errors, and verification states. The Web Desk, core TUI, and native application may implement them differently, but users should not encounter contradictory meanings.

## 6. Recommended engineering sequence

### Reliability Pass 01 — Jobs and context continuity

Start with the two recent capabilities where failure is especially costly.

| Scenario | Expected behavior |
|---|---|
| Close the TUI while a job runs | Job continues independently |
| Restart Agent-P after job completion | Result is recoverable |
| Two instances observe one completed job | Result is claimed/delivered once |
| Cancel a running job | Explicit cancellation outcome; no orphan process |
| Rotate a long conversation | Explicit decisions and constraints survive |
| Provider omits usage metadata | Usage is unknown, not invented |
| Provider fails during rotation | Original conversation remains recoverable |

### Reliability Pass 02 — Scout and verification

- Test delegation accuracy on representative multi-file lookups.
- Confirm Scout is read-only.
- Measure context savings rather than assuming them.
- Test contradictory claims, incomplete logs, missing files, failed project checks, and preserved diffs.
- Review how verdict limitations are communicated.

### Reliability Pass 03 — Security and release

- Decide safe local server defaults and LAN exposure policy.
- Review command execution and path boundaries.
- Test clean installation, upgrade, migration, backup/restore, and uninstall.
- Verify that secrets and local session data do not leak into logs or generated artifacts.

### Reliability Pass 04 — Documentation and cross-surface contracts

- Reconcile README, VISION, CONTRACT, product plan, and BACKLOG.
- Document shared session/job/result semantics.
- Add a short release checklist tied to the golden workflows.

## 7. Explicit non-goals for this pass

- No new orchestration framework.
- No broad TUI redesign.
- No large package rename or repository split without demonstrated need.
- No shortcut migration sprint; continue the gradual approach.
- No expansion of session intelligence before evaluating its current signals.
- No speculative refactor of large modules solely to reduce line count.

## 8. Definition of quality

Agent-P is ready for a meaningful release when:

1. The golden workflows can be repeated successfully.
2. Important failure modes have defined and tested recovery behavior.
3. Verification language accurately describes the evidence.
4. Session-health recommendations demonstrate measurable value.
5. Network and execution boundaries are explicit and safe by default.
6. Fresh installation and upgrade work without developer intervention.
7. Documentation describes the product that actually exists.

**Guiding principle:** Optimize Agent-P for being trustworthy with increasingly important work, not for accumulating capabilities.
