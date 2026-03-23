"""Permanent architectural guardrails against RAT Lite UI/state-machine overengineering."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

FORBIDDEN_PATHS = (
    "agent_p/ui/look_interaction.py",
    "agent_p/ui/mini_clipboard.py",
    "agent_p/ui/mini_floaty.py",
    "agent_p/ui/mini_translate.py",
    "agent_p/engine/mini_semantic.py",
    "agent_p/kernel/capabilities/source_analysis.py",
    "agent_p/kernel/capabilities/invoices.py",
    "nesy_docai",
    "modules/docai",
    "agent_p/ui/quick/LookSurface.qml",
    "agent_p/ui/quick/SpeechBubble.qml",
    "agent_p/ui/quick/CompanionStatus.qml",
    "agent_p/ui/quick/PaperDesk.qml",
    "tools/package_rat_translate.sh",
    "tools/build_rat_translate_app.sh",
    "tools/build_rat_mini_preflight.sh",
    "tools/apple_translation_probe.swift",
    "scripts/check_rat_mini.py",
    "scripts/check_rat_mini_embedding.py",
    "scripts/prepare_rat_mini_embedding.py",
    "RAT Dich.spec",
    "agent_p/assets/rat_look_error_seated_v1.png",
    "agent_p/assets/rat_look_head_v1.png",
    "agent_p/assets/rat_look_head_v2.png",
    "agent_p/assets/rat_look_idle_seated_v1.png",
    "agent_p/assets/rat_look_peek_v1.png",
    "docs/contracts/transient_workbench.md",
    "docs/contracts/speech_bubble.md",
    "docs/rat_mini_look_modes.md",
    "docs/design/rat-mascot-backlog-20261028",
    "docs/design/rat-gemini-ui-kit-20261029",
    "docs/design/rat-gemini-ui-kit-20261029.zip",
    "docs/design/rat-app-icon-20261028",
    "agent_p/assets/app_icons",
    "tools/export_rat_app_icons.py",
    "agent_p/bin/spider",
    "agent_p/crawler/spider_adapter.py",
    "rat/mini.py",
    "rat/mini_bundle_check.py",
    "agent_p/kernel/capabilities/mini_setup.py",
    "agent_p/ui/mini_quick.py",
    "agent_p/ui/mini_quick_controller.py",
    "agent_p/ui/mini_views.py",
    "agent_p/ui/mini_shell.py",
    "agent_p/ui/mini_preferences.py",
    "agent_p/ui/mini_presentation.py",
    "agent_p/ui/mini_worker.py",
    "agent_p/ui/mini_diagnostics.py",
    "agent_p/ui/mini_instance.py",
    "agent_p/ui/mini_placement.py",
    "agent_p/ui/selection_placement.py",
)


def test_deleted_overengineered_files_are_never_resurrected():
    resurrected = [rel for rel in FORBIDDEN_PATHS if (ROOT / rel).exists()]
    assert not resurrected, f"Forbidden legacy/overengineered files resurrected: {resurrected}"
    bak_files = [p.name for p in ROOT.glob("*.bak")] + [p.name for p in ROOT.glob("*.pre-task*")]
    assert not bak_files, f"Do not commit root .bak / .pre-task backup files: {bak_files}"
