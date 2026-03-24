"""
agent_p.config — Configuration management for Agent-P assistant.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any, Dict, List, Optional

# Default Paths
HOME_DIR = Path.home()
AGENT_P_DIR = Path(os.environ.get("AGENT_P_STATE_DIR") or HOME_DIR / ".agent-p").expanduser()

CONFIG_FILE = AGENT_P_DIR / "config.json"
DEFAULT_DB_PATH = AGENT_P_DIR / "agent_p_index.db"


def _adopt_legacy_index(db_path: Path = DEFAULT_DB_PATH) -> None:
    """Rename the pre-rename index (rat_index.db and its WAL files) so existing installs keep their index."""
    legacy = db_path.with_name("rat_index.db")
    if db_path.exists() or not legacy.is_file():
        return
    try:
        for suffix in ("", "-wal", "-shm"):
            source = legacy.with_name(legacy.name + suffix)
            if source.exists():
                os.replace(source, db_path.with_name(db_path.name + suffix))
    except OSError:
        pass


_adopt_legacy_index()

# Default directories to watch & index
DEFAULT_WATCH_DIRS = [
    str(HOME_DIR / "Downloads"),
    str(HOME_DIR / "Documents"),
    str(HOME_DIR / "Desktop"),
]

# Supported Extensions
SUPPORTED_EXTENSIONS = {
    # Documents
    ".pdf", ".docx", ".doc", ".pptx", ".ppt", ".xlsx", ".xls", ".csv", ".rtf",
    # Plain text & Notes
    ".txt", ".md", ".markdown", ".rst",
    # Code & Configs
    ".py", ".js", ".jsx", ".ts", ".tsx", ".html", ".css", ".json", ".yaml", ".yml",
    ".toml", ".sh", ".sql", ".xml", ".log",
    # Images (Metadata & OCR)
    ".jpg", ".jpeg", ".png", ".webp"
}

# Directories to always ignore (system, hidden, build, and sensitive credentials)
IGNORE_DIRS = {
    ".git", ".svn", ".hg", "node_modules", ".venv", "venv", "env",
    "__pycache__", ".pytest_cache", ".cargo", "target", "build", "dist", "dmg_temp",
    "Library", "Applications", ".Trash", ".cache", ".local", "RAWs",
    "Photos", "Photos Library.photoslibrary", "Movies", "Music", "Podcasts",
    ".npm", ".cargo", ".rustup", "Pods",
    # Sensitive credentials & vaults
    ".ssh", ".gnupg", "Keychain", "Keychains", ".aws", ".azure", ".docker",
    ".config", ".kube", ".terraform"
}

# Folders of machine-generated output, matched without case. Experiment runs write tens of
# thousands of small JSON/log files here; indexing one research repo's results/ took 4.5 h
# and 6 GB, and a running job keeps adding more for the watcher to pick up.
GENERATED_OUTPUT_DIRS = {
    "results", "outputs", "runs", "logs", "checkpoints", "wandb", "mlruns", "lightning_logs",
}

# Ignore file patterns (temporary, system, and sensitive credentials/keys)
IGNORE_PATTERNS = {
    ".DS_Store", "Thumbs.db", "desktop.ini", "*.tmp", "*.swp", "~$*", "*.pyc",
    # Sensitive secrets, tokens, private keys, and credential vaults
    ".env", ".env.*", "*.pem", "*.key", "*.p12", "*.pfx", "*.cer", "*.crt",
    "*.kdbx", "*.keystore", "*.jks", "id_rsa*", "id_ed25519*",
    "credentials.json", "*service-account*.json", "*service_account*.json",
    "*firebase-adminsdk*.json", "*client_secret*.json",
    "*.wallet", "*seed_phrase*", "*recovery_phrase*", "master.key"
}

MAX_FILE_SIZE_BYTES = 30 * 1024 * 1024  # 30 MB limit for deep text extraction


def is_on_battery() -> bool:
    """Check if macOS machine is running on battery power."""
    import platform
    import subprocess
    if platform.system() == "Darwin":
        try:
            res = subprocess.run(["pmset", "-g", "batt"], capture_output=True, text=True, timeout=1)
            return "Battery Power" in res.stdout
        except Exception:
            return False
    return False


def set_thread_qos_background() -> bool:
    """Set current thread QoS to QOS_CLASS_BACKGROUND on macOS (Apple Silicon E-cores)."""
    import ctypes
    import platform
    if platform.system() == "Darwin":
        try:
            lib = ctypes.CDLL("libSystem.dylib")
            # 0x09 is QOS_CLASS_BACKGROUND in macOS pthread
            res = lib.pthread_set_qos_class_self_np(0x09, 0)
            return res == 0
        except Exception:
            pass
    return False



class Config:
    def __init__(self) -> None:
        self.db_path: str = str(Path(os.getenv("AGENT_P_DB_PATH") or DEFAULT_DB_PATH).expanduser())
        self.indexed_directories: List[str] = [
            d for d in DEFAULT_WATCH_DIRS if os.path.exists(d)
        ]

        self.llm_provider: str = "auto"  # "auto", "slm", "gemini", "openai", "ollama", "offline"
        self.gemini_api_key: str = os.getenv("GEMINI_API_KEY", "")
        self.openai_api_key: str = os.getenv("OPENAI_API_KEY", "")
        self.ollama_url: str = os.getenv("OLLAMA_URL", "http://localhost:11434")
        self.ollama_model: str = "qwen2.5:1.5b"
        self.assistant_model: str = ""  # Assistant-only override; empty inherits SLM.
        # Optional native selected-document backend; GUI wiring is explicit.
        self.document_model_path: str = ""
        self.document_model_preload: bool = False
        self.use_slm: bool = True
        self.auto_watch: bool = True
        self.max_results: int = 15
        self.default_member_name: str = os.getenv("AGENT_P_PROFILE_NAME", "Huy")
        # Names from agent_p.os.hotkey_chords; the native helper registers them without Accessibility.
        self.global_hotkey: str = os.getenv("AGENT_P_HOTKEY", "option_shift_space")
        self.quicklook_hotkey: str = os.getenv("AGENT_P_QUICKLOOK_HOTKEY", "option_shift_r")
        self.first_run_completed: bool = False
        self.launch_at_login: bool = False
        self.memory_sentinel_enabled: bool = True
        self.deep_idle_timeout_seconds: float = 2700.0  # 45 minutes
        self.memory_pressure_eviction_enabled: bool = True
        self.load()
        # Explicit launch overrides take precedence over saved native settings.
        native_path = os.getenv("AGENT_P_DOCUMENT_MODEL_PATH")
        if native_path is not None:
            self.document_model_path = native_path.strip()
        native_preload = os.getenv("AGENT_P_DOCUMENT_MODEL_PRELOAD")
        if native_preload is not None:
            self.document_model_preload = native_preload.strip().lower() in ("1", "true", "yes")

    def get_hotkey_display(self, key: Optional[str] = None) -> str:
        """Return native macOS symbols for a chord name or pynput string, by default global_hotkey."""
        from agent_p.os.hotkey_chords import CHORDS, DEFAULT_CHORD
        if key is None:
            # Show the chord that is really registered, not the raw setting: an old
            # "<cmd>+<shift>+<space>" in config.json is replaced by the default chord.
            from agent_p.os.hotkey import get_active_hotkey_manager, native_helper_available
            manager = get_active_hotkey_manager()
            if manager is not None and manager._running and manager.backend == "native" and manager.toggle_chord in CHORDS:
                return CHORDS[manager.toggle_chord][2]
            key = self.global_hotkey
            if key not in CHORDS and native_helper_available():
                key = DEFAULT_CHORD
        if key in CHORDS:
            return CHORDS[key][2]
        key = key.replace("<alt>", "⌥").replace("<option>", "⌥")
        key = key.replace("<shift>", "⇧")
        key = key.replace("<cmd>", "⌘").replace("<super>", "⌘")
        key = key.replace("<ctrl>", "⌃")
        key = key.replace("<space>", "Space")
        key = key.replace("<", "").replace(">", "")
        parts = [p.strip().capitalize() if p.strip() not in ["⌥", "⇧", "⌘", "⌃"] else p.strip() for p in key.split("+")]
        return " + ".join(parts)

    def load(self) -> None:
        """Load settings from config.json if exists."""
        if CONFIG_FILE.exists():
            try:
                with open(CONFIG_FILE, "r", encoding="utf-8") as f:
                    data: Dict[str, Any] = json.load(f)
                    if "indexed_directories" in data:
                        self.indexed_directories = data["indexed_directories"]
                    if "llm_provider" in data:
                        self.llm_provider = data["llm_provider"]
                    if "gemini_api_key" in data and data["gemini_api_key"]:
                        self.gemini_api_key = data["gemini_api_key"]
                    if "openai_api_key" in data and data["openai_api_key"]:
                        self.openai_api_key = data["openai_api_key"]
                    if "ollama_url" in data:
                        self.ollama_url = data["ollama_url"]
                    if "ollama_model" in data:
                        self.ollama_model = data["ollama_model"]
                    if isinstance(data.get("assistant_model"), str):
                        self.assistant_model = data["assistant_model"]
                    if isinstance(data.get("document_model_path"), str):
                        self.document_model_path = data["document_model_path"].strip()
                    if type(data.get("document_model_preload")) is bool:
                        self.document_model_preload = data["document_model_preload"]
                    if "auto_watch" in data:
                        self.auto_watch = data["auto_watch"]
                    if "max_results" in data:
                        self.max_results = data["max_results"]
                    if "default_member_name" in data and isinstance(data["default_member_name"], str):
                        self.default_member_name = data["default_member_name"]
                    if "global_hotkey" in data:
                        self.global_hotkey = data["global_hotkey"]
                    if isinstance(data.get("quicklook_hotkey"), str):
                        self.quicklook_hotkey = data["quicklook_hotkey"]
                    if "first_run_completed" in data:
                        self.first_run_completed = data["first_run_completed"]
                    if "launch_at_login" in data:
                        self.launch_at_login = data["launch_at_login"]
                    if "memory_sentinel_enabled" in data:
                        self.memory_sentinel_enabled = data["memory_sentinel_enabled"]
                    if "deep_idle_timeout_seconds" in data:
                        self.deep_idle_timeout_seconds = float(data["deep_idle_timeout_seconds"])
                    if "memory_pressure_eviction_enabled" in data:
                        self.memory_pressure_eviction_enabled = data["memory_pressure_eviction_enabled"]
            except Exception:
                pass

    def save(self) -> None:
        """Save settings to config.json."""
        data = {
            "first_run_completed": self.first_run_completed,
            "launch_at_login": self.launch_at_login,
            "indexed_directories": self.indexed_directories,
            "llm_provider": self.llm_provider,
            "gemini_api_key": self.gemini_api_key,
            "openai_api_key": self.openai_api_key,
            "ollama_url": self.ollama_url,
            "ollama_model": self.ollama_model,
            "assistant_model": self.assistant_model,
            "document_model_path": self.document_model_path,
            "document_model_preload": self.document_model_preload,
            "auto_watch": self.auto_watch,
            "max_results": self.max_results,
            "default_member_name": self.default_member_name,
            "global_hotkey": self.global_hotkey,
            "quicklook_hotkey": self.quicklook_hotkey,
            "memory_sentinel_enabled": self.memory_sentinel_enabled,
            "deep_idle_timeout_seconds": self.deep_idle_timeout_seconds,
            "memory_pressure_eviction_enabled": self.memory_pressure_eviction_enabled,
        }
        CONFIG_FILE.parent.mkdir(parents=True, exist_ok=True)
        with open(CONFIG_FILE, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2, ensure_ascii=False)


# Global singleton instance
config = Config()
