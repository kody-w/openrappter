"""Decide checks in a home of their own. Prints N of M; exits 1 unless all pass."""
import importlib.util, json, os, sys, tempfile
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
home = tempfile.mkdtemp(prefix="decide-home-"); os.environ["OPENRAPPTER_HOME"] = home; os.environ["OPENRAPPTER_MIND"] = "http://127.0.0.1:9"; os.environ["OPENRAPPTER_OWN_PORT"] = "9"
s = importlib.util.spec_from_file_location("decide_t", os.path.join(HERE, "decide_agent.py")); m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
B = os.path.join(home, "boards"); os.makedirs(B)
json.dump([{"title": "Upload the finished work?", "decision": "witness-1", "detail": "check A said yes; check B said no"}], open(os.path.join(B, "waiting.json"), "w"))
res = {}
fr = m.frames(); fid = fr[0]["id"]
res["1 an open ask becomes a frame with its gaps named"] = len(fr) == 1 and any(g["slot"] == "rules" for g in fr[0]["gaps"])
q = "check A said yes"
tr = {p: {"text": "t", "quote": q} for p in ("who", "what", "where", "when", "why", "how")}
good = {"id": fid, "q": "Upload it?", "headline": "Both checks ran; one said no on a small point. Upload it?", "why": "only you can say",
        "call": "accept: the work is fine", "answers": [{"label": "accept", "does": "uploads", "short": "it goes online"},
        {"label": "reject", "does": "keeps it here", "short": "stays here"}], "facts": [{"text": "A said yes", "quote": q}], "trace": tr}
res["2 a jargon card is refused"] = m.check(dict(good, headline="Push the commit to main branch?"), fr[0])[0] is None
res["3 a fact that does not quote the frame is refused"] = m.check(dict(good, facts=[{"text": "x", "quote": "made up"}]), fr[0])[0] is None
r = m.shape_all(shaper=lambda todo: [good])
res["4 a good card is kept with its rapp/1 frames"] = r["kept"] == 1 and os.path.isfile(os.path.join(m._frame_dir(fid), "1-decision.card.json"))
r = m.sync(); nid = m.need_id(fid); n = json.load(open(os.path.join(home, "needs", nid + ".json")))
res["5 a ready card is offered as one decision, my pick first"] = r["published"] == [fid] and n["source"] == "decide" and n["opts"][0].get("rec") and n["opts"][0]["label"].startswith("accept")
json.dump({"label": n["opts"][0]["label"], "by": "copilot"}, open(os.path.join(home, "needs", nid + ".answer.json"), "w"))
res["6 an answer not pressed by the person is ignored"] = m.sync()["recorded"] == []
json.dump({"label": n["opts"][0]["label"]}, open(os.path.join(home, "needs", nid + ".answer.json"), "w"))
r = m.sync(); a = json.load(open(os.path.join(B, "answered.json")))
res["7 the person's press is recorded as a chained answer frame"] = r["recorded"] == [fid] and a[fid]["label"] == "accept" and os.path.isfile(os.path.join(m._frame_dir(fid), "2-decision.answer.json"))
res["8 with no mind, tick still syncs and never fails"] = m.tick()["ok"] is True
ok = sum(res.values())
for k, v in res.items(): print(("PASS " if v else "FAIL ") + k)
print(f"{ok} of {len(res)}"); sys.exit(0 if ok == len(res) else 1)
