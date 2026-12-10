"""The resident app registers hotkeys through the native helper; no Accessibility prompt on that path."""
from unittest.mock import Mock

import pytest

from agent_p.config import Config
from agent_p.os import hotkey


@pytest.fixture
def registrations(monkeypatch):
    """Replace the real helper process with a recorder."""
    created = []

    class FakeRegistration:
        def __init__(self, callback, on_error=None, chord_name=None, **kwargs):
            self.callback, self.on_error, self.chord_name = callback, on_error, chord_name
            self.close = Mock()
            created.append(self)

    monkeypatch.setattr(hotkey, 'native_helper_available', lambda: True)
    monkeypatch.setattr('agent_p.os.mini_hotkey.HotkeyRegistration', FakeRegistration)
    monkeypatch.setattr(hotkey, 'is_accessibility_trusted', Mock(side_effect=AssertionError('prompted')))
    monkeypatch.setattr(hotkey, 'request_accessibility_permission', Mock(side_effect=AssertionError('prompted')))
    return created


def test_native_backend_registers_both_chords_without_accessibility(registrations):
    toggle, quicklook = Mock(), Mock()
    manager = hotkey.GlobalHotkeyManager(toggle, quicklook, 'option_shift_space', 'option_shift_r')
    assert manager.start() is True
    assert manager.backend == 'native' and manager.status == 'started'
    assert [r.chord_name for r in registrations] == ['option_shift_space', 'option_shift_r']
    assert not manager.needs_accessibility
    registrations[0].callback()
    toggle.assert_called_once()


def test_equal_chords_register_once(registrations):
    manager = hotkey.GlobalHotkeyManager(Mock(), Mock(), 'option_shift_r', 'option_shift_r')
    assert manager.start()
    assert [r.chord_name for r in registrations] == ['option_shift_r']


def test_stop_closes_every_registration(registrations):
    manager = hotkey.GlobalHotkeyManager(Mock(), Mock(), 'option_shift_space', 'option_shift_r')
    manager.start()
    manager.stop()
    assert all(r.close.called for r in registrations)
    assert manager.status == 'stopped' and not manager._running


def test_restart_does_not_leave_a_second_registration_alive(registrations):
    manager = hotkey.GlobalHotkeyManager(Mock(), None, 'option_shift_space')
    manager.start()
    first = registrations[0]
    assert manager.restart()
    first.close.assert_called_once()
    assert len(registrations) == 2


def test_helper_failure_is_reported_not_swallowed(monkeypatch):
    monkeypatch.setattr(hotkey, 'native_helper_available', lambda: True)

    def boom(*args, **kwargs):
        raise OSError('helper did not report READY')

    monkeypatch.setattr('agent_p.os.mini_hotkey.HotkeyRegistration', boom)
    manager = hotkey.GlobalHotkeyManager(Mock(), None, 'option_shift_space')
    assert manager.start() is False
    assert manager.status == 'error' and 'READY' in manager.last_error


def test_runtime_helper_error_marks_manager_stopped(registrations):
    manager = hotkey.GlobalHotkeyManager(Mock(), None, 'option_shift_space')
    manager.start()
    registrations[0].on_error('helper exited')
    assert manager.status == 'error' and not manager._running and manager.last_error == 'helper exited'


def test_missing_helper_falls_back_to_pynput_which_needs_accessibility(monkeypatch):
    monkeypatch.setattr(hotkey, 'native_helper_available', lambda: False)
    manager = hotkey.GlobalHotkeyManager(Mock())
    assert manager.needs_accessibility


def test_unsupported_saved_chord_falls_back_to_default():
    assert hotkey.resolve_chord('<cmd>+<shift>+<space>', 'option_shift_space') == 'option_shift_space'
    assert hotkey.resolve_chord('control_option_space', 'option_shift_space') == 'control_option_space'
    assert hotkey.resolve_chord(None, 'option_shift_r') == 'option_shift_r'


def test_config_defaults_match_the_plan_and_display_symbols(monkeypatch, tmp_path):
    monkeypatch.delenv('AGENT_P_HOTKEY', raising=False)
    monkeypatch.delenv('AGENT_P_QUICKLOOK_HOTKEY', raising=False)
    monkeypatch.setattr('agent_p.config.CONFIG_FILE', tmp_path / 'missing.json')
    cfg = Config()
    assert cfg.global_hotkey == 'option_shift_space'
    assert cfg.get_hotkey_display() == '⌥⇧Space'
    assert cfg.get_hotkey_display(cfg.quicklook_hotkey) == '⌥⇧R'
    assert cfg.get_hotkey_display('<cmd>+<shift>+<space>') == '⌘ + ⇧ + Space'


def test_checked_in_helper_matches_the_current_build_id():
    """A stale binary announces an older build, never matches the READY line, and silently kills every hotkey."""
    import sys
    from pathlib import Path
    from agent_p.engine.mini_version import BUILD
    helper = Path(__file__).resolve().parents[1] / 'agent_p/bin/agent-p-hotkey'
    if sys.platform != 'darwin' or not helper.is_file():
        pytest.skip('native helper is macOS only')
    assert BUILD.encode() in helper.read_bytes(), 'rebuild with: zsh tools/build_agent_p_hotkey.sh'


def test_displayed_shortcut_is_the_registered_chord_when_config_holds_an_old_string(registrations, monkeypatch, tmp_path):
    # A config.json saved by the pynput-era app still says "<cmd>+<shift>+<space>", but the native helper
    # registers the default chord. The desk must show what the key really is.
    monkeypatch.delenv('AGENT_P_HOTKEY', raising=False)
    monkeypatch.setattr('agent_p.config.CONFIG_FILE', tmp_path / 'missing.json')
    monkeypatch.setattr(hotkey, '_active_hotkey_manager', None)
    cfg = Config()
    cfg.global_hotkey = '<cmd>+<shift>+<space>'
    assert cfg.get_hotkey_display() == '⌥⇧Space'  # no manager yet, helper present: the default chord

    monkeypatch.setattr('agent_p.os.hotkey.config', cfg)
    manager = hotkey.GlobalHotkeyManager(Mock(), None)
    assert manager.start() is True
    assert cfg.get_hotkey_display() == '⌥⇧Space'
    manager.stop()
