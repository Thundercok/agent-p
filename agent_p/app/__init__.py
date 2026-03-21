"""
agent_p.app — Application routing and lifecycle coordination.
"""

from agent_p.app.router import route_request, run_resident_app

__all__ = ["route_request", "run_resident_app"]
