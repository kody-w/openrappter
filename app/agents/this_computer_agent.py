"""ThisComputer: is there room left on its disk, and power? Looked at without an AI, and it changes nothing. Standard library only."""
import json
import os
import re
import shutil
import subprocess
import sys

try:
    from agents.basic_agent import BasicAgent
except ImportError:  # run alone
    from basic_agent import BasicAgent

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/this_computer_agent",
    "version": "1.0.0",
    "display_name": "This Computer",
    "description": "Looks whether this computer has room on its disk and power. It changes nothing.",
    "author": "OpenRappter",
    "tags": ["look-only"],
    "category": "productivity",
}
ROOM_GB, POWER = 5, 20


def room():
    free = shutil.disk_usage(os.path.expanduser("~")).free / 1e9
    return free >= ROOM_GB, "%d GB are free on the disk." % free if free >= ROOM_GB else "Only %d GB are free on the disk." % free


def power():
    """On its battery and nearly empty. A computer without one is always well."""
    left, plugged = None, True
    if sys.platform == "darwin":
        said = subprocess.run(["/usr/bin/pmset", "-g", "batt"], capture_output=True, text=True, timeout=10).stdout
        m = re.search(r"(\d+)%", said)
        left, plugged = int(m[1]) if m else None, "Battery Power" not in said
    elif sys.platform == "win32":
        import ctypes

        class Power(ctypes.Structure):
            _fields_ = [("line", ctypes.c_ubyte), ("flag", ctypes.c_ubyte), ("percent", ctypes.c_ubyte), ("saver", ctypes.c_ubyte), ("secs", ctypes.c_ulong), ("full", ctypes.c_ulong)]
        p = Power()
        if ctypes.windll.kernel32.GetSystemPowerStatus(ctypes.byref(p)) and p.percent <= 100:
            left, plugged = p.percent, p.line != 0
    else:
        try:
            for one in sorted(os.listdir("/sys/class/power_supply")):
                at = os.path.join("/sys/class/power_supply", one)
                if one.startswith("BAT"):
                    with open(os.path.join(at, "capacity")) as c, open(os.path.join(at, "status")) as s:
                        left, plugged = int(c.read()), s.read().strip() != "Discharging"
        except (OSError, ValueError):
            pass
    if left is None:
        return True, "It has no battery that I can see."
    return plugged or left >= POWER, "The battery is at %d%%%s" % (left, "." if plugged else " and it isn't plugged in.")


class ThisComputerAgent(BasicAgent):
    def __init__(self):
        self.name = "ThisComputer"
        self.metadata = {"name": self.name, "description": "How much room this computer has on its disk, and its battery. For \"is my disk full?\", \"how is the battery?\". It only looks.", "parameters": {"type": "object", "properties": {}}}
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, **kwargs):
        needs = []
        for what, look in (("disk", room), ("battery", power)):
            try:
                met, why = look()
            except Exception as e:  # one that can't be looked at says so, and the other is looked at all the same
                met, why = None, "I couldn't look: %s" % e
            needs.append({"what": what, "met": met, "why": why})
        return json.dumps({"status": "success", "needs": needs})


if __name__ == "__main__":
    print(ThisComputerAgent().perform())
