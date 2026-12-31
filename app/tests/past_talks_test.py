"""PastTalks: finds what was said and when, and never what was private, forgotten or another raptr's.
    python3 tests/past_talks_test.py
"""
import datetime, json, os, shutil, sys, tempfile, types
sys.dont_write_bytecode = True
here = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
base = types.ModuleType("basic_agent"); base.BasicAgent = type("BasicAgent", (), {"__init__": lambda self, name=None, metadata=None: None})
sys.modules["basic_agent"] = base
sys.path[:0] = [os.path.join(here, "agents"), os.path.join(here, "synapse")]
import gate, past_talks_agent as P

top = os.path.realpath(tempfile.mkdtemp()); mind = os.path.join(top, "mind"); me, rex = (os.path.join(mind, "homes", g) for g in ("me-1", "rex-1"))
rexs = os.path.join(mind, "synapse", "talks", "rex-1", "transcripts")
for d in (me + "/memory/shared_memories", rex, os.path.join(top, "transcripts"), rexs): os.makedirs(d)
shutil.copy(os.path.join(here, "synapse", "gate.py"), mind); open(os.path.join(mind, "me.guid"), "w").write("me-1")

def keep(where, name, talk):
    turns = []
    for when, q, a in talk:
        turns += [{"role": "user", "content": q, "timestamp": when}, {"role": "assistant", "content": a, "timestamp": when}]
    json.dump({"turns": turns}, open(os.path.join(where, name), "w"))
talks = os.path.join(top, "transcripts")
old = [("2026-11-03T18:00:00Z", "Which roofer is cheaper?", "North Roofing, at $9,400. Hill wants $11,200."),
       ("2026-11-03T18:05:00Z", "OK, I take North.", "Good."),
       ("2026-11-05T18:00:00Z", "Give me a soup recipe", "Leek soup: " + "stir it well. " * 200 + "Then add nutmeg at the end.")]
keep(talks, "openrappter-app.20261106.json", old)
keep(talks, "openrappter-app.json", old[2:] + [
    ("2026-12-01T18:00:00Z", "I drink tea and never coffee.", "Noted."),
    ("2026-12-02T18:00:00Z", "My mom has cancer, what about her roof insurance?", "The roof insurance pays."),
    ("2026-12-02T18:01:00Z", "And what should she ask about it?", "Ask about the roof."),
    ("2026-12-03T18:00:00Z", "The password for the roof camera is hunter22", "Kept here."),
    ("2026-12-04T18:00:00Z", "What is new in space?", "A comet.")])
keep(talks, "steward.json", [("2026-12-05T18:00:00Z", "Card about a roof landed", "ok"), ("2026-12-05T18:00:00Z", "Card about zebras landed", "ok")])
keep(rexs, "openrappter-app.json", [("2026-12-06T18:00:00Z", "The roof of the shop", "Rex knows")])
open(os.path.join(talks, "broken.json"), "w").write("{")

def ask(home=me, **k):
    os.chdir(home); return json.loads(P.PastTalksAgent().perform(**k))
r = ask(find="roofs roofing"); s = json.dumps(r)
assert len(r["found"]) == 1 and "North Roofing" in s and "2026-11-03" in r["found"][0]["when"] and r["left out"] and r["found"][0]["next they said"] == "OK, I take North.", r
for never in ("mom", "hunter22", "Rex", "insurance", "Card"): assert never not in s, never
r = ask(find="nutmeg"); assert len(r["found"]) == 1 and r["found"][0]["you"].startswith("…") and "nutmeg" in r["found"][0]["you"] and len(r["found"][0]["you"]) < 720, "once, though it stands in two files, and the part that says it"
assert "zebras" in json.dumps(ask(find="zebra")), "what others asked, when the window has nothing"
assert ask(find="submarine")["found"] == [] and "2026-11-03" in ask(find="submarine")["note"]
r = ask(**{"from": "2026-12-04", "to": "2026-12-04"}); assert [x["they"] for x in r["found"]] == ["What is new in space?"], r
assert ask()["status"] == "error" and "Rex knows" in json.dumps(ask(home=rex, find="roof")) and "North" not in json.dumps(ask(home=rex, find="roof"))
# Forgotten: it is not found again, but what is told anew is.
assert ask(find="tea")["found"]
now = "2026-12-10T10:00:00+00:00"
json.dump({now: {"when": now, "marks": gate.marks("The person drinks tea and never coffee.")}}, open(me + "/memory/shared_memories/forgotten.json", "w"))
assert ask(find="tea")["found"] == [] and ask(find="roof")["found"]
keep(talks, "openrappter-app.2.json", [("2026-12-11T18:00:00Z", "I drink tea again, never coffee", "Good.")])
assert len(ask(find="tea")["found"]) == 1
# Beside the gateway: what it answered lies in the same folder under its own name, and what stayed here in one apart. Both are found.
apart = os.path.join(mind, "synapse", "talks", "private", "transcripts"); os.makedirs(apart)
keep(talks, "window-openrappter-app.json", [("2026-12-12T18:00:00Z", "Where do the tulips go?", "By the fence.")])
keep(apart, "openrappter-app.json", [("2026-12-13T18:00:00Z", "And the tulips by the gate?", "Red ones."), ("2026-12-13T18:01:00Z", "The password for the tulips shed is hunter23", "Kept here.")])
r = ask(find="tulips"); assert len(r["found"]) == 2 and "hunter23" not in json.dumps(r) and all(x["when"] for x in r["found"]), r
assert "tulips" not in json.dumps(ask(home=rex, find="tulips")["found"])
print("older talks are found, all right")
