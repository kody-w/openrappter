"""Disk usage and approval cards, never settlement from chat."""

import json

from openrappter.agents.basic_agent import BasicAgent


class TidyAgent(BasicAgent):
    def __init__(self):
        metadata = {
            "name": "Tidy",
            "description": "Find what's filling my disk, suggest cleanup by approval card, or show Tidy status.",
            "parameters": {
                "type": "object",
                "properties": {
                    "action": {"type": "string", "enum": ["scan", "suggest", "status"]},
                    "query": {"type": "string", "description": "Disk usage question"},
                },
                "required": [],
            },
        }
        super().__init__(name="Tidy", metadata=metadata)

    def perform(self, **kwargs):
        try:
            from openrappter import tidy
        except ImportError as exc:
            return json.dumps({"status": "error", "message": f"Tidy unavailable: {exc}"})

        action = kwargs.get("action", "scan")
        commands = {"scan": tidy.scan, "suggest": tidy.suggest, "status": tidy.status}
        if not isinstance(action, str) or action not in commands:
            return json.dumps({"status": "error", "message": "Expected scan, suggest or status"})
        try:
            return json.dumps({"status": "success", "result": commands[action]()})
        except tidy.ERRORS as exc:
            return json.dumps({"status": "error", "message": str(exc)})
