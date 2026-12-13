# agent_p_core as an agent TUI: self-evaluation and plan

Draft, 2026-12-08. For owner review; owner adds their own pain points before work starts.

## 1. What already works

- Many chats across projects at once: unread markers, `^O` switch, queue per chat, background worktrees (`/bg`), `/race`.
- Modes (build / plan / architect / ask, Shift+Tab), agent/model/effort picker (`/agent`).
- After a turn: `/diff`, `/open` (jumps to hunk), `/undo`, `/apply` from a worktree, `/why` for unverified claims.
- Chat hygiene nobody else has: health score, `/trim`, `/rewind`, `/handoff`, `/doctor`, quota dock.
- Live run meter in the dock: elapsed · tokens · step, quiet hint, step tree (`/steps` folds it).

## 2. Where the experience falls short

Compared with Claude Code / Codex CLI / opencode, judged from the code (not yet from a recorded session):

1. **Turns are hard to follow.** Tool calls fold into one "Ran N steps" line. Live, the dock shows only the last 4 steps and only after `^E`. Edits appear only at the end, in the footer or via `/diff`. You can't see *what file is changing right now*.
2. **Permissions come after the failure.** The agent hits a block, the turn ends, you run `/allow`, then retry. No approve-in-place. Claude Code now supports this headless: `--permission-prompts host` with `--permission-prompt-tool`. agy has no such flag that we know of.
3. **No steering mid-turn.** A message sent while running is queued until the turn ends. Claude Code's `--input-format stream-json` takes new user messages on a live process. For other agents: "stop and steer" = cancel, then resume the same conversation with the new message.
4. **Too many commands.** 53 slash commands; several overlap (`/trim` `/rewind` `/doctor` `/handoff` `/health`; `/c` `/switch` `/archived` `/recall` `/unarchive`). `/help` trims to 15, but the surface is still wide.
5. **The dock eats the screen.** Up to 5 status rows + run tree under the prompt, on every prompt. Useful info, but always on.
6. **Agent-P feels like a wrapper, not one agent.** Tone, tool names and step phrasing change with the backend. Project instructions, memory and the ledger are injected unevenly. Switching agent mid-chat relies on `synced_turn_count` replay.
7. **Background turns are silent.** A finished background chat only changes the terminal title and prints one line if you're at the prompt. No macOS notification.
8. **Input basics.** Worth checking: large paste as an attachment chip, image paste, `@file` completion quality, `^R` history search, multiline editing.

## 3. Plan

Each step is one change, tested, shippable alone. Ordered by how much it changes daily feel per unit of work.

### Step 0: watch it for real (do first)
- Record two real sessions (one quick question, one multi-file edit) with `asciinema` or a screen capture. Note every moment you waited, scrolled, or typed a command to find something.
- Owner adds their own list. This step reorders everything below.

### Step 1: live turn transcript
- Show each tool call as one dim line as it happens (`✎ edit agent_p_core/engine.py`, `$ pytest -q`, `⌕ grep "foo"`), folded to "Ran N steps" only once the answer starts.
- For edits, show `+12 -3` on the line; `/diff` stays for the full view.
- Keep the dock run meter; drop the `^E` tree when the transcript already shows the steps.
- Needs: adapters emit a common tool event (verb, target, stats). Partly there (`ToolEvent`).

### Step 2: approve in place (Claude lane first)
- Claude adapter: run with `--permission-prompts host` and a small MCP permission tool that Agent-P answers.
- Inline prompt: `allow once / allow always (writes rule) / deny`, with the exact command or path.
- agy lane keeps the current `/allow` + one-key retry until it gets an equivalent.

### Step 3: steer while running
- Claude lane: keep the process on `--input-format stream-json`; typing while running sends a message into the live turn.
- Other lanes: `Enter` while running offers `queue (default) / stop and steer`.

### Step 4: one turn card
- End of every turn prints one compact card: answer, files changed (each `+/-`), verdict, cost, and the keys that act on it (`o` open, `u` undo, `d` diff, `a` apply when in a worktree).
- Replaces the scattered footer lines.

### Step 5: smaller command surface
- Merge overlaps behind one entry each: `/fix-chat` (health + trim/rewind/handoff picker, today's `/doctor`), `/chats` (switch, archived, recall, unarchive).
- Command palette on `/` with fuzzy search and one-line descriptions; old names stay as aliases.
- Prerequisite: backlog "one routing path" (async handlers, drop the `shell.py` intercept list).

### Step 6: compact dock
- Default 1 row: `repo · ctx % · quota · sessions`. Expand rows only when something needs attention (health falls, quota low, unread chats) or on a key.

### Step 7: one Agent-P voice
- One `Agent-P.md` / project instructions + ledger block sent to every backend the same way.
- Normalize step verbs and tool names in the UI so all lanes look alike.

### Step 8: background notifications
- macOS notification (`osascript` / `terminal-notifier` if present) when a non-active chat finishes or needs approval.

### Code health that unblocks the above
- Adapter request object + declared capabilities (from the parked harness plan, Phase 1): Steps 1-3 need it so the engine stops branching on agent names.
- Split `engine.py` once those branches are gone.

## 4. Questions for the owner
1. Which of the 8 shortfalls do you actually feel daily? What's missing from the list?
2. Main lane day to day: agy or Claude? This decides whether Steps 2-3 pay off now or wait.
3. Keep the dock's always-on info, or go quiet by default (Step 6)?
