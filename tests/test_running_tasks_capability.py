"""tests/test_running_tasks_capability.py — read-only "what is using my Mac" capability."""
from __future__ import annotations

import pytest

from agent_p.kernel.capabilities import build_core_registry
from agent_p.kernel.capabilities.running_tasks import (
    PS_COMMAND,
    create_running_tasks_capability,
    categorize,
    parse_lsof_cwd,
    project_from_cwd,
    parse_elapsed,
    parse_ps,
    snapshot,
)


PS_SAMPLE = """\
 1613 1 33.0 7168 02-09:41:28 /Applications/Zalo.app/Contents/Frameworks/Zalo Helper.app/Contents/MacOS/Zalo Helper
 1674 1 29.7 396288 02-09:41:27 /Applications/Zalo.app/Contents/Frameworks/Zalo Helper (Renderer).app/Contents/MacOS/Zalo Helper (Renderer)
34354 1154 30.1 39936 01-08:37:41 /Applications/Zalo.app/Contents/Frameworks/Zalo Helper.app/Contents/MacOS/Zalo Helper
68720 40200 20.9 5040128 02:19:45 /Library/Frameworks/Python.framework/Versions/3.12/Resources/Python.app/Contents/MacOS/Python
  504 1 28.1 99328 02-09:41:49 /System/Library/PrivateFrameworks/SkyLight.framework/Resources/WindowServer
81733 81230 0.0 1024 00:00 /bin/zsh
garbage line
abc 1 2 3 4 /bin/bad
"""


def runner():
    return PS_SAMPLE


@pytest.mark.parametrize("text,seconds", [
    ("00:05", 5),
    ("02:19:45", 2 * 3600 + 19 * 60 + 45),
    ("02-09:41:28", 2 * 86400 + 9 * 3600 + 41 * 60 + 28),
    ("", 0),
    ("xx:yy", 0),
    ("1-2", 0),
])
def test_parse_elapsed(text, seconds):
    assert parse_elapsed(text) == seconds


def test_parse_ps_keeps_spaces_in_paths_and_skips_bad_lines():
    samples = parse_ps(PS_SAMPLE)
    assert len(samples) == 6
    renderer = next(s for s in samples if s.pid == 1674)
    assert renderer.executable.endswith("Zalo Helper (Renderer)")
    assert renderer.rss_mb == pytest.approx(387.0)


def test_categorize_covers_apps_jobs_automation_agents_and_system():
    assert categorize("/Applications/Zalo.app/Contents/Frameworks/Zalo Helper.app/Contents/MacOS/Zalo Helper") == ("Zalo", "app")
    assert categorize("/System/Library/PrivateFrameworks/SkyLight.framework/Resources/WindowServer") == ("WindowServer", "system")
    assert categorize("/Library/Frameworks/Python.framework/Versions/3.12/Resources/Python.app/Contents/MacOS/Python") == ("Python", "dev_job")
    assert categorize("/opt/homebrew/bin/node") == ("node", "dev_job")
    assert categorize("/System/Library/PrivateFrameworks/WorkflowKit.framework/XPCServices/BackgroundShortcutRunner.xpc/Contents/MacOS/BackgroundShortcutRunner") == (
        "Phím tắt (Shortcuts) chạy nền", "automation")
    assert categorize("/Users/x/Library/Application Support/Claude/claude-code/2.1/claude.app/Contents/MacOS/claude") == ("claude", "ai_agent")


def test_project_from_cwd_ignores_home_and_roots(monkeypatch):
    monkeypatch.setenv("HOME", "/Users/tester")
    assert project_from_cwd("/Users/tester/Documents/Github/multi-step") == "multi-step"
    for idle in ("/", "", "/Users/tester", "/tmp"):
        assert project_from_cwd(idle) == ""


def test_parse_lsof_cwd():
    assert parse_lsof_cwd("p68720\nn/Users/t/proj a\np5\nn/\n") == {68720: "/Users/t/proj a", 5: "/"}


def test_snapshot_merges_helpers_and_sorts_heaviest_first():
    result = snapshot(runner=runner, cpu_cores=8, load_average=12.345,
                      cwd_runner=lambda pids: "p68720\nn/Users/t/multi-step-structured-reasoning\n")
    names = [row["name"] for row in result["tasks"]]
    assert names[0] == "Zalo"
    zalo = result["tasks"][0]
    assert zalo["process_count"] == 3
    assert zalo["cpu_percent"] == pytest.approx(92.8)
    assert zalo["running_seconds"] == 2 * 86400 + 9 * 3600 + 41 * 60 + 28
    assert zalo["load"] == "heavy"
    assert result["cpu_cores"] == 8
    assert result["load_average_1m"] == 12.35
    assert result["read_only"] is True
    job = next(row for row in result["tasks"] if row["category"] == "dev_job")
    assert (job["name"], job["project"]) == ("Python", "multi-step-structured-reasoning")
    assert next(row for row in result["tasks"] if row["name"] == "WindowServer")["category"] == "system"


def test_snapshot_never_exposes_command_line_arguments():
    assert "command=" not in " ".join(PS_COMMAND)
    assert PS_COMMAND[-1].endswith("comm=")


def test_limit_validation_and_registry_integration():
    capability = create_running_tasks_capability(runner=runner)
    op = capability.operations["list_running_tasks"]
    assert len(op.handler({"limit": 2}, cwd_runner=lambda pids: "")["tasks"]) == 2
    for bad in (0, 51, "many"):
        with pytest.raises(ValueError):
            op.handler({"limit": bad}, cwd_runner=lambda pids: "")
    registry = build_core_registry(enable_web=False)
    assert registry.has_operation("list_running_tasks")
    result = registry.execute("list_running_tasks", {"limit": 3},
                              {"process_runner": runner, "cwd_runner": lambda pids: ""})
    assert result["read_only"] is True and len(result["tasks"]) == 3


def test_classify_load_thresholds():
    from agent_p.kernel.capabilities.running_tasks import TaskGroup, classify_load
    hour = 3600
    assert classify_load(TaskGroup("a", cpu_percent=60)) == "heavy"
    assert classify_load(TaskGroup("a", cpu_percent=30, longest_elapsed_seconds=hour)) == "heavy"
    assert classify_load(TaskGroup("a", cpu_percent=30, longest_elapsed_seconds=60)) == "moderate"
    assert classify_load(TaskGroup("a", cpu_percent=1, rss_mb=4096)) == "moderate"
    assert classify_load(TaskGroup("a", cpu_percent=2, rss_mb=100)) == "idle"


def test_runs_through_the_dispatcher_and_builds_a_view():
    """The path the assistant and `agent-p tool run` use: contract validation, artifact, then view."""
    from agent_p.kernel.contracts import ArtifactStore
    from agent_p.kernel.dispatcher import ActionDispatcher
    from agent_p.kernel.view_spec import StandardViewProvider
    registry = build_core_registry(enable_web=False)
    result = ActionDispatcher(registry, ArtifactStore()).execute_operation(
        "list_running_tasks", {"limit": 3}, context={"process_runner": runner, "cwd_runner": lambda pids: ""})
    assert result.status == "success", result.error
    spec = StandardViewProvider(registry).provide_view(result.artifact)
    assert [b.type for b in spec.blocks][:2] == ["summary", "table"]
    from agent_p.ui.quick_pdf_controller import _extract_artifact_card
    class Response:  # the real controller reads response.artifacts
        artifacts = [result.artifact]
    card = _extract_artifact_card(Response())
    assert card["visual_type"] == "load" and len(card["rows"]) == 3
