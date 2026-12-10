# PyInstaller spec for Agent-P.app (Apple Silicon, onedir bundle).
# Build with: zsh tools/build_app.sh   (output: dist/Agent-P.app)
#
# Runtime code already looks for data under sys._MEIPASS/agent_p/..., so every
# data folder keeps its repo-relative path inside the bundle.
from pathlib import Path

from PyInstaller.utils.hooks import collect_data_files, collect_dynamic_libs, collect_submodules

ROOT = Path(SPECPATH).parent

datas = [
    (str(ROOT / "LICENSE"), "."),                # every copy of the app carries its license
    (str(ROOT / "agent_p/ui/quick"), "agent_p/ui/quick"),
    (str(ROOT / "agent_p/assets"), "agent_p/assets"),
    (str(ROOT / "agent_p/engine/snapshot.schema.json"), "agent_p/engine"),
    (str(ROOT / "tools/agent_p_translation_models.lock.json"), "tools"),
    (str(ROOT / "tools/agent_p_embedding_model.lock.json"), "tools"),
]
datas += collect_data_files("mlx")          # mlx.metallib: Metal kernels, loaded at runtime
datas += collect_data_files("mlx_lm")

# Native helpers (hotkey, Apple translate) stay executables in agent_p/bin.
_bin_dir = ROOT / "agent_p/bin"
binaries = [(str(p), "agent_p/bin") for p in sorted(_bin_dir.iterdir()) if p.is_file()] if _bin_dir.is_dir() else []
binaries += collect_dynamic_libs("mlx")

hiddenimports = (
    collect_submodules("Agent-P")
    + collect_submodules("document_intake")
    + collect_submodules("mlx_lm.models")   # model classes are imported by name from config.json
)

EXCLUDES = [
    "tkinter",
    "pytest",
]

a = Analysis(
    [str(ROOT / "main.py")],
    pathex=[str(ROOT)],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    excludes=EXCLUDES,
    noarchive=False,
)
pyz = PYZ(a.pure)
exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="Agent-P",
    console=False,
    target_arch="arm64",
    codesign_identity=None,
)
coll = COLLECT(exe, a.binaries, a.datas, name="Agent-P")
app = BUNDLE(
    coll,
    name="Agent-P.app",
    bundle_identifier="io.github.thundercok.agent-p",
    info_plist={
        "CFBundleDisplayName": "Agent-P",
        "CFBundleShortVersionString": "0.1.0",
        "LSMinimumSystemVersion": "13.0",
        "LSUIElement": True,                 # resident app: tray + hotkey, no Dock icon
        "NSHighResolutionCapable": True,
        "NSAppleEventsUsageDescription": "Agent-P mở và điều khiển ứng dụng khi bạn yêu cầu.",
    },
)
