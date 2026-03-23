"""
Tests for agent_p.app.router mode routing and delegation.
"""

from __future__ import annotations

import sys
from unittest.mock import Mock, patch
import pytest

from agent_p.app.router import route_request, run_resident_app, cli_main


@pytest.fixture(autouse=True)
def _router_without_loaded_main(monkeypatch):
    # The router prefers a loaded agent_p.main for its runners. Drop it so every test
    # sees the router's own functions, whatever ran earlier in the session.
    monkeypatch.delitem(sys.modules, "agent_p.main", raising=False)


def test_router_diagnostics_dispatch(monkeypatch):
    mock_run_session = Mock(return_value=0)
    monkeypatch.setattr("agent_p.os.diagnostics.run_session", mock_run_session)

    with pytest.raises(SystemExit) as exc:
        route_request(["--diagnostics", "--json"])
    assert exc.value.code == 0
    mock_run_session.assert_called_once_with(["--json"])


def test_router_cli_subcommands(monkeypatch):
    for subcmd in ("search", "index", "status", "ask", "doctor", "--help"):
        mock_cli = Mock()
        monkeypatch.setattr("agent_p.app.router.cli_main", mock_cli)
        route_request([subcmd])
        mock_cli.assert_called_once()


def test_router_resident_modes(monkeypatch):
    cases = [
        (["--daemon"], "daemon"),
        (["-d"], "daemon"),
        (["spotlight"], "spotlight"),
        (["widgets"], "spotlight"),
        (["widget"], "widget"),
        (["mini"], "widget"),
        (["schedule"], "schedule"),
        (["finder"], "finder"),
        (["--mode=daemon"], "daemon"),
        (["--mode", "widget"], "widget"),
    ]
    for args, expected_mode in cases:
        mock_resident = Mock()
        monkeypatch.setattr("agent_p.app.router.run_resident_app", mock_resident)
        route_request(args)
        mock_resident.assert_called_once_with(mode=expected_mode)


def test_router_pdf_dispatch(monkeypatch):
    mock_quick = Mock(return_value=0)
    monkeypatch.setattr("agent_p.ui.quick_app.main", mock_quick)

    with pytest.raises(SystemExit):
        route_request(["quick-pdf", "report.pdf"])
    mock_quick.assert_called_once_with(["report.pdf"])

    mock_quick.reset_mock()
    with pytest.raises(SystemExit):
        route_request(["report.pdf"])
    mock_quick.assert_called_once_with(["report.pdf"])


def test_router_single_action_math(capsys):
    route_request(["tính", "12", "*", "12"])
    captured = capsys.readouterr()
    assert "144" in captured.out


def test_router_default_launches_quick_desk(monkeypatch):
    mock_quick = Mock(return_value=0)
    monkeypatch.setattr("agent_p.ui.quick_app.main", mock_quick)

    with pytest.raises(SystemExit):
        route_request([])
    mock_quick.assert_called_once_with([])


def test_router_non_math_query_falls_back_to_cli_search(monkeypatch):
    mock_cli = Mock()
    monkeypatch.setattr("agent_p.app.router.cli_main", mock_cli)

    route_request(["tài liệu giải tích"])
    mock_cli.assert_called_once()
