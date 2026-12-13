"""/router (learned routing: mode, stats, warm start) and /gh (this project's GitHub repo, CI and PRs)."""
from __future__ import annotations

import json
import shutil
import subprocess

from agent_p_core import github_ctx
from agent_p_core.commands.registry import command
from agent_p_core.commands.types import CommandContext, CommandResult
from agent_p_core.learned_router import MODES, format_stats, rows_from_runlog
from agent_p_core.runlog import read_entries
from agent_p_core.style import BOLD, C_ACCENT, C_ERROR, C_MUTED, C_WARN, RESET

_ROUTER_USAGE = "/router [stats · order · shadow · learned · fit · reset]"


@command("/router", args=("/router",))
def _cmd_router(line: str, ctx: CommandContext) -> CommandResult | None:
    arg = line[len("/router"):].strip().lower()
    router = ctx.engine.router
    if arg in ("", "stats"):
        print(format_stats(router))
        print(f"{C_MUTED}  {_ROUTER_USAGE}{RESET}")
        return CommandResult()
    if arg in MODES:
        router.set_mode(arg)
        note = "  (AGENT_P_ROUTER in the environment still wins)" if router.mode() != arg else ""
        print(f"{C_ACCENT}  router mode: {arg}{RESET}{C_MUTED}{note}{RESET}")
        return CommandResult()
    if arg == "fit":
        used = router.fit(rows_from_runlog(read_entries(ctx.engine.cfg.runlog_file)))
        print(f"{C_ACCENT}  learned from {used} logged calls{RESET} {C_MUTED}(runlog.jsonl; earlier state replaced){RESET}")
        return CommandResult()
    if arg == "reset":
        router.reset()
        print(f"{C_MUTED}  learned routing cleared{RESET}")
        return CommandResult()
    print(f"{C_ERROR}  usage: {_ROUTER_USAGE}{RESET}")
    return CommandResult()


def _gh_json(args: list[str], cwd) -> list | None:
    try:
        proc = subprocess.run(["gh", *args], cwd=str(cwd), capture_output=True, text=True, timeout=15.0,
                              stdin=subprocess.DEVNULL, check=False)
    except (OSError, subprocess.SubprocessError):
        return None
    if proc.returncode != 0:
        return None
    try:
        data = json.loads(proc.stdout or "[]")
    except ValueError:
        return None
    return data if isinstance(data, list) else None


@command("/gh")
def _cmd_gh(line: str, ctx: CommandContext) -> CommandResult | None:
    if github_ctx.is_github_workspace(ctx.cwd):
        projects = github_ctx.workspace_projects(ctx.cwd)
        print(f"{BOLD}github workspace{RESET}  {C_MUTED}{len(projects)} projects{RESET}")
        for pid, root in projects[:60]:
            repo = github_ctx.detect_repo(root)
            where = f"{repo.slug} · {repo.branch or 'detached'}" if repo else "not a GitHub repo"
            print(f"  {pid:<28} {C_MUTED}{where}{RESET}")
        if len(projects) > 60:
            print(f"  {C_MUTED}… +{len(projects) - 60} more{RESET}")
        return CommandResult()
    repo = github_ctx.detect_repo(ctx.cwd)
    if repo is None:
        print(f"{C_MUTED}  this project has no GitHub remote{RESET}")
        return CommandResult()
    print(f"{BOLD}{repo.slug}{RESET}  {C_MUTED}branch {repo.branch or 'detached'}"
          f"{' · ' + ', '.join(repo.workflows) if repo.workflows else ''}{RESET}")
    if not shutil.which("gh"):
        print(f"{C_WARN}  install and sign in to the GitHub CLI (`gh`) to see runs and pull requests{RESET}")
        return CommandResult()
    run_args = ["run", "list", "--limit", "5", "--json", "databaseId,workflowName,status,conclusion,headSha"]
    if repo.branch:
        run_args[2:2] = ["--branch", repo.branch]
    runs = _gh_json(run_args, repo.root)
    if runs is None:
        print(f"{C_WARN}  `gh run list` failed (signed in? `gh auth status`){RESET}")
    else:
        print(f"  {C_MUTED}runs{RESET}" if runs else f"  {C_MUTED}no runs on this branch{RESET}")
        for r in runs:
            concl = r.get("conclusion") or r.get("status") or "?"
            color = C_ACCENT if concl == "success" else (C_ERROR if concl in ("failure", "timed_out") else C_MUTED)
            print(f"    {color}{concl:<10}{RESET} {r.get('workflowName') or ''} #{r.get('databaseId')} "
                  f"{C_MUTED}{str(r.get('headSha') or '')[:7]}{RESET}")
    prs = _gh_json(["pr", "list", "--limit", "5", "--json", "number,title,headRefName,isDraft"], repo.root)
    if prs:
        print(f"  {C_MUTED}open pull requests{RESET}")
        for p in prs:
            draft = " (draft)" if p.get("isDraft") else ""
            print(f"    #{p.get('number')} {p.get('title') or ''}{C_MUTED}{draft} · {p.get('headRefName') or ''}{RESET}")
    elif prs is not None:
        print(f"  {C_MUTED}no open pull requests{RESET}")
    print(f"{C_MUTED}  ask about a red CI run and Agent-P attaches its failing log lines to the prompt{RESET}")
    return CommandResult()
