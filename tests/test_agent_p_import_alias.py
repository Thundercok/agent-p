"""`agent_p` / `agent_p_core` (the Agent-P package names) still import, as the RAT modules themselves."""
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_agent_p_core_submodule_is_the_rat_core_module():
    import agent_p_core
    import agent_p_core.legacy
    import rat_core
    import rat_core.legacy

    assert agent_p_core is rat_core
    assert agent_p_core.legacy is rat_core.legacy
    from agent_p_core.legacy import bridge_legacy_env

    assert bridge_legacy_env is rat_core.legacy.bridge_legacy_env


def test_agent_p_package_is_the_rat_package():
    import agent_p
    import rat

    assert agent_p is rat


def test_python_dash_m_runs_the_rat_module():
    script = "import runpy, sys; sys.argv=['x']; runpy.run_module('agent_p_core.legacy', run_name='not_main')"
    result = subprocess.run([sys.executable, "-c", script], cwd=ROOT, capture_output=True, text=True, check=False)
    assert result.returncode == 0, result.stderr
