"""
Agent-P — personal AI assistant: file search, reasoning, and bounded execution.
"""

# Importing agent_p_core has no side effects. The legacy env bridge and state-dir migration run only when an
# entry point calls agent_p_core.bootstrap.initialize() (agent_p.main does this at startup).
import agent_p_core  # noqa: F401

__version__ = "1.0.0"
