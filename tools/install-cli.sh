#!/bin/zsh
# Installs the `p` launcher (plus `wakeup` / `heyrat` aliases) into ~/.local/bin.
set -euo pipefail
REPO="${0:A:h:h}"
DEST="${1:-$HOME/.local/bin}"
mkdir -p "$DEST"
rm -f "$DEST/p" "$DEST/wakeup" "$DEST/heyrat"  # drop old symlinks before writing
rm -f "$DEST/p" "$DEST/wakeup" "$DEST/heyrat"
sed "s#\${AGENT_P_REPO:-\${RAT_REPO:-\$HOME/Documents/Github/agent-p}}#\${AGENT_P_REPO:-$REPO}#" "$REPO/tools/p-launcher.sh" > "$DEST/p"
chmod +x "$DEST/p"
for alias in wakeup heyrat; do ln -sf p "$DEST/$alias"; done
echo "Installed p, wakeup, heyrat -> $DEST (repo: $REPO)"
