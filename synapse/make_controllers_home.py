#!/usr/bin/env python3
"""Make a sleeping home whose agents/ are read-only links to the control Brainstem's controller files.

Usage: make_controllers_home.py --manifest ~/Wildhaven/brainstem-control/manifest.json \
         --agents <your Brainstem>/agents --home <root>/homes/controllers
Only files named in the manifest are linked. Nothing in the control Brainstem is moved, changed or stopped.
Run it again to pick up new controllers.
"""
import argparse, json, os

ap = argparse.ArgumentParser()
ap.add_argument("--manifest", required=True)
ap.add_argument("--agents", required=True)
ap.add_argument("--home", required=True)
a = ap.parse_args()
m = json.load(open(os.path.expanduser(a.manifest)))
src, home = os.path.expanduser(a.agents), os.path.abspath(a.home)
ag = os.path.join(home, "agents")
os.makedirs(ag, exist_ok=True)
os.makedirs(os.path.join(home, "memory"), exist_ok=True)
for f in os.listdir(ag):  # refresh: drop old links only, never real files
    if os.path.islink(os.path.join(ag, f)):
        os.remove(os.path.join(ag, f))
linked, missing = [], []
for c in m["controllers"]:
    p = os.path.join(src, c["file"])
    (linked if os.path.exists(p) else missing).append(c["file"])
    if os.path.exists(p) and not os.path.exists(os.path.join(ag, c["file"])):
        os.symlink(p, os.path.join(ag, c["file"]))
open(os.path.join(home, "card.json"), "w").write(json.dumps({"name": os.path.basename(home), "lane": "quick", "world": "personal"}))
open(os.path.join(home, "soul.md"), "w").write(
    "# Controllers\n\nYou are the controllers home: you answer by using the controller that fits the job. "
    "Use the right controller, then report its result briefly and plainly.\n")
print(json.dumps({"linked": len(linked), "missing": missing}))
