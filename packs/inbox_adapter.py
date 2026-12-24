"""Front-desk results go to the one event log (the Record, ~/.openrappter/record/DAY.jsonl, see src/VOICE.md), the
same file pack.record_run writes and `openrappter inbox` reads. A draft or plan lands in the inbox when it has refs;
the first ref is the result file the inbox shows."""
import datetime
import json
import os

KINDS = ("pack", "draft", "plan", "check", "later", "approved", "discarded")


def where():
    return os.path.join(os.environ.get("OPENRAPPTER_HOME") or os.path.join(os.path.expanduser("~"), ".openrappter"), "record")


def post(kind, who, what, refs=()):
    now = datetime.datetime.now().astimezone()
    ev = {"time": now.strftime("%Y-%m-%dT%H:%M:%S%z")[:-2] + ":" + now.strftime("%z")[-2:], "who": who, "what": what,
          "kind": kind if kind in KINDS else "pack", "undo": "", "refs": [os.path.abspath(os.path.expanduser(r)) for r in refs]}
    try:
        os.makedirs(where(), exist_ok=True)
        with open(os.path.join(where(), now.strftime("%Y-%m-%d") + ".jsonl"), "a", encoding="utf-8") as f:
            f.write(json.dumps(ev, ensure_ascii=False) + "\n")
    except OSError:
        pass
    return ev
