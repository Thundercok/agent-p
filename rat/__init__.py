"""
RAT — personal AI assistant: file search, reasoning, and bounded execution.
"""

# Importing rat_core has no side effects. The legacy env bridge and state-dir migration run only when an
# entry point calls rat_core.bootstrap.initialize() (rat.main does this at startup).
import rat_core  # noqa: F401

__version__ = "1.0.0"
