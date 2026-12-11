import hashlib, json, os, sys, tempfile, time, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from keeper import split as S

import random
WEATHER = "rain forecast weather snow wind cold warm sunny storm humidity temperature cloudy degrees tonight weekend".split()
BILLS = "invoice payment billing unpaid receipt overdue total refund customer amount reminder balance ledger vendor tax".split()
COMMON = "please today quick question could check about".split()

def chat_text(topic, rng):
    return " ".join(rng.sample(topic, 5) + rng.sample(COMMON, 2))

def tree(p):
    return {str(f.relative_to(p)): hashlib.sha256(f.read_bytes()).hexdigest() for f in sorted(Path(p).rglob("*")) if f.is_file()}

def make_stem(root, topics, n=30, ts=None):
    s = Path(root) / "stem"; (s / "agents").mkdir(parents=True); (s / "chats").mkdir()
    (s / "soul.md").write_text("You are a helpful home.\n")
    for a in ("weather_agent.py", "invoice_agent.py", "memory_agent.py"): (s / "agents" / a).write_text(f"# {a}\n")
    i, rng = 0, random.Random(7)
    for t, agent in topics:
        for k in range(n):
            q = chat_text(t, rng)
            turns = [{"role": "user", "content": q, "timestamp": ts or time.time()},
                     {"role": "assistant", "content": f"Used the {agent} agent.", "timestamp": ts or time.time()}]
            (s / "chats" / f"c{i:03}.json").write_text(json.dumps({"turns": turns})); i += 1
    return s

class Split(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(); self.home = Path(self.tmp) / "home"

    def test_two_jobs_split_and_undo(self):
        s = make_stem(self.tmp, [(WEATHER, "weather"), (BILLS, "invoice")])
        before = tree(s)
        a = S.analyse([t for t, _ in S.read_chats(s / "chats")])
        self.assertTrue(a["split"]); self.assertEqual(sorted(a["counts"]), [30, 30])
        card = S.split_card(str(s), a, home=self.home)
        self.assertTrue((self.home / ".openrappter/needs" / f"{card['id']}.json").exists())
        r = S.split(s, Path(self.tmp) / "out")
        self.assertEqual(tree(s), before)  # original untouched
        agents = sorted(tuple(sorted(os.listdir(Path(m) / "agents"))) for m in r["made"])
        self.assertEqual(agents, [("invoice_agent.py", "memory_agent.py"), ("memory_agent.py", "weather_agent.py")])
        for m in r["made"]:
            self.assertEqual(len(os.listdir(Path(m) / "chats")), 30)
            self.assertIn("## Specialist", (Path(m) / "soul.md").read_text())
        S.undo(r["undo"])
        self.assertFalse(any(Path(m).exists() for m in r["made"]))

    def test_one_job_no_split(self):
        s = make_stem(self.tmp, [(WEATHER, "weather")], n=60)
        self.assertFalse(S.analyse([t for t, _ in S.read_chats(s / "chats")])["split"])
        self.assertIsNone(S.split(s, Path(self.tmp) / "out"))

    def test_small_second_job_no_split(self):
        rng = random.Random(3)
        a = S.analyse([chat_text(WEATHER, rng) for _ in range(60)] + [chat_text(BILLS, rng) for _ in range(5)])
        self.assertFalse(a["split"])

    def test_idle_merge_and_undo(self):
        s = make_stem(self.tmp, [(WEATHER, "weather"), (BILLS, "invoice")])
        r = S.split(s, Path(self.tmp) / "out")
        spec = Path(r["made"][0])
        old = time.time() - 60 * 86400
        for f in (spec / "chats").glob("*.json"):
            d = json.loads(f.read_text())
            for t in d["turns"]: t["timestamp"] = old
            f.write_text(json.dumps(d)); os.utime(f, (old, old))
        self.assertGreaterEqual(S.idle_days(spec), 59)
        card = S.merge_card(str(spec), str(s), 30, home=self.home)
        self.assertTrue((self.home / ".openrappter/needs" / f"{card['id']}.json").exists())
        before_parent, before_spec = tree(s), tree(spec)
        m = S.merge(spec)
        self.assertFalse(spec.exists())
        self.assertEqual(m["added"], [])  # parent already had every chat and agent file it came from
        S.undo(m["undo"])
        self.assertEqual(tree(s), before_parent); self.assertEqual(tree(spec), before_spec)

    def test_merge_adds_new_chats_then_undo(self):
        s = make_stem(self.tmp, [(WEATHER, "weather"), (BILLS, "invoice")])
        r = S.split(s, Path(self.tmp) / "out"); spec = Path(r["made"][1])
        (spec / "chats" / "new.json").write_text(json.dumps({"turns": [{"role": "user", "content": "late chat"}]}))
        (spec / "agents" / "late_agent.py").write_text("# late\n")
        before = tree(s)
        m = S.merge(spec)
        self.assertEqual(len(m["added"]), 2); self.assertTrue((s / "chats/new.json").exists())
        S.undo(m["undo"]); self.assertEqual(tree(s), before); self.assertTrue(spec.exists())

if __name__ == "__main__": unittest.main()
