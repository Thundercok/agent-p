"""
agent_p.main — Primary entry point for Agent-P (GUI & CLI).
"""

from __future__ import annotations

import logging
import os
import sys

from agent_p_core.bootstrap import initialize as initialize_core
from agent_p.app.router import cli_main, route_request, run_resident_app

os.environ.setdefault("QT_QUICK_CONTROLS_STYLE", "Basic")

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] (%(name)s) %(message)s",
)
logger = logging.getLogger("agent_p.main")


def main() -> None:
    initialize_core()
    route_request(sys.argv[1:])


if __name__ == "__main__":
    main()
