"""Tests for standalone SmartNoteCoordinator."""

from __future__ import annotations


def test_smart_note_coordinator_standalone_lifecycle():
    """Verify SmartNotes work independently of any domain plugin."""
    from agent_p.ui.quick_pdf_controller import QuickPDFController

    ctrl = QuickPDFController(auto_init_finder=False)
    ctrl.ready()
    try:
        note_id = ctrl.synthesizeSmartNote(
            "Họp nhóm chốt kiến trúc plugin: cần hoàn thiện MCP client trước thứ Sáu.",
            "decision",
            "Kiến trúc Plugin",
        )
        assert note_id
        active = ctrl.snapshot["activeNote"]
        assert active is not None
        assert active["title"] == "Kiến trúc Plugin"

        expanded = ctrl.expandNoteSection("Tóm tắt", "Bổ sung tiêu chí kiểm thử CI.")
        assert expanded is True
    finally:
        ctrl.close()
