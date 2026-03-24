"""Lightweight commands work when GUI and inference dependencies are absent."""
import json
import os
from pathlib import Path
import subprocess
import sys

import pytest

ROOT = Path(__file__).resolve().parents[1]

PROGRAM = r'''
import contextlib, importlib.abc, io, json, runpy, sys, threading
blocked = ('PyQt6', 'agent_p.ui', 'agent_p.os.app', 'numpy', 'fastembed', 'onnxruntime',
           'torch', 'mlx', 'mlx_lm', 'agent_p.engine.hybrid_search', 'agent_p.crawler.indexer')
class NoHeavyDependencies(importlib.abc.MetaPathFinder):
    def find_spec(self, fullname, path=None, target=None):
        if any(fullname == p or fullname.startswith(p+'.') for p in blocked):
            raise AssertionError('Unneeded dependency: '+fullname)
sys.meta_path.insert(0, NoHeavyDependencies())
def audit(event, args):
    if event in ('socket.connect', 'subprocess.Popen'):
        raise AssertionError('Lightweight command attempted '+event)
sys.addaudithook(audit)
case = json.loads(sys.argv[1])
before = (sys.excepthook, threading.excepthook)
sys.argv = case['argv']
output = io.StringIO()
code = 0
with contextlib.redirect_stdout(output):
    try:
        if case['kind'] == 'file':
            runpy.run_path('main.py', run_name='__main__')
        elif case['kind'] == 'import':
            import agent_p.main
        else:
            runpy.run_module(case['module'], run_name='__main__')
    except SystemExit as exc:
        code = exc.code or 0
assert (sys.excepthook, threading.excepthook) == before
assert not any(n == p or n.startswith(p+'.') for n in sys.modules for p in blocked)
print(json.dumps({'exit_code': code, 'stdout': output.getvalue()}))
'''


@pytest.mark.parametrize('case,expected', [
    ({'kind': 'import', 'argv': ['agent_p.main']}, ''),
    ({'kind': 'module', 'module': 'agent_p.main', 'argv': ['agent_p.main', '--help']}, 'usage:'),
    ({'kind': 'module', 'module': 'agent_p.cli', 'argv': ['agent_p.cli', '--help']}, 'usage:'),
    ({'kind': 'file', 'argv': ['main.py', '--help']}, 'usage:'),
    *[({'kind': 'module', 'module': 'agent_p.main', 'argv': ['agent_p.main', command, '--help']}, 'usage:')
      for command in ('search', 'index', 'ask', 'ask-file', 'dedup', 'status')],
    ({'kind': 'module', 'module': 'agent_p.main', 'argv': ['agent_p.main', 'init-shell']}, 'p()'),
    ({'kind': 'module', 'module': 'agent_p.main', 'argv': ['agent_p.main', '2+2']}, '4'),
])
def test_lightweight_command_needs_no_gui_model_or_service(tmp_path, case, expected):
    # A sentinel database must not be opened, migrated or replaced by help and
    # direct commands, even when configured at the normal application boundary.
    database = tmp_path / 'unused.db'
    database.write_bytes(b'preserve this uninitialized database')
    environment = dict(os.environ, AGENT_P_DB_PATH=str(database), PYTHONDONTWRITEBYTECODE='1')
    result = subprocess.run([sys.executable, '-c', PROGRAM, json.dumps(case)],
                            cwd=ROOT, env=environment, capture_output=True, text=True, timeout=20)
    assert result.returncode == 0, result.stderr
    response = json.loads(result.stdout)
    assert response['exit_code'] == 0
    assert expected in response['stdout']
    assert database.read_bytes() == b'preserve this uninitialized database'


@pytest.mark.parametrize('command,mode', [('spotlight', 'spotlight'), ('--daemon', 'daemon'),
                                         ('finder', 'finder'), ('widget', 'widget')])
def test_gui_route_keeps_exception_hooks_before_launch(monkeypatch, command, mode):
    from types import ModuleType
    from agent_p import main as entry
    from agent_p.os import crash_shield

    events = []
    monkeypatch.setattr(crash_shield, 'install_crash_shield', lambda: events.append('shield'))
    backend = ModuleType('agent_p.os.app')
    backend.run_resident_app = lambda mode: events.append(('launch', mode))
    monkeypatch.setitem(sys.modules, 'agent_p.os.app', backend)
    monkeypatch.setattr(sys, 'argv', ['agent_p.main', command])
    entry.main()
    assert events == ['shield', ('launch', mode)]
