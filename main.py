"""
main.py — Launch Agent-P (Smart File Finder, AI Assistant & PDF Desk).
Run GUI: python main.py                       (Unified Qt Quick Desk)
         python main.py quick-pdf             (Quick PDF mode)
         python main.py --daemon              (Resident app: tray + global hotkeys)
Run CLI: python main.py search "file word tuần trước"
         python main.py index
         python main.py status
"""

import os
import sys

os.environ.setdefault("QT_QUICK_CONTROLS_STYLE", "Basic")
from agent_p.main import main

if __name__ == "__main__":
    main()
