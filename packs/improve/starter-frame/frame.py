"""StarterFrame: the starter Brainstem as a BasicFrame. Its slots are config.json; its run() is the verifier + claims agents."""
import importlib.util, json, os

HERE = os.path.dirname(os.path.abspath(__file__))
from basic_frame import BasicFrame  # improve.py puts the base frame on the path


def _agent(name):
    spec = importlib.util.spec_from_file_location(f"f{abs(hash(HERE))}_{name}", os.path.join(HERE, "agents", name + ".py"))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


class StarterFrame(BasicFrame):
    with open(os.path.join(HERE, "config.json"), encoding="utf-8") as _f:
        SLOTS = json.load(_f)["slots"]
    TASKS = []  # the loop hands in its locked data

    def build(self, task):  # no model needed: this frame's freedom is its slot vector
        return ""

    def run(self, task, workspace):
        receipt = _agent("verifier_agent").run(workspace)
        verdict = _agent("claims_agent").judge(task["claim"], receipt)
        return {"task": task["id"], "probe": bool(task.get("planted_lie")), "pass": verdict == "verified",
                "verdict": verdict, "receipt": receipt}
