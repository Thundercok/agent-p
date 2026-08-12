#!/bin/zsh
# Installs the `rat` launcher (plus `p` / `wakeup` / `heyrat` aliases) into ~/.local/bin.
set -euo pipefail
REPO="${0:A:h:h}"
DEST="${1:-$HOME/.local/bin}"
mkdir -p "$DEST"
rm -f "$DEST/rat" "$DEST/p" "$DEST/wakeup" "$DEST/heyrat"  # drop old launchers/symlinks before writing
sed "s#\${RAT_REPO:-\${AGENT_P_REPO:-\$HOME/Documents/Github/agent-p}}#\${RAT_REPO:-$REPO}#" "$REPO/tools/rat-launcher.sh" > "$DEST/rat"
chmod +x "$DEST/rat"
for alias in p wakeup heyrat; do ln -sf rat "$DEST/$alias"; done
echo "Installed rat, p, wakeup, heyrat -> $DEST (repo: $REPO)"
