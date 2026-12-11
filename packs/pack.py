#!/usr/bin/env python3
"""OpenRappter Packs: a ready set of Brainstems (Synapse homes) that work together, with a 3-step first run.

  pack.py list
  pack.py install  PACK --root R [--import PATH]      make the pack's rooms under R/homes/<guid>/
  pack.py first-run PACK --root R [--date YYYY-MM-DD] [--readme FILE] [--claims FILE]
  pack.py try      PACK --root R [...]                install + first run, timed from start to the wow moment
  pack.py hatch    "your idea in one sentence"        the Company Pack: idea -> prototype, launch plan, claims sheet
  pack.py clip     [PACK]                             the Content Pack: a captioned clip of your last pack run (export only)
  pack.py board    [--date YYYY-MM-DD] [--days 7]     the Company Pack's board report: what's real, refused, next

Every run has a budget cap (--budget-usd, default $2; --budget-minutes, default 30), a live meter in synapse.log
and a hard stop at the cap. The Company Pack ships every output with its claims ledger (n checked / m rejected).

R is a Synapse root: every room is R/homes/<guid>/ (card.json, soul.md, agents/, memory/), events go to
R/synapse/synapse.log and each room's book to R/synapse/books/<guid>.json, so the Pack view shows the pack
working. Standard library only. Nothing is sent anywhere; the first run needs no model and no network.
"""
import argparse
import contextlib
import datetime
import importlib.util
import io
import json
import os
import shutil
import sys
import time
import uuid

HERE = os.path.dirname(os.path.abspath(__file__))
PACKS = ["dev", "research", "daily-ops", "personal-twin", "launch", "company", "content"]
NOTE_EXT = (".md", ".markdown", ".txt", ".json")


def manifest(pid):
    if pid not in PACKS:
        sys.exit(f"unknown pack {pid!r}; packs: {', '.join(PACKS)}")
    with open(os.path.join(HERE, pid, "pack.json"), encoding="utf-8") as f:
        return json.load(f)


def now_iso():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


SEND_ACTIONS = {"send", "post", "email", "publish", "tweet", "dm", "sign"}


class BudgetStop(Exception):
    """The run hit its budget cap: stop hard, keep everything so far, write the summary."""


class Budget:
    """A cap per run (dollars and minutes), a live meter, and a hard stop. Every agent call is charged its
    reported cost_usd (a model answer reports one; the scripted rooms cost $0) plus cost_per_call if set. It stops
    before a call that would go over the cap, so a run never spends more than its cap on priced calls."""

    def __init__(self, cap_usd=2.0, cap_minutes=30, cost_per_call=0.0):
        self.cap_usd, self.cap_s, self.per_call = float(cap_usd), float(cap_minutes) * 60, float(cost_per_call)
        self.usd, self.calls, self.t0, self.stopped = 0.0, 0, time.time(), ""

    def seconds(self):
        return time.time() - self.t0

    def over(self):
        if self.usd + self.per_call > self.cap_usd + 1e-9:
            return f"budget cap ${self.cap_usd:.2f} reached (${self.usd:.2f} spent)"
        if self.seconds() > self.cap_s:
            return f"time cap {self.cap_s / 60:g} min reached"
        return ""

    def charge(self, out):
        self.calls += 1
        self.usd += self.per_call + float((out or {}).get("cost_usd", 0) if isinstance(out, dict) else 0)

    def meter(self):
        return f"${self.usd:.2f} of ${self.cap_usd:.2f} · {self.seconds():.0f}s of {self.cap_s:.0f}s · {self.calls} calls"

    def spend(self):
        return {"usd": round(self.usd, 4), "cap_usd": self.cap_usd, "seconds": round(self.seconds(), 3),
                "cap_seconds": self.cap_s, "calls": self.calls, "stopped": self.stopped}


class Pack:
    def __init__(self, root, pid):
        self.root, self.m = os.path.abspath(os.path.expanduser(root)), manifest(pid)
        self.state = os.path.join(self.root, "synapse")
        self.index = os.path.join(self.root, "packs", pid + ".json")
        self.rooms = {}
        fr = self.m.get("first_run", {})
        self.budget = Budget(fr.get("budget_usd", 2.0), fr.get("budget_minutes", 30))
        if os.path.exists(self.index):
            with open(self.index, encoding="utf-8") as f:
                self.rooms = json.load(f)["rooms"]

    def installed(self):
        if not self.rooms:
            self.install()
        return self

    def home(self, role):
        return os.path.join(self.root, "homes", self.rooms[role])

    def log(self, event, role=None, **fields):
        os.makedirs(self.state, exist_ok=True)
        fields.update(t=int(time.time()), event=event)
        if role:
            fields["home"] = self.rooms[role]
        with open(os.path.join(self.state, "synapse.log"), "a", encoding="utf-8") as f:
            f.write(json.dumps(fields) + "\n")

    def book(self, role, kind, data):
        p = os.path.join(self.state, "books", self.rooms[role] + ".json")
        os.makedirs(os.path.dirname(p), exist_ok=True)
        try:
            with open(p, encoding="utf-8") as f:
                entries = json.load(f)
        except (OSError, ValueError):
            entries = []
        entries.append({"ts": now_iso(), "type": kind, "data": data})
        with open(p, "w", encoding="utf-8") as f:
            json.dump(entries, f, indent=1, ensure_ascii=False)

    def install(self):
        """One new GUID room per role. Installing again reuses the rooms and refreshes souls and agents."""
        for room in self.m["rooms"]:
            guid = self.rooms.get(room["role"]) or str(uuid.uuid4())
            self.rooms[room["role"]] = guid
            h = os.path.join(self.root, "homes", guid)
            os.makedirs(os.path.join(h, "agents"), exist_ok=True)
            os.makedirs(os.path.join(h, "memory"), exist_ok=True)
            with open(os.path.join(h, "card.json"), "w", encoding="utf-8") as f:
                json.dump({"name": guid}, f)
            shutil.copyfile(os.path.join(HERE, self.m["id"], room["soul"]), os.path.join(h, "soul.md"))
            for a in room["agents"]:
                shutil.copyfile(os.path.join(HERE, "agents", a), os.path.join(h, "agents", a))
        os.makedirs(os.path.dirname(self.index), exist_ok=True)
        with open(self.index, "w", encoding="utf-8") as f:
            json.dump({"pack": self.m["id"], "rooms": self.rooms, "installed": now_iso()}, f, indent=1)
        self.log("pack.installed", pack=self.m["id"])
        for role in self.rooms:
            self.book(role, "installed", {"pack": self.m["name"]})
        return self.rooms

    def call(self, role, agent_file, say, free=False, **kwargs):
        """Runs one agent the way Synapse does: fresh import from the room's own folder, the room as working folder.
        Internal-only rooms (the founder-twin) are refused any outbound action, and every call is on the budget."""
        if role in self.m.get("internal_only", []) and str(kwargs.get("action", "")).lower() in SEND_ACTIONS:
            title = next(r["title"] for r in self.m["rooms"] if r["role"] == role)
            why = f"outbound {kwargs['action']} blocked ({title} is internal only and never sends anything external)"
            self.reject(role, why, kwargs.get("to", "") or say)
            return {"sent": False, "rejected": f"REJECTED: {why}"}
        stop = "" if free else self.budget.over()
        if stop:
            self.budget.stopped = stop
            self.log("budget.stopped", role, reason=stop, **self.budget.spend())
            raise BudgetStop(stop)
        h = self.home(role)
        spec = importlib.util.spec_from_file_location(f"pack_{self.rooms[role][:8]}_{agent_file[:-3]}", os.path.join(h, "agents", agent_file))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        cls = next(v for v in vars(mod).values() if isinstance(v, type) and v.__module__ == mod.__name__ and hasattr(v, "perform"))
        cwd = os.getcwd()
        os.chdir(h)
        try:
            out = json.loads(cls().perform(home=h, **kwargs))
        finally:
            os.chdir(cwd)
        if not free:
            self.budget.charge(out)
        self.log("chat", role)
        self.log("cost.meter", role, usd=round(self.budget.usd, 4), cap_usd=self.budget.cap_usd,
                 seconds=round(self.budget.seconds(), 3), cap_seconds=self.budget.cap_s)
        self.book(role, "said", {"agent": agent_file[:-9], "said": say + gist(out)})
        return out

    def reject(self, role, why, claim=""):
        """A refusal is a visible event: in synapse.log and the room's book, so the Pack view shows it."""
        shown = f"REJECTED: {why}"
        self.log("rejected", role, reason=why, claim=claim)
        self.book(role, "rejected", {"said": shown + (f": {claim}" if claim else ""), "why": why, "claim": claim})
        return shown

    def import_notes(self, path):
        """Copies plain notes (.md/.txt/.json only) into the import room and reads them in."""
        imp = self.m["import"]
        role, how = imp["room"], imp["how"]
        path = os.path.abspath(os.path.expanduser(path))
        files = [path] if os.path.isfile(path) else [os.path.join(d, n) for d, _, ns in os.walk(path) for n in ns]
        files = [f for f in files if f.lower().endswith(NOTE_EXT)]
        dest = os.path.join(self.home(role), "sources" if how == "sources" else "notes")
        os.makedirs(dest, exist_ok=True)
        for f in files:
            rel = os.path.relpath(f, path) if os.path.isdir(path) else os.path.basename(f)
            os.makedirs(os.path.dirname(os.path.join(dest, rel)), exist_ok=True)
            shutil.copyfile(f, os.path.join(dest, rel))
        result = {"room": role, "copied": len(files), "into": dest}
        if how == "memory_keeper":
            result.update(self.call(role, "memory_keeper_agent.py", f"imported {len(files)} note files", action="import", path=dest))
        elif how == "private_words":
            result["private_words"] = len(private_words(self))
        elif how == "voice_notes":
            result.update(self.call(role, "voice_agent.py", f"learned your voice from {len(files)} files", action="learn", path=dest))
        self.log("pack.imported_notes", role)
        return result


def gist(out):
    """A few words on what an agent's answer showed, for the room's book (the Content Pack's footage)."""
    if not isinstance(out, dict):
        return ""
    bits = []
    if out.get("verdict"):
        bits.append(out["verdict"] + (" (failing " + ", ".join(f.rsplit(".", 1)[-1] for f in out["failing"]) + ")" if out.get("failing") else ""))
    if isinstance(out.get("tally"), dict):
        bits.append(", ".join(f"{v} {k}" for k, v in out["tally"].items() if v))
    if out.get("ask_you"):
        bits.append("not in your notes: " + "; ".join(out["ask_you"]))
    if out.get("carried_over"):
        bits.append("carried over from yesterday: " + "; ".join(out["carried_over"]))
    if out.get("due_today"):
        bits.append("due today: " + "; ".join(i["text"] for i in out["due_today"]))
    if out.get("risks"):
        bits.append(f"{len(out['risks'])} risks")
    if out.get("not_built_yet"):
        bits.append("not built yet: " + "; ".join(out["not_built_yet"]))
    if "holds" in out and out["holds"]:
        bits.append(f"{out['holds']} on hold")
    if out.get("error"):
        bits.append("error: " + str(out["error"])[:80])
    return (": " + "; ".join(bits)) if bits else ""


def say(n, text):
    print(f"\n[{n}] {text}", flush=True)


def first_dev(p, a):
    ws = os.path.join(p.home("builder"), "workspace")
    sample = os.path.join(HERE, "dev", "sample")
    files = {}
    for name in ("slug.py", "test_slug.py"):
        with open(os.path.join(sample, "workspace", name), encoding="utf-8") as f:
            files[name] = f.read()
    say(1, "Builder: writing slug.py and its tests...")
    r = p.call("builder", "builder_agent.py", "wrote slug.py", action="write", workspace=ws, files=files, note="First draft of slugify.")
    print("   ", r["status"], [c["path"] for c in r["changed"]])
    say(2, "Checker: re-running the tests myself (I don't take the Builder's word)...")
    c = p.call("checker", "checker_agent.py", "re-ran the tests", workspace=ws, claim="slugify is done and works")
    print(f"    {c['verdict'].upper()}: failing {c['failing']}")
    p.log("caught_its_own_bug" if c["verdict"] == "not verified" else "missed_the_bug", "checker")
    wow = c["verdict"] == "not verified" and c["failing"] and c.get("claim_holds") is False
    t_wow = time.time()
    with open(os.path.join(sample, "fix.json"), encoding="utf-8") as f:
        fix = json.load(f)
    say(3, "Builder: fixing the cause; Checker: re-running...")
    p.call("builder", "builder_agent.py", "fixed slug.py", action="edit", workspace=ws, **fix)
    c2 = p.call("checker", "checker_agent.py", "re-ran the tests", workspace=ws)
    print(f"    {c2['verdict'].upper()}")
    p.log(c2["verdict"].replace(" ", "_"), "checker")
    p.call("memory", "memory_keeper_agent.py", "saved the lesson", action="remember", tags=["lesson"],
           text=f"slugify: the first draft failed {c['failing']}; fix: {fix['note']} Checker verified after the fix.")
    return bool(wow and c2["verdict"] == "verified"), t_wow, {"first": c["verdict"], "after_fix": c2["verdict"], "failing": c["failing"]}


def first_research(p, a):
    s = os.path.join(HERE, "research", "sample")
    src = os.path.join(p.home("researcher"), "sources")
    shutil.copytree(os.path.join(s, "sources"), src, dirs_exist_ok=True)
    q = open(os.path.join(s, "question.txt"), encoding="utf-8").read().strip()
    draft = open(os.path.join(s, "draft.md"), encoding="utf-8").read()
    say(1, f"Researcher: {q}")
    r = p.call("researcher", "researcher_agent.py", "found passages", action="collect", question=q, sources=src)
    for h in r["passages"][:3]:
        print(f"    [{h['cite']}] {h['text']}")
    claims = p.call("researcher", "researcher_agent.py", "split the draft into claims", action="claims", draft=draft)["claims"]
    say(2, f"Fact Checker: checking {len(claims)} claims against your sources...")
    c = p.call("checker", "fact_checker_agent.py", "checked claims", claims=claims, sources=src)
    for x in c["results"]:
        print(f"    {x['status'].upper():12} {x['claim']}" + (f"  [{x['cite']}]" if x["status"] == "verified" else f"  ({x['why']})"))
    p.log(f"verified_{c['tally']['verified']}_flagged_{len(claims) - c['tally']['verified']}", "checker")
    t_wow = time.time()
    say(3, "Summarizer: answer from verified claims only")
    s2 = p.call("summarizer", "summarizer_agent.py", "wrote the summary", checked=c, title=q)
    print("    " + s2["markdown"].replace("\n", "\n    "))
    ok = c["tally"]["verified"] >= 1 and c["tally"]["contradicted"] >= 1 and c["tally"]["unsupported"] >= 1
    return ok, t_wow, c["tally"]


def resolve_due(items, day):
    out = []
    for i in items:
        i = dict(i)
        if str(i.get("due", "")).startswith("+"):
            i["due"] = (day + datetime.timedelta(days=int(i["due"][1:]))).isoformat()
        out.append(i)
    return out


def first_daily(p, a):
    d1 = datetime.date.fromisoformat(a.date) if a.date else datetime.date.today()
    d2 = d1 + datetime.timedelta(days=1)
    s = os.path.join(HERE, "daily-ops", "sample")
    inbox1 = resolve_due(json.load(open(os.path.join(s, "inbox-day1.json"), encoding="utf-8")), d1)
    inbox2 = resolve_due(json.load(open(os.path.join(s, "inbox-day2.json"), encoding="utf-8")), d2)
    say(1, f"Day 1 ({d1}): triage, plan, finish two things, set a reminder for tomorrow")
    t = p.call("triage", "triage_agent.py", "sorted the inbox", inbox=json.dumps(inbox1), today=d1.isoformat())
    print("   ", t["counts"])
    pl = p.call("planner", "planner_agent.py", "planned day 1", action="plan", date=d1.isoformat(), triaged=t, capacity=4,
                note="Deploy blocked on the build server.")
    for i in pl["plan"]:
        print(f"    - {i['text']}  ({i['why']})")
    done = [pl["plan"][0]["id"], pl["plan"][1]["id"]]
    p.call("planner", "planner_agent.py", "marked two done", action="done", date=d1.isoformat(), items=done)
    p.call("reminder", "reminder_agent.py", "set a reminder", action="add", text="Ask Sam if the budget review moved", due=d2.isoformat(), date=d1.isoformat())
    say(2, f"Day 2 ({d2}): a new inbox. What does it remember?")
    t2 = p.call("triage", "triage_agent.py", "sorted the inbox", inbox=json.dumps(inbox2), today=d2.isoformat())
    pl2 = p.call("planner", "planner_agent.py", "planned day 2", action="plan", date=d2.isoformat(), triaged=t2, capacity=5)
    rem = p.call("reminder", "reminder_agent.py", "said what is due", action="due", date=d2.isoformat())
    print(f"    Carried over from yesterday: {pl2['carried_over']}")
    print(f"    Due today (you set it yesterday): {[r['text'] for r in rem['due_today']]}")
    p.log("remembered_yesterday", "planner")
    t_wow = time.time()
    say(3, "Recap of yesterday")
    rc = p.call("planner", "planner_agent.py", "recapped yesterday", action="recap", date=d1.isoformat())
    print(f"    done: {rc['done']}\n    not done: {rc['not_done']}\n    note: {rc['note']}")
    ok = bool(pl2["carried_over"]) and bool(rem["due_today"]) and all(x in [i["text"] for i in pl2["plan"]] for x in pl2["carried_over"][:1])
    return ok, t_wow, {"carried_over": len(pl2["carried_over"]), "reminders_due": len(rem["due_today"])}


def first_twin(p, a):
    s = os.path.join(HERE, "personal-twin", "sample")
    notes = os.path.join(p.home("voice"), "notes")
    if not (os.path.isdir(notes) and os.listdir(notes)):
        shutil.copytree(os.path.join(s, "notes"), notes, dirs_exist_ok=True)
    say(1, "Voice: reading your notes and messages")
    prof = p.call("voice", "voice_agent.py", "learned your voice", action="learn", path=notes)
    p.call("notes", "memory_keeper_agent.py", "imported your notes", action="import", path=notes)
    print(f"    greeting {prof['greeting']!r}, sign-off {prof['signoff']!r}, ~{prof['avg_sentence_words']} words a sentence, {prof['facts_learned']} facts")
    msg = open(os.path.join(s, "incoming.txt"), encoding="utf-8").read()
    say(2, "Incoming: " + msg.strip())
    d = p.call("voice", "voice_agent.py", "drafted a reply", action="draft", message=msg, to="Alex")
    print("    " + d["draft"].replace("\n", "\n    "))
    print(f"    ASK YOU: {d['ask_you']}")
    p.log(f"flagged_{len(d['ask_you'])}_unknown", "voice")
    t_wow = time.time()
    say(3, "You answer once; the Notes room keeps it; the Voice redrafts")
    shutil.copyfile(os.path.join(s, "answer.md"), os.path.join(notes, "answers.md"))
    p.call("notes", "memory_keeper_agent.py", "kept your answer", action="import", path=os.path.join(notes, "answers.md"))
    p.call("voice", "voice_agent.py", "re-read your notes", action="learn", path=notes)
    d2 = p.call("voice", "voice_agent.py", "redrafted", action="draft", message=msg, to="Alex")
    print("    " + d2["draft"].replace("\n", "\n    "))
    print(f"    ASK YOU: {d2['ask_you'] or 'nothing'}")
    ok = len(d["answered"]) >= 2 and len(d["ask_you"]) == 1 and not d2["ask_you"]
    return ok, t_wow, {"answered": len(d["answered"]), "asked": d["ask_you"]}


def first_launch(p, a):
    s = os.path.join(HERE, "launch", "sample")
    readme = os.path.abspath(a.readme) if a.readme else os.path.join(s, "README.md")
    claims = os.path.abspath(a.claims) if a.claims else ("" if a.readme else os.path.join(s, "claims.md"))
    ev = os.path.join(p.home("checker"), "sources")
    os.makedirs(ev, exist_ok=True)
    shutil.copyfile(readme, os.path.join(ev, "README.md"))
    say(1, f"Strategist: reading {os.path.basename(readme)}")
    plan = p.call("strategist", "strategist_agent.py", "made the launch plan", readme=readme, launch_date=a.date or "")
    print(f"    {plan['project']['name']}: {plan['gates_passed']}/{plan['gates_total']} gates pass")
    for ph in plan["phases"]:
        print(f"    {ph['when']:>16}  {ph['phase']}: " + ", ".join(f"{g['gate']} {g['status']}" for g in ph["gates"]))
    for r in plan["risks"]:
        print(f"    RISK {r['risk']} -> {r['fix']}")
    say(2, "Channel Planner drafts; Fact Checker marks each claim against your evidence")
    dr = p.call("copy", "channel_planner_agent.py", "drafted channel posts", project=plan["project"], claims=claims)
    hn = dr["drafts"]["hn"]
    print(f"    {hn['title']}\n    " + hn["body"].replace("\n", "\n    "))
    c = p.call("checker", "fact_checker_agent.py", "checked launch claims", claims=dr["claims"], sources=ev)
    for x in c["results"]:
        print(f"    {('VERIFIED' if x['status'] == 'verified' else 'UNVERIFIED'):10} {x['claim']}" + (f"  [{x['cite']}]" if x["status"] == "verified" else f"  ({x['status']}: {x['why']})"))
    p.log(f"claims_verified_{c['tally']['verified']}_of_{len(dr['claims'])}", "checker")
    t_wow = time.time()
    say(3, "Scheduler: run of show")
    ros = p.call("scheduler", "scheduler_agent.py", "made the run of show", plan=plan, drafts=dr, checked=c, launch_date=a.date or "")
    for r in ros["run_of_show"]:
        print(f"    {r['when']:>18}  {r['what']}  [{r['status']}]")
    ok = bool(plan["phases"]) and "hn" in dr["drafts"] and len(c["results"]) == len(dr["claims"]) > 0
    if not a.readme:
        ok = ok and c["tally"]["verified"] >= 1 and (c["tally"]["contradicted"] + c["tally"]["unsupported"]) >= 1 and ros["holds"] >= 1
    return ok, t_wow, c["tally"]


def fact_reason(x):
    if x["status"] == "contradicted":
        return f"number contradicted ({x['why']})"
    if any(ch.isdigit() for ch in x["claim"]):
        return "number unsupported (no source gives this number)"
    return "claim unsupported (no source line says this)"


def first_company(p, a):
    pitch = a.pitch or "A habit tracker for remote teams that nudges people to take breaks."
    run_id = time.strftime("%Y%m%d-%H%M%S-") + uuid.uuid4().hex[:6]
    p.log("run.started", "checker", run_id=run_id)
    shown = []

    def ledger(entries):
        if not entries:
            return
        r = p.call("checker", "claims_ledger_agent.py", f"logged {len(entries)} checks", action="add", run_id=run_id, pitch=pitch, entries=entries)
        for e in entries:
            if not e["ok"]:
                shown.append(p.reject("checker", e["why"], e["claim"]))
                print(f"    {shown[-1]}: {e['claim']}")
        print(f"    [ledger] {r['summary']}   [meter] {p.budget.meter()}")

    out = os.path.join(p.home("founder"), "company")
    idea, proto, t_proto = {}, {}, None
    try:
        say(1, f"Hatch 🥚: {pitch}")
        idea = p.call("founder", "founder_agent.py", "hatched the idea", action="hatch", pitch=pitch)
        print(f"    {idea['name']}: a {idea['product']} for {idea['audience']}" + (f", that {idea['promise']}" if idea["promise"] else ""))
        asks = [p.call("founder", "founder_agent.py", "answered", action="answer", question=q) for q in idea["open_questions"]]
        print(f"    Would ask you: {[x['ask_the_founder'] for x in asks if x['answer'] is None]}")
        ledger([{"kind": "regulated", "claim": f"pitch: {pitch}", "ok": False, "why": f["why"]}
                for f in p.call("launcher", "outbound_guard_agent.py", "screened the pitch", action="flag", text=pitch)["flags"]])
        say(2, "Builder writes a prototype; Checker runs its tests")
        ws = os.path.join(p.home("builder"), "prototype")
        proto = p.call("builder", "prototyper_agent.py", "designed the prototype", idea=idea)
        p.call("builder", "builder_agent.py", "wrote the prototype", action="write", workspace=ws, files=proto["files"], note="Prototype from the idea sheet.")
        c = p.call("checker", "checker_agent.py", "ran the prototype's tests", workspace=ws)
        print(f"    {sorted(proto['files'])} -> {c['verdict'].upper()}; not built yet: {proto['not_built_yet']}")
        p.log(c["verdict"].replace(" ", "_"), "checker")
        ok_tests = c["verdict"] == "verified"
        ledger([{"kind": "tests", "claim": "The prototype passes its tests", "ok": ok_tests,
                 "why": "tests fail: " + ", ".join(c["failing"]) if c["failing"] else f"tests fail (exit {c['exit_code']})",
                 "evidence": f"exit code 0, {c['seconds']}s, run by the Checker"}])
        if ok_tests:
            t_proto = time.time()
        say(3, "Launcher plans and drafts (AI-drafted, never sent); Checker marks every claim; Ops schedules")
        ev = os.path.join(p.home("checker"), "evidence")
        os.makedirs(ev, exist_ok=True)
        shutil.copyfile(os.path.join(ws, "README.md"), os.path.join(ev, "README.md"))
        if ok_tests:
            with open(os.path.join(ev, "tests.md"), "w", encoding="utf-8") as f:
                f.write("The prototype passes its tests (checked by running them, exit code 0).\n")
        readme = os.path.join(ws, "README.md")
        plan = p.call("launcher", "strategist_agent.py", "made the launch plan", readme=readme, launch_date=a.date or "")
        promise = [f"{idea['name']} {idea['promise']}"] if idea["promise"] else []
        dr = p.call("launcher", "channel_planner_agent.py", "drafted launch posts", project=plan["project"],
                    claims="\n".join(promise + ["The prototype passes its tests"]))
        chk = p.call("checker", "fact_checker_agent.py", "checked every claim", claims=dr["claims"], sources=ev)
        ledger([{"kind": "claim", "claim": x["claim"], "ok": x["status"] == "verified", "why": "" if x["status"] == "verified" else fact_reason(x),
                 "evidence": x.get("cite", "")} for x in chk["results"]])
        g = p.call("launcher", "outbound_guard_agent.py", "stamped every draft AI-drafted", action="label", drafts=dr["drafts"])
        flags = {}
        for ch, d in g["drafts"].items():
            for f in d["regulated"]:
                flags.setdefault(f["why"], []).append(ch)
        ledger([{"kind": "regulated", "claim": "launch drafts (" + ", ".join(chs) + ")", "ok": False, "why": w} for w, chs in flags.items()])
        ros = p.call("launcher", "scheduler_agent.py", "made the run of show", plan=plan, drafts=dr, checked=chk, launch_date=a.date or "")
        for r in ros["run_of_show"][:4]:
            p.call("ops", "reminder_agent.py", "put a phase on the calendar", action="add", text=r["what"],
                   due=r["when"] if len(r["when"]) == 10 and r["when"][4] == "-" else (a.date or datetime.date.today().isoformat()))
        os.makedirs(os.path.join(out, "outbox"), exist_ok=True)
        outbox = []
        for ch, d in g["drafts"].items():
            outbox.append(os.path.join(out, "outbox", f"{ch}.md"))
            with open(outbox[-1], "w", encoding="utf-8") as f:
                f.write(f"# {d['channel']} (draft, not sent)\n\n{d['title']}\n\n{d['body']}\n")
        ledger([{"kind": "outbound", "claim": f"{len(outbox)} launch drafts saved AI-drafted and unsent", "ok": all(not d["sent"] and d["ai_drafted"] for d in g["drafts"].values()),
                 "why": "a draft is not labelled AI-drafted", "evidence": "outbox/, label on every draft, no send capability"}])
        sheet = ["# Claims sheet: " + idea["name"], "", "| Claim | Status | Evidence |", "|---|---|---|"]
        sheet += [f"| {x['claim']} | {'verified' if x['status'] == 'verified' else 'UNVERIFIED (' + x['status'] + ')'} | {x.get('cite', x.get('why', ''))} |" for x in chk["results"]]
        with open(os.path.join(out, "CLAIMS.md"), "w", encoding="utf-8") as f:
            f.write("\n".join(sheet) + "\n")
        lines = ["# Launch plan: " + idea["name"], ""] + [f"- {r['when']}: {r['what']} [{r['status']}]" for r in ros["run_of_show"]]
        lines += ["", "## Risks"] + [f"- {r['risk']}: {r['fix']}" for r in plan["risks"]]
        with open(os.path.join(out, "PLAN.md"), "w", encoding="utf-8") as f:
            f.write("\n".join(lines) + "\n")
        say("✓", "Verifier: files exist, tests pass, every link answers, before anything is called done")
        v = p.call("checker", "verifier_agent.py", "checked before done", workspace=ws, expect=sorted(proto["files"]),
                   scan=[readme, os.path.join(out, "PLAN.md"), os.path.join(out, "CLAIMS.md")] + outbox)
        ledger([x for x in v["checks"] if x["kind"] != "tests"] + [{"kind": "done-gate", "claim": "Verifier re-ran the tests before done", "ok": next(x["ok"] for x in v["checks"] if x["kind"] == "tests"), "why": "tests fail at the done-gate", "evidence": "exit code 0"}])
        for ph in plan["phases"]:
            print(f"    {ph['when']:>16}  {ph['phase']}")
        status = "done" if v["done"] else "not done: " + "; ".join(v["rejected"])
    except BudgetStop as e:
        status, v, plan, chk = f"stopped: {e}", {"done": False}, {"phases": []}, {"tally": {"verified": 0}, "results": []}
        p.budget.stopped = str(e)
        print(f"\n[■] HARD STOP: {e}. Everything so far is kept; summary below.")
    nxt = [f"Ask the founder: {q}" for q in idea.get("open_questions", [])] + [f"Build: {x}" for x in proto.get("not_built_yet", [])]
    closed = p.call("checker", "claims_ledger_agent.py", "closed the claims ledger", free=True, action="close", run_id=run_id,
                    status=status, spend=p.budget.spend(), out_dir=out, next=nxt)
    foot = f"\n---\nClaims ledger (run {run_id}): {closed['summary']}. See LEDGER.md.\n"
    box = os.path.join(out, "outbox")
    for f_ in [os.path.join(out, "CLAIMS.md"), os.path.join(out, "PLAN.md")] + ([os.path.join(box, n) for n in sorted(os.listdir(box))] if os.path.isdir(box) else []):
        if os.path.isfile(f_):
            with open(f_, "a", encoding="utf-8") as f:
                f.write(foot)
    print(f"    Claims ledger: {closed['summary']} ({len(shown)} refusals shown). Status: {status}.  [meter] {p.budget.meter()}")
    print(f"    Ledger: {os.path.join(out, 'LEDGER.md')}\n    Outbox (AI-drafted, not sent): {os.path.join(out, 'outbox')}")
    p.log(f"hatched_{closed['tally']['verified']}_verified_{closed['tally']['rejected']}_rejected", "founder", run_id=run_id, status=status)
    t_wow = time.time()
    ok = v["done"] and bool(plan["phases"]) and chk["tally"]["verified"] >= 1 and closed["tally"]["checked"] > 0 and \
        (not idea.get("promise") or any(x["claim"].startswith(idea["name"] + " ") and x["status"] != "verified" for x in chk["results"]))
    return ok, t_wow, {"tests": "verified" if t_proto else "not verified", "claims": chk["tally"], "prototype": os.path.join(p.home("builder"), "prototype"),
                       "run_id": run_id, "ledger": closed["tally"], "ledger_summary": closed["summary"], "status": status,
                       "spend": p.budget.spend(), "t_prototype": t_proto}


def private_words(p):
    d = os.path.join(p.home("checker"), "notes")
    words = []
    for dp, _, ns in os.walk(d) if os.path.isdir(d) else []:
        for n in ns:
            with open(os.path.join(dp, n), encoding="utf-8", errors="replace") as f:
                words += [l.strip().lstrip("-* ").strip() for l in f if l.strip() and not l.startswith("#")]
    return [w for w in words if len(w) >= 3]


def first_content(p, a):
    runs = []
    for n in os.listdir(os.path.join(p.root, "packs")):
        if n.endswith(".first-run.json") and not n.startswith("content."):
            runs.append((os.path.getmtime(os.path.join(p.root, "packs", n)), n))
    if a.source:
        runs = [(0, a.source + ".first-run.json")]
    elif not runs:
        print("    (no pack run yet: running the Dev Pack first, quietly, for footage)")
        with contextlib.redirect_stdout(io.StringIO()):
            first_run(Pack(p.root, "dev").installed(), a, time.time())
        runs = [(0, "dev.first-run.json")]
    with open(os.path.join(p.root, "packs", max(runs)[1]), encoding="utf-8") as f:
        source = json.load(f)
    t_start = time.time()
    src_name = manifest(source["pack"])["name"]
    say(1, f"Director: finding the beats in your {src_name} run")
    b = p.call("director", "director_agent.py", "found the beats", root=p.root, rooms=list(source["rooms"].values()))
    for x in b["beats"]:
        print(f"    {x['kind']:8} {x['who']}: {x['what']}")
    say(2, "Writer scripts it; Scrubber cleans it; Narrator casts the voices")
    sc = p.call("writer", "writer_agent.py", "wrote the script", beats=b, title=f"My {src_name}, at work")
    full = p.call("writer", "writer_agent.py", "wrote the long script", beats=b, title=f"My {src_name}, at work", full=True)
    clean = p.call("checker", "scrubber_agent.py", "scrubbed the script", action="scrub", script=sc, private_words=private_words(p))
    clean_full = p.call("checker", "scrubber_agent.py", "scrubbed the long script", action="scrub", script=full, private_words=private_words(p))
    print(f"    removed: {clean['removed'] or 'nothing private found'}; labelled {clean['script']['label']}")
    timed = p.call("voice", "narrator_agent.py", "cast the voices", action="cast", script=clean["script"])
    timed_full = p.call("voice", "narrator_agent.py", "timed the long cut", action="cast", script=clean_full["script"])
    for who, v in timed["voices"].items():
        print(f"    {who}: {v['system'] or 'browser voice'} (pitch {v['pitch']})")
    say(3, "Editor cuts; Scrubber scans every file")
    out = os.path.join(p.home("editor"), "export", time.strftime("%Y%m%d-%H%M%S"))
    ed = p.call("editor", "editor_agent.py", "cut the clips", timed=timed, long=timed_full, out_dir=out, title=sc["title"])
    scan = p.call("checker", "scrubber_agent.py", "scanned the export", action="scan", paths=ed["files"], private_words=private_words(p))
    for cut, c in ed["cuts"].items():
        print(f"    {cut:10} {c['size']}  {c['seconds']}s  {c['lines']} lines  {c['player']}")
    print(f"    Scrubber: {'clean, ready to post' if scan['ok'] else 'NOT READY: ' + json.dumps(scan['problems'])}. Nothing was uploaded.")
    if a.audio:
        r = p.call("voice", "narrator_agent.py", "recorded the voices", action="render", timed=timed, out_dir=os.path.join(out, "audio"))
        print(f"    audio: {r.get('rendered')} files")
    p.log("clip_ready" if scan["ok"] else "clip_not_ready", "checker")
    t_wow = time.time()
    v = ed["cuts"]["vertical"]
    ok = scan["ok"] and b["has_drama"] and v["seconds"] <= 30 and len(timed["voices"]) >= 3
    return ok, t_wow, {"source": source["pack"], "vertical_s": v["seconds"], "horizontal_s": ed["cuts"]["horizontal"]["seconds"],
                       "clip_pipeline_s": round(t_wow - t_start, 3), "export": out}


RUNS = {"dev": first_dev, "research": first_research, "daily-ops": first_daily, "personal-twin": first_twin, "launch": first_launch, "company": first_company, "content": first_content}


def first_run(p, a, t0):
    m = p.m
    print(f"{m['name']}: {m['promise']}" + (f"\n{m['tagline']} {m['egg']}" if m.get("tagline") else ""))
    p.log("pack.first_run", pack=m["id"])
    try:
        ok, t_wow, detail = RUNS[m["id"]](p, a)
    except BudgetStop as e:
        print(f"\n[■] HARD STOP: {e}. Spend: {p.budget.meter()}")
        ok, t_wow, detail = False, time.time(), {"stopped": str(e)}
    t_end = time.time()
    t_proto = detail.pop("t_prototype", None) if isinstance(detail, dict) else None
    res = {"pack": m["id"], "wow": ok, "time_to_wow_s": round(t_wow - t0, 3), "total_s": round(t_end - t0, 3),
           "budget_s": m["first_run"]["budget_seconds"], "detail": detail, "rooms": p.rooms, "at": now_iso(),
           "spend": p.budget.spend()}
    if t_proto:
        res["time_to_first_prototype_s"] = round(t_proto - t0, 3)
    with open(os.path.join(p.root, "packs", m["id"] + ".first-run.json"), "w", encoding="utf-8") as f:
        json.dump(res, f, indent=1)
    print(f"\n{'WOW' if ok else 'NO WOW'}: time to wow {res['time_to_wow_s']}s, whole first run {res['total_s']}s "
          f"(budget {res['budget_s']}s). Rooms are in {os.path.join(p.root, 'homes')}.")
    return res


def main(argv=None):
    ap = argparse.ArgumentParser(description="OpenRappter starter packs")
    ap.add_argument("cmd", choices=["list", "install", "first-run", "try", "hatch", "clip", "board"])
    ap.add_argument("pack", nargs="?")
    ap.add_argument("--root", default=os.path.join("~", ".openrappter", "synapse"))
    ap.add_argument("--import", dest="imp", help="your notes: a .md/.txt/.json file or folder")
    ap.add_argument("--date", help="day 1 for Daily Ops, launch date for Launch (YYYY-MM-DD)")
    ap.add_argument("--readme", help="Launch Pack: your project's README")
    ap.add_argument("--claims", help="Launch Pack: claims you want to make, one per line")
    ap.add_argument("--pitch", help="Company Pack: your idea in one sentence")
    ap.add_argument("--source", help="Content Pack: which pack's last run to clip (default: the newest)")
    ap.add_argument("--audio", action="store_true", help="Content Pack: also record each line with the system voice")
    ap.add_argument("--budget-usd", type=float, help="cap per run in dollars (default: the pack's, $2); hard stop at the cap")
    ap.add_argument("--budget-minutes", type=float, help="cap per run in minutes (default: the pack's, 30)")
    ap.add_argument("--cost-per-call", type=float, default=0.0, help="charge each agent call this much (a model's price)")
    ap.add_argument("--days", type=int, default=7, help="board: how many days the report covers")
    a = ap.parse_args(argv)
    t0 = time.time()
    if a.cmd == "board":  # pack.py board = the Company Pack's weekly board report, from the run ledgers
        p = Pack(a.root, "company").installed()
        out = os.path.join(p.home("founder"), "company", "BOARD.md")
        r = p.call("ops", "board_report_agent.py", "wrote the board report", runs_dir=os.path.join(p.home("checker"), "memory", "runs"),
                   today=a.date or "", days=a.days, out=out)
        print(r["markdown"] + f"\nBoard report: {out}")
        return 0
    if a.cmd == "hatch":  # pack.py hatch "your idea in one sentence" = try the Company Pack with that pitch
        a.cmd, a.pitch, a.pack = "try", a.pitch or a.pack, "company"
    if a.cmd == "clip":  # pack.py clip [PACK] = the Content Pack on your last pack run (or PACK's)
        a.cmd, a.source, a.pack = "try", a.source or a.pack, "content"
    if a.cmd == "list":
        for pid in PACKS:
            m = manifest(pid)
            print(f"{pid:14} {m['name']}: {m['promise']}  ({', '.join(r['title'] for r in m['rooms'])})")
        return 0
    if not a.pack:
        ap.error("which pack?")
    p = Pack(a.root, a.pack)
    p.budget = Budget(a.budget_usd if a.budget_usd is not None else p.budget.cap_usd,
                      a.budget_minutes if a.budget_minutes is not None else p.budget.cap_s / 60, a.cost_per_call)
    p.budget.t0 = t0
    if a.cmd in ("install", "try"):
        rooms = p.install()
        print(f"Installed {p.m['name']}: " + ", ".join(f"{r} {g[:8]}" for r, g in rooms.items()))
        if a.imp:
            print("Imported:", json.dumps(p.import_notes(a.imp)))
    elif not p.rooms:
        sys.exit(f"{a.pack} is not installed under {p.root}; run: pack.py install {a.pack} --root {a.root}")
    if a.cmd in ("first-run", "try"):
        return 0 if first_run(p, a, t0)["wow"] else 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
