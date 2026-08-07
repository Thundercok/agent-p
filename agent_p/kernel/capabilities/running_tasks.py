"""Read-only view of what is running on this Mac and what it costs.

Answers "cái gì đang chiếm máy?" by grouping the process table per application
(Zalo's ten helpers become one row). It only reads ``ps``: it never signals,
quits, or renames anything, and it never records command-line arguments because
those can carry tokens or file names. Only the executable path is used.
"""
from __future__ import annotations

from dataclasses import dataclass
import os
import re
import subprocess
from typing import Any, Callable, Dict, List, Optional, Sequence

from agent_p.kernel.capabilities.views import view_running_tasks
from agent_p.kernel.registry import Capability, OperationDefinition


PS_COMMAND = ("/bin/ps", "-Ao", "pid=,ppid=,pcpu=,rss=,etime=,comm=")

_APP_SEGMENT = re.compile(r"/([^/]+)\.app(?:/|$)")


@dataclass(frozen=True)
class ProcessSample:
    pid: int
    ppid: int
    cpu_percent: float
    rss_mb: float
    elapsed_seconds: int
    executable: str


@dataclass
class TaskGroup:
    name: str
    cpu_percent: float = 0.0
    rss_mb: float = 0.0
    process_count: int = 0
    longest_elapsed_seconds: int = 0
    # "app" | "dev_job" | "ai_agent" | "automation" | "system" | "process"
    category: str = "process"
    project: str = ""


RUNNING_TASKS_CONTRACT = {
    "type": "object",
    "required": ["title", "tasks", "total_cpu_percent", "cpu_cores", "read_only"],
    "properties": {
        "title": {"type": "string"},
        "tasks": {"type": "array", "items": {
            "type": "object",
            "required": ["name", "category", "cpu_percent", "memory_mb", "process_count", "running_seconds", "load"],
            "properties": {
                "name": {"type": "string"},
                "category": {"type": "string"},
                "project": {"type": "string"},
                "cpu_percent": {"type": "number"},
                "memory_mb": {"type": "number"},
                "process_count": {"type": "integer"},
                "running_seconds": {"type": "integer"},
                "load": {"type": "string", "enum": ["heavy", "moderate", "idle"]},
            },
        }},
        "total_cpu_percent": {"type": "number"},
        "cpu_cores": {"type": "integer"},
        "load_average_1m": {"type": "number"},
        "read_only": {"type": "boolean"},
        "note": {"type": "string"},
    },
}


def parse_elapsed(text: str) -> int:
    """Parse ps ``etime`` (``[[dd-]hh:]mm:ss``) into seconds; 0 when unreadable."""
    text = (text or "").strip()
    days = 0
    if "-" in text:
        day_part, text = text.split("-", 1)
        if not day_part.isdigit():
            return 0
        days = int(day_part)
    parts = text.split(":")
    if not 2 <= len(parts) <= 3 or not all(p.isdigit() for p in parts):
        return 0
    numbers = [int(p) for p in parts]
    while len(numbers) < 3:
        numbers.insert(0, 0)
    hours, minutes, seconds = numbers
    return days * 86400 + hours * 3600 + minutes * 60 + seconds


def parse_ps(output: str) -> List[ProcessSample]:
    samples: List[ProcessSample] = []
    for line in (output or "").splitlines():
        fields = line.split(None, 5)
        if len(fields) < 6:
            continue
        pid, ppid, cpu, rss, etime, comm = fields
        try:
            samples.append(ProcessSample(
                pid=int(pid),
                ppid=int(ppid),
                cpu_percent=float(cpu),
                rss_mb=int(rss) / 1024.0,
                elapsed_seconds=parse_elapsed(etime),
                executable=comm.strip(),
            ))
        except ValueError:
            continue
    return samples


# Background work the user did not start by hand but that costs CPU.
AUTOMATION_NAMES = {
    "BackgroundShortcutRunner": "Phím tắt (Shortcuts) chạy nền",
    "siriactionsd": "Phím tắt (Shortcuts) chạy nền",
    "cron": "Lịch chạy định kỳ (cron)",
    "mds_stores": "Spotlight đang lập chỉ mục",
    "mdworker_shared": "Spotlight đang lập chỉ mục",
    "backupd": "Time Machine đang sao lưu",
    "photoanalysisd": "Ảnh đang phân tích thư viện",
}
# Commands a person starts in a terminal: they run for hours and belong to a project folder.
DEV_JOB_NAMES = {"node", "cargo", "rustc", "xelatex", "pdflatex", "pytest", "uv", "ruff", "swift-build", "xcodebuild"}
AI_AGENT_NAMES = {"claude", "ollama", "codex", "gemini"}
IDLE_DIRS = {"", "/", "/Users", "/private", "/tmp"}


def is_dev_job_name(base: str) -> bool:
    return base in DEV_JOB_NAMES or base.lower().startswith("python")


def categorize(executable: str) -> tuple:
    """(display name, category): what kind of task this executable is."""
    base = os.path.basename(executable.rstrip("/")) or executable
    if base in AUTOMATION_NAMES:
        return AUTOMATION_NAMES[base], "automation"
    if is_dev_job_name(base):
        return ("Python" if base.lower().startswith("python") else base), "dev_job"
    if base in AI_AGENT_NAMES:
        return base, "ai_agent"
    match = _APP_SEGMENT.search(executable)
    if match:
        return match.group(1), "app"
    if executable.startswith(("/System/", "/usr/", "/sbin/", "/bin/")):
        return base, "system"
    return base, "process"


def project_from_cwd(cwd: str) -> str:
    """Folder name that tells which project a terminal job belongs to ("" if unknown)."""
    cwd = (cwd or "").rstrip("/")
    home = os.path.expanduser("~").rstrip("/")
    if cwd in IDLE_DIRS or cwd == home:
        return ""
    return os.path.basename(cwd)


def group_processes(samples: Sequence[ProcessSample],
                    projects: Optional[Dict[int, str]] = None) -> List[TaskGroup]:
    projects = projects or {}
    groups: Dict[tuple, TaskGroup] = {}
    for sample in samples:
        name, category = categorize(sample.executable)
        project = projects.get(sample.pid, "") if category == "dev_job" else ""
        group = groups.setdefault((name, project), TaskGroup(name=name, category=category, project=project))
        group.cpu_percent += sample.cpu_percent
        group.rss_mb += sample.rss_mb
        group.process_count += 1
        group.longest_elapsed_seconds = max(group.longest_elapsed_seconds, sample.elapsed_seconds)
    return sorted(groups.values(), key=lambda g: (-g.cpu_percent, -g.rss_mb, g.name))


def classify_load(group: TaskGroup) -> str:
    """Return "heavy", "moderate" or "idle" for one grouped task.

    ps reports CPU as a percentage of ONE core, so a group can exceed 100.
    - heavy: at least half a core, or a quarter of a core held for an hour or more
      (a steady drain matters more than a spike that ps has mostly averaged away).
    - moderate: 10% of a core or more, or 2 GB or more resident (a model kept in memory).
    - idle: everything else.
    """
    sustained = group.longest_elapsed_seconds >= 3600
    if group.cpu_percent >= 50.0 or (sustained and group.cpu_percent >= 25.0):
        return "heavy"
    if group.cpu_percent >= 10.0 or group.rss_mb >= 2048:
        return "moderate"
    return "idle"


def _default_cwd_runner(pids: Sequence[int]) -> str:
    """Working directory of each pid (``lsof -Fn``): a path, never file contents or arguments."""
    if not pids:
        return ""
    proc = subprocess.run(
        ("/usr/sbin/lsof", "-a", "-d", "cwd", "-Fpn", "-p", ",".join(str(p) for p in pids)),
        capture_output=True, text=True, timeout=10, check=False,
    )
    return proc.stdout


def parse_lsof_cwd(output: str) -> Dict[int, str]:
    cwds: Dict[int, str] = {}
    pid = None
    for line in (output or "").splitlines():
        if line.startswith("p") and line[1:].isdigit():
            pid = int(line[1:])
        elif line.startswith("n") and pid is not None:
            cwds[pid] = line[1:]
    return cwds


def _default_runner() -> str:
    proc = subprocess.run(PS_COMMAND, capture_output=True, text=True, timeout=10, check=False)
    if proc.returncode != 0:
        raise ValueError("Không đọc được danh sách tiến trình (ps lỗi).")
    return proc.stdout


def snapshot(
    runner: Optional[Callable[[], str]] = None,
    limit: int = 10,
    cpu_cores: Optional[int] = None,
    load_average: Optional[float] = None,
    cwd_runner: Optional[Callable[[Sequence[int]], str]] = None,
) -> Dict[str, Any]:
    samples = parse_ps((runner or _default_runner)())
    # Only terminal jobs need a project lookup, and only the busiest few.
    dev = sorted((s for s in samples if categorize(s.executable)[1] == "dev_job"),
                 key=lambda s: -s.cpu_percent)[:20]
    try:
        cwds = parse_lsof_cwd((cwd_runner or _default_cwd_runner)([s.pid for s in dev]))
    except (OSError, subprocess.SubprocessError):
        cwds = {}
    projects = {pid: project_from_cwd(cwd) for pid, cwd in cwds.items()}
    groups = group_processes(samples, projects)
    cores = cpu_cores if cpu_cores is not None else (os.cpu_count() or 1)
    if load_average is None:
        try:
            load_average = os.getloadavg()[0]
        except (OSError, AttributeError):
            load_average = 0.0
    rows = []
    for group in groups[: max(1, int(limit))]:
        row = {
            "name": group.name,
            "category": group.category,
            "cpu_percent": round(group.cpu_percent, 1),
            "memory_mb": round(group.rss_mb),
            "process_count": group.process_count,
            "running_seconds": group.longest_elapsed_seconds,
            "load": classify_load(group),
        }
        if group.project:  # the dispatcher contract rejects empty strings
            row["project"] = group.project
        rows.append(row)
    total_cpu = round(sum(g.cpu_percent for g in groups), 1)
    return {
        "title": "Những gì đang chiếm máy",
        "tasks": rows,
        "total_cpu_percent": total_cpu,
        "cpu_cores": cores,
        "load_average_1m": round(float(load_average), 2),
        "read_only": True,
        "note": (
            "Chỉ đọc, không đóng hay dừng gì. CPU tính theo một nhân (100 là đầy một nhân); "
            "ps đo trung bình gần đây, không phải tức thời. RAM là RSS, có thể thấp hơn Activity Monitor "
            "vì không tính bộ nhớ nén."
        ),
    }


CATEGORY_LABELS = {
    "app": "Ứng dụng",
    "dev_job": "Việc trong terminal",
    "ai_agent": "Agent AI",
    "automation": "Chạy nền",
    "system": "Hệ thống",
    "process": "Tiến trình",
}


def format_duration_vi(seconds: int) -> str:
    seconds = max(0, int(seconds))
    if seconds < 60:
        return "vài giây"
    if seconds < 3600:
        return f"{seconds // 60} phút"
    if seconds < 86400:
        hours, rest = divmod(seconds, 3600)
        return f"{hours} giờ {rest // 60} phút" if rest // 60 else f"{hours} giờ"
    days, rest = divmod(seconds, 86400)
    return f"{days} ngày {rest // 3600} giờ" if rest // 3600 else f"{days} ngày"


def format_memory(megabytes: float) -> str:
    return f"{megabytes / 1024:.1f} GB" if megabytes >= 1024 else f"{megabytes:.0f} MB"


def card_payload(result: Dict[str, Any]) -> Dict[str, Any]:
    """Presentation-ready card for the desk: text already formatted, bars already scaled."""
    tasks = result.get("tasks", [])
    cores = max(1, int(result.get("cpu_cores", 1)))
    load = float(result.get("load_average_1m", 0.0))
    busiest = max((t["cpu_percent"] for t in tasks), default=0.0) or 1.0
    rows = []
    for task in tasks:
        detail = []
        if task.get("project"):
            detail.append(f"dự án {task['project']}")
        if task["process_count"] > 1:
            detail.append(f"{task['process_count']} tiến trình")
        detail.append(f"chạy {format_duration_vi(task['running_seconds'])}")
        rows.append({
            "title": task["name"],
            "subtitle": " · ".join(detail),
            "category": task["category"],
            "category_label": CATEGORY_LABELS.get(task["category"], "Tiến trình"),
            "cpu_text": f"{task['cpu_percent']:.0f}% CPU",
            "mem_text": format_memory(task["memory_mb"]),
            "load": task["load"],
            "frac": round(min(1.0, task["cpu_percent"] / busiest), 3),
        })
    overloaded = load > cores
    return {
        "visual_type": "load",
        "title": result.get("title", "Những gì đang chiếm máy"),
        "headline": (f"Máy đang quá tải: tải {load:.0f} trên {cores} nhân" if overloaded
                     else f"Máy còn dư sức: tải {load:.1f} trên {cores} nhân"),
        "overloaded": overloaded,
        "rows": rows,
        "summary": result.get("note", ""),
    }


def observation_for_model(result: Dict[str, Any]) -> Dict[str, Any]:
    """Short text for the model: the desk card already shows the full list to the user."""
    card = card_payload(result)
    lines = [f"{r['title']} ({r['category_label']}): {r['cpu_text']}, {r['mem_text']}, {r['subtitle']}"
             for r in card["rows"][:6]]
    return {"headline": card["headline"], "heaviest_first": lines,
            "instruction": "Answer in the user's language in 2-3 sentences naming the top items; the card lists the rest."}


def create_running_tasks_capability(runner: Optional[Callable[[], str]] = None) -> Capability:
    capability = Capability(
        name="running_tasks",
        title="Tác vụ đang chạy",
        description="Xem ứng dụng và tiến trình nào đang chiếm CPU và RAM trên máy (chỉ đọc).",
    )

    def handle_list_running_tasks(args: Dict[str, Any], **context) -> Any:
        limit = args.get("limit", 10)
        try:
            limit = int(limit)
        except (TypeError, ValueError):
            raise ValueError("limit phải là số nguyên.")
        if not 1 <= limit <= 50:
            raise ValueError("limit phải từ 1 đến 50.")
        return snapshot(runner=context.get("process_runner") or runner, limit=limit,
                        cwd_runner=context.get("cwd_runner"))

    capability.register_operation(OperationDefinition(
        name="list_running_tasks",
        description=(
            "Read-only: list the applications and processes using the most CPU and memory on this Mac, "
            "grouped per application (helpers merged), with how long each has been running. "
            "Use it when the user asks what is slowing the machine or what is running. "
            "It never quits or signals anything."
        ),
        parameters={
            "type": "object",
            "properties": {
                "limit": {"type": "integer", "minimum": 1, "maximum": 50,
                          "description": "How many groups to return, heaviest first (default 10)."},
            },
        },
        handler=handle_list_running_tasks,
        artifact_kind="running_tasks",
        result_contract=RUNNING_TASKS_CONTRACT,
        view_factory=view_running_tasks,
        observation_formatter=observation_for_model,
    ))
    return capability
