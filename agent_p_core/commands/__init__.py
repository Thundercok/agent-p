"""Slash commands for the agent_p_core shell.

Layout:
    table.py     SLASH_COMMANDS catalogue
    types.py     CommandContext / CommandResult
    helpers.py   fzf, folder browsing, completer, model lists
    pickers.py   interactive inline pickers
    dispatch.py  dispatch_command (slash + `!` escapes)
"""
from __future__ import annotations

from agent_p_core.commands.dispatch import dispatch_command
from agent_p_core.commands.helpers import _browse_folders, _build_completer
from agent_p_core.commands.pickers import (
    pick_agent_or_setting,
    pick_agent_or_setting_async,
    pick_and_switch_session,
    pick_and_switch_session_async,
    pick_archived_chat_async,
    pick_project,
    pick_project_async,
    pin_prompt_slices_async,
    run_doctor_async,
)
from agent_p_core.commands.table import SLASH_COMMANDS
from agent_p_core.commands.types import CommandContext, CommandResult

__all__ = [
    "SLASH_COMMANDS",
    "CommandContext",
    "CommandResult",
    "_browse_folders",
    "_build_completer",
    "dispatch_command",
    "pick_agent_or_setting",
    "pick_agent_or_setting_async",
    "pick_and_switch_session",
    "pick_and_switch_session_async",
    "pick_archived_chat_async",
    "pick_project",
    "pick_project_async",
    "pin_prompt_slices_async",
    "run_doctor_async",
]
