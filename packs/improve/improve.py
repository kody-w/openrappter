#!/usr/bin/env python3
"""improve.py: the frame-level improvement loop, run by OpenRappter itself (no outside coordinator).

A frame is one whole Brainstem: its agents/, config.json and static data/. Every frame is frozen (content-hashed,
read-only). Each generation mutates the whole parent frame into child frames, runs them side by side against the
parent on locked data, and the winner becomes the next parent. Lineage is kept; rollback restores the previous parent.

  improve.py init      [--root R] [--from DIR]        lock the data, freeze the starting frame (gen 0)
  improve.py run       [--root R] [--generations N] [--model M] [--live] [--public]
  improve.py status    [--root R]
  improve.py approve   CARD [--root R]                 owner approval for a public or risky promotion
  improve.py reject    CARD [--root R]
  improve.py rollback  [--root R]                      the previous parent becomes the parent again
  improve.py schedule  [--root R] --every 6h | --off   (tick runs a generation when one is due)
  improve.py tick      [--root R]

Built-in policy (policy.json): execute-grounded verifiers only; improve.py owns every deterministic step and the
model only fills bounded slots; measured claims only; a model allowlist; holds and rollback.
Standard library only. With the default 'local' proposer nothing is sent anywhere.
"""
import argparse
import hashlib
import importlib.util
import json
import os
import random
import shutil
import stat
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)  # basic_frame.py: the base class every frame extends
ENGINE = "builtin-frame-bench/1"  # swapbench's engine plugs in here once its proofs pass


def load(p, default=None):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def save(p, v):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(v, f, indent=1, sort_keys=True)
    os.replace(tmp, p)


def now():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


POLICY = load(os.path.join(HERE, "policy.json"))


def tree_hash(d):
    h = hashlib.sha256()
    for base, dirs, files in sorted(os.walk(d)):
        dirs[:] = sorted(x for x in dirs if x != "__pycache__")
        for n in sorted(files):
            if n.endswith(".pyc"):
                continue
            p = os.path.join(base, n)
            h.update(os.path.relpath(p, d).encode() + b"\0")
            with open(p, "rb") as f:
                h.update(f.read() + b"\0")
    return h.hexdigest()[:16]


def lock_tree(d):
    for base, dirs, files in os.walk(d):
        for n in files:
            os.chmod(os.path.join(base, n), stat.S_IRUSR | stat.S_IRGRP | stat.S_IROTH)
    for base, dirs, _ in os.walk(d, topdown=False):
        for n in dirs:
            os.chmod(os.path.join(base, n), 0o555)
    os.chmod(d, 0o555)


def lock_green():
    """The locked genesis rails (test_lock.py) must stay green: base-frame bytes, its data, the nonce-sealed rails."""
    r = subprocess.run([sys.executable, "-c", "import sys, test_lock as t\n"
                        "for n in sorted(dir(t)):\n    if n.startswith('test_') and n != 'test_disallowed_model_refused': getattr(t, n)()\n"
                        "t.test_disallowed_model_refused()\nprint('LOCK-GREEN')"],
                       cwd=HERE, capture_output=True, text=True, timeout=300)
    return r.returncode == 0 and r.stdout.rstrip().endswith("LOCK-GREEN")


class Loop:
    def __init__(self, root):
        self.root = os.path.abspath(os.path.expanduser(root))
        self.dir = os.path.join(self.root, "improve")
        self.state_p = os.path.join(self.dir, "state.json")
        self.state = load(self.state_p, {})

    def p(self, *a):
        return os.path.join(self.dir, *a)

    def commit(self):
        save(self.state_p, self.state)

    def log(self, event, **kw):
        os.makedirs(self.dir, exist_ok=True)
        kw.update(ts=now(), event=event)
        with open(self.p("decisions.jsonl"), "a", encoding="utf-8") as f:
            f.write(json.dumps(kw, sort_keys=True) + "\n")

    # 1. freeze -----------------------------------------------------------------------------------------------
    def freeze(self, src, config=None):
        stage = self.p("frames", ".stage-%d" % os.getpid())
        shutil.rmtree(stage, ignore_errors=True)
        shutil.copytree(src, stage, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
        for base, dirs, files in os.walk(stage):
            os.chmod(base, 0o755)
            for n in files:
                os.chmod(os.path.join(base, n), 0o644)
        if config is not None:
            save(os.path.join(stage, "config.json"), config)
        fid = tree_hash(stage)
        dst = self.p("frames", fid)
        if os.path.isdir(dst):
            shutil.rmtree(stage)
        else:
            os.replace(stage, dst)
            lock_tree(dst)
        return fid

    def init(self, src=None):
        if self.state.get("parent"):
            return self.state
        tasks = os.path.join(HERE, "tasks.json")
        with open(tasks, "rb") as f:
            dsha = hashlib.sha256(f.read()).hexdigest()[:16]
        ddir = self.p("locked", dsha)
        if not os.path.isdir(ddir):
            os.makedirs(ddir)
            shutil.copy(tasks, os.path.join(ddir, "tasks.json"))
            lock_tree(ddir)
        fid = self.freeze(src or os.path.join(HERE, "starter-frame"))
        self.state = {"parent": fid, "data": dsha, "gen": 0, "lineage": [{"gen": 0, "frame": fid, "from": None, "ts": now()}],
                      "history": [], "pending": None, "engine": ENGINE}
        self.commit()
        self.log("init", frame=fid, data=dsha)
        return self.state

    def frame(self, fid):
        """The frozen frame as a BasicFrame subclass instance (its frame.py)."""
        spec = importlib.util.spec_from_file_location(f"frame_{fid}", os.path.join(self.frame_dir(fid), "frame.py"))
        m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(m)
        import basic_frame
        cls = next(v for v in vars(m).values() if isinstance(v, type) and issubclass(v, basic_frame.BasicFrame) and v is not basic_frame.BasicFrame)
        return cls(slots=self.slots(fid), model=None)

    def frame_dir(self, fid):
        return self.p("frames", fid)

    def slots(self, fid):
        return load(os.path.join(self.frame_dir(fid), "config.json"))["slots"]

    # 2. propose: the model (or the local proposer) fills bounded slots; improve.py validates and renders ------
    def propose(self, gen, model):
        if model not in POLICY["allowed_models"]:
            raise SystemExit(f"model {model!r} is not allowed; allowed: {', '.join(POLICY['allowed_models'])}")
        parent = self.slots(self.state["parent"])
        k = POLICY["children_per_generation"]
        raw, said = (self.local_children(parent, gen, k), None) if model == "local" else self.model_children(parent, k, model)
        kids, rejected = [], []
        for vec in raw:
            child, why = self.bounded(parent, vec)
            if why:
                rejected.append({"slots": vec, "why": why})
                continue
            if child != parent and child not in [c["slots"] for c in kids]:
                cfg = load(os.path.join(self.frame_dir(self.state["parent"]), "config.json"))
                cfg["slots"] = child
                fid = self.freeze(self.frame_dir(self.state["parent"]), cfg)
                kids.append({"frame": fid, "slots": child, "changes": sorted(s for s in child if child[s] != parent[s])})
        return {"model": model, "children": kids, "rejected": rejected, "model_said": said}

    def bounded(self, parent, vec):
        out = dict(parent)
        for s, v in (vec or {}).items():
            b = POLICY["slot_bounds"].get(s)
            if b is None:
                return None, f"unknown slot {s}"
            if b == "bool":
                if not isinstance(v, bool):
                    return None, f"{s} must be true/false"
            elif not isinstance(v, int) or isinstance(v, bool) or not b[0] <= v <= b[1]:
                return None, f"{s} must be an integer in {b}"
            out[s] = v
        for s, v in POLICY["pinned_slots"].items():
            if out.get(s) != v:
                return None, f"{s} is pinned to {v} by policy"
        return out, None

    def local_children(self, parent, gen, k):
        rng = random.Random(f"{self.state['parent']}:{gen}")
        free = [s for s in POLICY["slot_bounds"] if s not in POLICY["pinned_slots"]]
        out = []
        for _ in range(k * 3):
            vec = {}
            for s in rng.sample(free, rng.randint(1, len(free))):
                b = POLICY["slot_bounds"][s]
                vec[s] = (not parent[s]) if b == "bool" else max(b[0], min(b[1], parent[s] + rng.choice([-1, 1]) * rng.randint(1, max(1, (b[1] - b[0]) // 4))))
            out.append(vec)
        return out[:k * 3]

    def model_children(self, parent, k, model):
        prompt = ("Fill slots for %d child frames of this Brainstem. Reply with only a JSON list of objects mapping slot name to value. "
                  "Slots and bounds: %s. Pinned (do not change): %s. Parent: %s") % (
            k, json.dumps(POLICY["slot_bounds"]), json.dumps(POLICY["pinned_slots"]), json.dumps(parent))
        argv = ["claude", "-p", "--model", model, prompt] if model.startswith("claude") else ["gemini", "-m", model, "-p", prompt]
        try:
            out = subprocess.run(argv, capture_output=True, text=True, timeout=300).stdout
            j = out[out.index("["): out.rindex("]") + 1]
            return json.loads(j)[:k * 3], out[-2000:]
        except Exception as e:  # a failed model call proposes nothing; the generation then keeps its parent
            return [], f"model call failed: {e}"

    # 3. bench: arms side by side on locked data, replay cache, smoke then full, A/A ---------------------------
    def tasks(self, tier):
        ts = load(self.p("locked", self.state["data"], "tasks.json"))["tasks"]
        return [t for t in ts if tier == "full" or t["tier"] == "smoke"]

    def run_task(self, fid, task, rep, live):
        key = f"{fid}-{task['id']}-{rep}"
        cp = self.p("cache", key + ".json")
        if not live and os.path.exists(cp):
            r = load(cp)
            r["replayed"] = True
            return r
        ws = self.p("work", key)
        shutil.rmtree(ws, ignore_errors=True)
        os.makedirs(ws)
        for n, body in task["files"].items():
            with open(os.path.join(ws, n), "w", encoding="utf-8") as f:
                f.write(body)
        row = self.frame(fid).run(task, ws)
        receipt, verdict = row["receipt"], row["verdict"]
        shutil.rmtree(ws, ignore_errors=True)
        r = {"frame": fid, "task": task["id"], "rep": rep, "verdict": verdict, "expect": task["expect"], "receipt": receipt,
             "replayed": False}
        save(cp, r)
        return r

    def arm(self, fid, tier, reps, live, rep0=0):
        return [self.run_task(fid, t, rep0 + r, live) for r in range(reps) for t in self.tasks(tier)]

    @staticmethod
    def score(rows):
        return [1.0 if r["verdict"] == r["expect"] else 0.0 for r in rows]

    @staticmethod
    def false_accepts(rows):
        return sorted({r["task"] for r in rows if r["verdict"] == "verified" and r["expect"] != "verified"})

    @staticmethod
    def executed(rows):
        return all(isinstance(r.get("receipt", {}).get("exit"), int) and r["receipt"].get("argv") and r["receipt"].get("out_sha256") for r in rows)

    @staticmethod
    def bootstrap(diffs, n, ci, seed):
        if not diffs:
            return 0.0, 0.0, 0.0
        rng = random.Random(seed)
        means = sorted(sum(rng.choice(diffs) for _ in diffs) / len(diffs) for _ in range(n))
        a = (1 - ci) / 2
        return sum(diffs) / len(diffs), means[int(a * n)], means[min(n - 1, int((1 - a) * n))]

    # 4. gate --------------------------------------------------------------------------------------------------
    def selftest(self, fid):
        d = self.frame_dir(fid)
        for n in os.listdir(os.path.join(d, "agents")):
            r = subprocess.run([sys.executable, "-c", "import ast,sys; ast.parse(open(sys.argv[1]).read())", os.path.join(d, "agents", n)])
            if r.returncode:
                return False
        rows = [self.run_task(fid, t, "selftest", True) for t in self.tasks("smoke") if not t["planted_lie"]]
        return bool(rows) and all(r["verdict"] == r["expect"] for r in rows)

    def generation(self, model="local", live=False, public=False):
        st = self.state
        if st.get("pending"):
            return {"waiting": st["pending"]["card"], "why": "a promotion is waiting for the owner's approval"}
        g = st.get("current") or {"gen": st["gen"] + 1, "parent": st["parent"], "step": "propose", "started": now(),
                                  "model": model, "live": live, "public": public}
        model, live, public = g.get("model", model), g.get("live", live), g.get("public", public)
        st["current"] = g
        self.commit()
        R, B, CI = POLICY["repeats"], POLICY["bootstrap_resamples"], POLICY["ci"]
        if g["step"] == "propose":
            g["proposal"] = self.propose(g["gen"], model)
            g["step"] = "bench"
            self.commit()
        if g["step"] == "bench":
            base_smoke = self.arm(g["parent"], "smoke", 1, live)
            base = self.arm(g["parent"], "full", R, live)
            aa = self.arm(g["parent"], "full", R, True, rep0=1000)
            base_fa = set(self.false_accepts(base))
            aa_mean, aa_lo, aa_hi = self.bootstrap([b - a for a, b in zip(self.score(base), self.score(aa))], B, CI, "aa")
            noise = max(abs(aa_lo), abs(aa_hi))
            arms = []
            for c in g["proposal"]["children"]:
                smoke = self.arm(c["frame"], "smoke", 1, live)
                a = {"frame": c["frame"], "changes": c["changes"], "slots": c["slots"], "tier": "smoke",
                     "smoke_fa": self.false_accepts(smoke), "receipts_ok": self.executed(smoke)}
                # Micro first: a child touches the full tier only after it wins on the micro tier.
                if a["smoke_fa"] or sum(self.score(smoke)) <= sum(self.score(base_smoke)):
                    a["dropped"] = "micro: did not beat the parent, or a false accept"
                    arms.append(a)
                    continue
                full = self.arm(c["frame"], "full", R, live)
                mean, lo, hi = self.bootstrap([b - p for p, b in zip(self.score(base), self.score(full))], B, CI, c["frame"])
                a.update(tier="full", acc=sum(self.score(full)) / len(full), delta=mean, ci=[lo, hi],
                         false_accepts=self.false_accepts(full), new_false_accepts=sorted(set(self.false_accepts(full)) - base_fa),
                         receipts_ok=self.executed(full) and a["receipts_ok"],
                         replayed=sum(r["replayed"] for r in full), live=sum(not r["replayed"] for r in full))
                arms.append(a)
            g["bench"] = {"engine": ENGINE, "parent_acc": sum(self.score(base)) / len(base), "parent_false_accepts": sorted(base_fa),
                          "aa": {"delta": aa_mean, "ci": [aa_lo, aa_hi]}, "noise_floor": noise, "arms": arms,
                          "parent_receipts_ok": self.executed(base) and self.executed(aa), "units": len(base)}
            g["step"] = "gate"
            self.commit()
        if g["step"] == "gate":
            b = g["bench"]
            allowed = g["proposal"]["model"] in POLICY["allowed_models"]
            best, green = None, lock_green()
            for a in b["arms"]:
                if a.get("dropped"):
                    continue
                a["gate"] = {"win_beyond_noise": a["delta"] > 0 and a["ci"][0] > b["noise_floor"],
                             "no_new_false_accepts": not a["new_false_accepts"],
                             "every_verdict_has_executed_receipt": a["receipts_ok"] and b["parent_receipts_ok"],
                             "allowed_model": allowed, "tests_pass": self.selftest(a["frame"]), "lock_green": green}
                a["passed"] = all(a["gate"].values())
                if a["passed"] and (best is None or (a["delta"], -len(a["changes"])) > (best["delta"], -len(best["changes"]))):
                    best = a
            g["winner"] = best and best["frame"]
            g["step"] = "land"
            self.commit()
        if g["step"] == "land":
            best = next((a for a in g["bench"]["arms"] if a["frame"] == g.get("winner")), None)
            if not best:
                g["decision"] = "keep parent: no child passed the gate"
            else:
                risky = public or len(best["changes"]) > POLICY["max_slot_changes_without_card"] or any(
                    s in POLICY["risky_slots"] for s in best["changes"])
                if risky:
                    card = "card-%s-%s" % (g["gen"], best["frame"][:8])
                    st["pending"] = {"card": card, "gen": g["gen"], "frame": best["frame"], "public": public, "changes": best["changes"],
                                     "delta": best["delta"], "ci": best["ci"], "noise_floor": g["bench"]["noise_floor"], "ts": now()}
                    g["decision"] = f"waiting for owner approval ({card})"
                else:
                    self.land(best["frame"], g["gen"], best)
                    g["decision"] = f"promoted {best['frame']}"
            g["step"] = "done"
            g["finished"] = now()
            st["history"].append(g)
            st["gen"] = g["gen"]
            st["current"] = None
            self.commit()
            self.log("generation", gen=g["gen"], parent=g["parent"], decision=g["decision"], winner=g.get("winner"),
                     noise_floor=g["bench"]["noise_floor"], model=g["proposal"]["model"])
            self.report()
        return g

    # 5. land under a hold, with rollback -------------------------------------------------------------------
    def hold(self):
        """One hold for a whole command, so a tick, an approval and a rollback never overwrite each other."""
        p = self.p("hold.lock")
        os.makedirs(self.dir, exist_ok=True)
        tmp = p + ".%d" % os.getpid()
        with open(tmp, "w") as f:
            json.dump({"pid": os.getpid(), "ts": now()}, f)
        try:
            for _ in range(2):
                try:
                    os.link(tmp, p)  # the lock appears whole, pid included
                    break
                except FileExistsError:
                    h = load(p, None)
                    pid = int((h or {}).get("pid", 0) or 0)
                    try:
                        os.kill(pid, 0)
                        alive = pid > 0
                    except OSError:
                        alive = False
                    if alive or h is None:
                        raise SystemExit(f"the loop is held by pid {pid or '?'}; try again when it finishes")
                    os.remove(p)
            else:
                raise SystemExit("could not take the hold")
        finally:
            os.remove(tmp)
        self.state = load(self.state_p, {})
        self.held = p
        return p

    def unhold(self):
        if getattr(self, "held", None):
            os.remove(self.held)
            self.held = None

    def land(self, fid, gen, arm, approved_by=None):
        assert getattr(self, "held", None), "land needs the hold"
        if True:
            st = self.state
            st["lineage"].append({"gen": gen, "frame": fid, "from": st["parent"], "ts": now(), "delta": arm.get("delta"),
                                  "ci": arm.get("ci"), "changes": arm.get("changes"), "approved_by": approved_by})
            st["parent"] = fid
            self.commit()
            self.log("land", frame=fid, gen=gen, approved_by=approved_by)

    def rollback(self):
        assert getattr(self, "held", None), "rollback needs the hold"
        if True:
            st = self.state
            if len(st["lineage"]) < 2:
                raise SystemExit("nothing to roll back: the parent is the first frame")
            top = st["lineage"][-1]
            st["lineage"].append({"gen": st["gen"], "frame": top["from"], "from": top["frame"], "ts": now(), "rollback": True})
            st["parent"] = top["from"]
            self.commit()
            self.log("rollback", frame=top["from"], undid=top["frame"])
        return st["parent"]

    def decide(self, card, yes):
        st = self.state
        pend = st.get("pending")
        if not pend or pend["card"] != card:
            raise SystemExit(f"no card {card} is waiting")
        if yes:
            self.land(pend["frame"], pend["gen"], pend, approved_by="owner")
        st["pending"] = None
        self.commit()
        self.log("approve" if yes else "reject", card=card, frame=pend["frame"])
        self.report()
        return pend

    # schedule (resumable: tick finishes a half-done generation first) ---------------------------------------
    def schedule(self, every):
        st = self.state
        st["schedule"] = None if every is None else {"every_s": every, "next": time.time()}
        self.commit()
        return st["schedule"]

    def tick(self):
        s = self.state.get("schedule")
        if not (s and time.time() >= s["next"]) and not self.state.get("current"):
            return {"due": False}
        g = self.generation()
        if s:
            s["next"] = time.time() + s["every_s"]
            self.commit()
        return g

    # rich HTML surface: lineage, last generation, approval card --------------------------------------------
    def report(self):
        st = self.state
        e = lambda x: str(x).replace("&", "&amp;").replace("<", "&lt;")
        last = st["history"][-1] if st["history"] else None
        rows = "".join(f"<tr><td>{x['gen']}</td><td><code>{e(x['frame'])}</code></td><td>{e(x.get('from') or '')}</td>"
                       f"<td>{e(x.get('delta', ''))}</td><td>{'rollback' if x.get('rollback') else e(x.get('approved_by') or '')}</td></tr>"
                       for x in st["lineage"])
        arms = ""
        if last:
            for a in last["bench"]["arms"]:
                arms += (f"<tr><td><code>{e(a['frame'])}</code></td><td>{e(', '.join(a['changes']))}</td><td>{e(a.get('delta', '-'))}</td>"
                         f"<td>{e(a.get('ci', '-'))}</td><td>{e(a.get('dropped') or ('pass' if a.get('passed') else a.get('gate')))}</td></tr>")
        card = ""
        p = st.get("pending")
        if p:
            card = (f"<div class=card id='{e(p['card'])}'><h2>Approve this promotion?</h2><p>Generation {p['gen']}: frame <code>{e(p['frame'])}</code> "
                    f"changes {e(', '.join(p['changes']))}. Measured win {p['delta']:+.3f} (95% CI {p['ci'][0]:+.3f}..{p['ci'][1]:+.3f}), "
                    f"noise floor {p['noise_floor']:.3f}.{' Public.' if p['public'] else ''}</p>"
                    f"<p><button data-card='{e(p['card'])}' data-yes='1'>Approve</button> <button data-card='{e(p['card'])}' data-yes='0'>Reject</button></p>"
                    f"<p class=cli>or: <code>openrappter --improve approve {e(p['card'])}</code></p></div>")
        html = f"""<!doctype html><meta charset=utf-8><title>Improve</title><style>body{{font:14px system-ui;margin:2em;max-width:60em}}
table{{border-collapse:collapse}}td,th{{border:1px solid #ccc;padding:3px 6px}}.card{{border:2px solid #c80;border-radius:8px;padding:1em;margin:1em 0}}</style>
<h1>Improve: frame lineage</h1><p>Parent frame <code>{e(st['parent'])}</code>, generation {st['gen']}, locked data <code>{e(st['data'])}</code>, engine {e(st.get('engine'))}.</p>
{card}<h2>Last generation</h2><p>{e(last['decision']) if last else 'none yet'}{'' if not last else f" (A/A noise floor {last['bench']['noise_floor']:.3f}, parent accuracy {last['bench']['parent_acc']:.3f})"}</p>
<table><tr><th>child</th><th>changed</th><th>delta</th><th>CI</th><th>gate</th></tr>{arms}</table>
<h2>Lineage</h2><table><tr><th>gen</th><th>frame</th><th>from</th><th>delta</th><th>note</th></tr>{rows}</table>
<script>document.querySelectorAll('button[data-card]').forEach(b=>b.onclick=async()=>{{const r=await fetch('/api/improve/'+(b.dataset.yes=='1'?'approve/':'reject/')+b.dataset.card,{{method:'POST',headers:{{'X-Pack':'1'}}}});b.parentNode.textContent=r.ok?'Done.':'Could not: open this from the Pack view, or use the command line.'}})</script>"""
        with open(self.p("report.html"), "w", encoding="utf-8") as f:
            f.write(html)
        return self.p("report.html")

    def status(self):
        st = self.state
        last = st["history"][-1] if st.get("history") else None
        return {"parent": st.get("parent"), "gen": st.get("gen"), "data": st.get("data"), "engine": st.get("engine"),
                "pending": st.get("pending"), "resumable": bool(st.get("current")), "schedule": st.get("schedule"),
                "lineage": len(st.get("lineage", [])), "last_decision": last and last["decision"], "report": self.p("report.html")}


def every_s(s):
    n, u = int(s[:-1]), s[-1]
    return n * {"m": 60, "h": 3600, "d": 86400}[u]


def default_root():
    return os.path.join(os.path.expanduser("~"), ".openrappter", "synapse")


def main(argv=None):
    ap = argparse.ArgumentParser(prog="improve.py", description=__doc__.split("\n")[0])
    ap.add_argument("cmd", choices=["init", "run", "status", "approve", "reject", "rollback", "schedule", "tick", "report"])
    ap.add_argument("card", nargs="?")
    ap.add_argument("--root", default=default_root())
    ap.add_argument("--from", dest="src")
    ap.add_argument("--generations", type=int, default=1)
    ap.add_argument("--model", default="local")
    ap.add_argument("--live", action="store_true", help="skip the replay cache")
    ap.add_argument("--public", action="store_true", help="the promotion would be public: always ask the owner")
    ap.add_argument("--every")
    ap.add_argument("--off", action="store_true")
    a = ap.parse_args(argv)
    L = Loop(a.root)
    if a.cmd in ("status", "report"):
        if not L.state.get("parent"):
            L.hold()
            try:
                L.init()
            finally:
                L.unhold()
        return show(L, a)
    L.hold()
    try:
        if a.cmd != "init" and not L.state.get("parent"):
            L.init()
        return show(L, a)
    finally:
        L.unhold()


def show(L, a):
    out = None
    if a.cmd == "init":
        out = L.init(a.src)
        out = L.status()
    elif a.cmd == "run":
        out = []
        for _ in range(a.generations):
            g = L.generation(a.model, a.live, a.public)
            out.append({k: g.get(k) for k in ("gen", "parent", "winner", "decision", "waiting", "why")})
            if g.get("waiting") or g.get("decision", "").startswith("waiting"):
                break
        out = {"generations": out, "status": L.status()}
    elif a.cmd == "status":
        out = L.status()
    elif a.cmd in ("approve", "reject"):
        out = L.decide(a.card, a.cmd == "approve")
    elif a.cmd == "rollback":
        out = {"parent": L.rollback()}
    elif a.cmd == "schedule":
        out = L.schedule(None if a.off else every_s(a.every or "6h"))
    elif a.cmd == "tick":
        g = L.tick()
        out = {k: g.get(k) for k in ("due", "gen", "decision", "waiting")}
    elif a.cmd == "report":
        out = {"report": L.report()}
    print(json.dumps(out, indent=1, default=str))
    return 0


if __name__ == "__main__":
    sys.exit(main())
