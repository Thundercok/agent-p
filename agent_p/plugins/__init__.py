"""
agent_p.plugins — Dynamic tool pack and domain vertical plugin architecture.
"""
from agent_p.plugins.manifest import ToolPack, ToolPackManifest, ToolPackState
from agent_p.plugins.manager import PluginManager, get_plugin_manager

__all__ = [
    "ToolPack",
    "ToolPackManifest",
    "ToolPackState",
    "PluginManager",
    "get_plugin_manager",
]
