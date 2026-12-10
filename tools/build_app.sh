#!/bin/zsh
# Build dist/Agent-P.app with PyInstaller. Ad-hoc signed only: fine for running on
# this Mac or a test machine you install by hand, not for public download
# (that needs a Developer ID certificate and notarization).
set -euo pipefail
cd "${0:A:h}/.."

uv run --python 3.12 python -c "from agent_p.engine.local_translation import find_translation_directory as f, is_local_models_ready as r; import sys; sys.exit(0 if r(f()) else 1)" \
  || { echo "Missing translation models: run tools/prepare_agent_p_translation_models.py first." >&2; exit 1; }

uv run --python 3.12 --group dev pyinstaller --noconfirm --clean \
  --workpath build/pyinstaller --distpath dist packaging/AgentP.spec

codesign --force --deep --sign - dist/Agent-P.app
echo "Built: dist/Agent-P.app ($(du -sh dist/Agent-P.app | cut -f1))"
