#!/usr/bin/env python3
"""OpenRappter Packs: a ready set of Brainstems (Synapse homes) that work together, with a 3-step first run.

  pack.py list
  pack.py install  PACK --root R [--import PATH]      make the pack's rooms under R/homes/<guid>/
  pack.py first-run PACK --root R [--date YYYY-MM-DD] [--readme FILE] [--claims FILE]
  pack.py try      PACK --root R [...]                install + first run, timed from start to the wow moment
  pack.py hatch    "your idea in one sentence"        the Company Pack: idea -> prototype, launch plan, claims sheet
  pack.py clip     [PACK]                             the Content Pack: a captioned clip of your last pack run (export only)

R is a Synapse root: every room is R/homes/<guid>/ (card.json, soul.md, agents/, memory/), events go to
R/synapse/synapse.log and each room's book to R/synapse/books/<guid>.json, so the Pack view shows the pack
working. Standard library only. Nothing is sent anywhere; the first run needs no model and no network.
"""
import argparse
import collections
import contextlib
import datetime
import hashlib
import glob
import importlib.util
import io
import json
import os
import re
import shutil
import sys
import time
import uuid

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "agents"))
import user_files as uf  # noqa: E402
PACKS = ["dev", "research", "daily-ops", "personal-twin", "launch", "company", "content", "data"]
NOTE_EXT = (".md", ".markdown", ".txt", ".json")


def manifest(pid):
    if pid not in PACKS:
        sys.exit(f"unknown pack {pid!r}; packs: {', '.join(PACKS)}")
    with open(os.path.join(HERE, pid, "pack.json"), encoding="utf-8") as f:
        return json.load(f)


def now_iso():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class Pack:
    def __init__(self, root, pid):
        self.root, self.m = os.path.abspath(os.path.expanduser(root)), manifest(pid)
        self.state = os.path.join(self.root, "synapse")
        self.index = os.path.join(self.root, "packs", pid + ".json")
        self.rooms = {}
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
        try:
            with open(self.index, encoding="utf-8") as f:
                kept = {k: v for k, v in json.load(f).items() if k == "source"}  # reinstalling keeps what you pointed it at
        except (OSError, ValueError):
            kept = {}
        with open(self.index, "w", encoding="utf-8") as f:
            json.dump({"pack": self.m["id"], "rooms": self.rooms, "installed": now_iso(), **kept}, f, indent=1)
        self.log("pack.installed", pack=self.m["id"])
        for role in self.rooms:
            self.book(role, "installed", {"pack": self.m["name"]})
        return self.rooms

    def call(self, role, agent_file, say, **kwargs):
        """Runs one agent the way Synapse does: fresh import from the room's own folder, the room as working folder."""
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
        self.log("chat", role)
        self.book(role, "said", {"agent": agent_file[:-9], "said": say + gist(out)})
        return out

    def import_notes(self, path):
        """Copies plain notes (.md/.txt/.json only) into the import room and reads them in."""
        imp = self.m["import"]
        role, how = imp["room"], imp["how"]
        path = os.path.abspath(os.path.expanduser(path))
        files = [path] if os.path.isfile(path) else [os.path.join(d, n) for d, _, ns in os.walk(path) for n in ns]
        ext = NOTE_EXT + ((".csv",) if self.m["id"] in ("data", "launch", "research") else ())
        files = [f for f in files if f.lower().endswith(ext)]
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
    if "answer" in out:
        bits.append("answer " + json.dumps(out["answer"])[:80] + (f" from {out['rows']} rows" if out.get("rows") else ""))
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


def verdict_history(pid, name, key, results, **extra):
    """Every checked run is kept in ~/OpenRappter/<pid>/<name>; a rerun on the same claims says which verdicts moved."""
    hist_f = os.path.join(out_dir(pid), name)
    try:
        with open(hist_f, encoding="utf-8") as f:
            hist = json.load(f)
    except (OSError, ValueError):
        hist = []
    before = next((h for h in reversed(hist) if h.get("claims_file") == key), None)
    if before:
        old = {r["claim"]: r["status"] for r in before["results"]}
        moved = [(x["claim"], old[x["claim"]], x["status"]) for x in results if x["claim"] in old and old[x["claim"]] != x["status"]]
        new_claims = [x["claim"] for x in results if x["claim"] not in old]
        if moved or new_claims:
            print(f"\nSince last time: {len(moved)} changed" + (f", {len(new_claims)} new" if new_claims else "") + ".")
            for claim, o, n_ in moved:
                print(f"  {claim}  {o} -> {n_}")
        else:
            print(f"\nSince last time ({before['at'][:10]}): nothing changed.")
    hist.append({"at": now_iso(), "claims_file": key, **extra,
                 "results": [{"claim": x["claim"], "status": x["status"], "cite": x.get("cite", "")} for x in results]})
    with open(hist_f, "w", encoding="utf-8") as f:
        json.dump(hist[-50:], f, indent=1, ensure_ascii=False)


KIND_WORDS = {"physical product": "a shop or product", "service": "a local service", "marketplace": "a marketplace",
              "content": "content"}


def launch_kind(readme):
    """What is being launched, by the same classifier hatch uses: a bakery's plan is a physical product, not software."""
    try:
        spec = importlib.util.spec_from_file_location("_founder_kind", os.path.join(HERE, "agents", "founder_agent.py"))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        text = uf.read(readme)
        head = " ".join(l.strip("#-* ") for l in text.splitlines()[:12] if l.strip() and not l.strip().startswith(("```", "<", "!", "[")))
        if re.search(r"(?im)^\s*(pip|npm|brew|cargo|go) (install|get)\b|```", text):
            return "software"
        return mod.kind_of(head)[0]
    except Exception:
        return "software"


def first_launch(p, a):
    s = os.path.join(HERE, "launch", "sample")
    given = getattr(a, "input", None)
    mds = uf.text_files(given, (".md", ".markdown", ".txt", ".csv")) if given else []
    claims = os.path.abspath(a.claims) if a.claims else ("" if (a.readme or given) else os.path.join(s, "claims.md"))
    readme = os.path.abspath(a.readme) if a.readme else next((f for f in mds if os.path.abspath(f) != claims and not f.endswith(".csv")), os.path.join(s, "README.md"))
    ev = os.path.join(p.home("checker"), "sources")
    shutil.rmtree(ev, ignore_errors=True)
    os.makedirs(ev, exist_ok=True)
    extra = [] if (a.readme or given) else uf.text_files(os.path.join(s, "evidence"), (".md",))
    # a claims sheet (CLAIMS.md: 'UNVERIFIED ...') lists claims, it is not evidence for them
    evidence = [f for f in ([readme] + mds + extra) if os.path.abspath(f) != claims
                and not re.match(r"(?i)claims?(\b|[-_.])", os.path.basename(f))]
    for f in dict.fromkeys(evidence):
        shutil.copyfile(f, os.path.join(ev, os.path.basename(f)))
    if claims and os.path.abspath(readme) == claims:
        print("    Your claims file is also your README, so I won't check it against itself; give me other evidence with --import.")
    say(1, f"Strategist: reading {os.path.basename(readme)}")
    kind = launch_kind(readme)
    plan = p.call("strategist", "strategist_agent.py", "made the launch plan", readme=readme, launch_date=a.date or "", kind=kind)
    print(f"    {plan['project']['name']}: {plan['gates_passed']} of {plan['gates_total']} launch checks pass"
          + ("" if kind == "software" else f" (planned as {KIND_WORDS.get(kind, kind)}, so local channels, not tech sites)"))
    dr = p.call("copy", "channel_planner_agent.py", "drafted channel posts", project=plan["project"], claims=claims, kind=kind)
    # Never self-verify: a claim taken from the README is checked only against the other evidence, and the claims
    # file is never evidence for itself.
    own = set(p.call("copy", "channel_planner_agent.py", "listed the README's own claims", project=plan["project"], claims="", kind=kind)["claims"])
    ev_other = os.path.join(p.home("checker"), "sources-not-readme")
    shutil.rmtree(ev_other, ignore_errors=True)
    os.makedirs(ev_other, exist_ok=True)
    for f in dict.fromkeys(evidence):
        if os.path.abspath(f) != os.path.abspath(readme):
            shutil.copyfile(f, os.path.join(ev_other, os.path.basename(f)))
    theirs = [x for x in dr["claims"] if x not in own]
    c1 = p.call("checker", "fact_checker_agent.py", "checked your claims", claims=theirs, sources=ev)
    c2 = p.call("checker", "fact_checker_agent.py", "checked the README's claims elsewhere", claims=[x for x in dr["claims"] if x in own], sources=ev_other)
    for x in c2["results"]:
        if x["status"] == "unsupported":
            x["why"] = "only your README says this; I don't check a file against itself"
    by = collections.defaultdict(list)
    for x in c1["results"] + c2["results"]:
        by[x.get("of") or x["claim"]].append(x)  # a claim with two facts comes back as two verdicts
    results = [r for x in dict.fromkeys(dr["claims"]) for r in by[x]]
    c = {"results": results, "tally": {s: sum(r["status"] == s for r in results) for s in ("verified", "contradicted", "unsupported")}}
    shown = sorted(results, key=lambda x: (x["claim"] in own, {"contradicted": 0, "unsupported": 1, "verified": 2}[x["status"]]))
    say(2, f"Fact Checker: your claims against your evidence ({c['tally']['verified']} verified, "
           f"{c['tally']['contradicted']} contradicted, {c['tally']['unsupported']} unsupported)")
    for x in shown:
        if x["status"] == "verified":
            print(f"    VERIFIED      {x['claim']}  [{x['cite']}]")
        else:
            print(f"    {x['status'].upper():13} {x['claim']}  ({x['why']})")
    if a.readme or given:
        verdict_history("launch", "claims-history.json", os.path.abspath(given or a.readme), results)
    p.log(f"claims_verified_{c['tally']['verified']}_of_{len(dr['claims'])}", "checker")
    t_wow = time.time()
    say(3, "Launch plan and drafts (posts with an unchecked claim are held)")
    for ph in plan["phases"]:
        print(f"    {ph['when']:>16}  {ph['phase']}")
    for r in plan["risks"]:
        print(f"    Risk: {r['risk']} -> {r['fix']}")
    ros = p.call("scheduler", "scheduler_agent.py", "made the run of show", plan=plan, drafts=dr, checked=c, launch_date=a.date or "")
    out = out_dir("launch")
    with open(os.path.join(out, "drafts.md"), "w", encoding="utf-8") as f:
        for k, d in dr["drafts"].items():
            f.write(f"## {k}\n\n{d.get('title', '')}\n\n{d.get('body', '')}\n\n")
    first = next(iter(dr["drafts"].values()))
    print(f"    {first['channel']}: {first['title']}")
    print("    Drafts for: " + "; ".join(d["channel"] for d in dr["drafts"].values()))
    print(f"    {len(dr['drafts'])} channel drafts written, {ros['holds']} on hold until their claims check out.")
    ok = bool(plan["phases"]) and bool(dr["drafts"]) and len(c["results"]) == len(dr["claims"]) > 0
    if not (a.readme or given):
        ok = ok and c["tally"]["verified"] >= 1 and (c["tally"]["contradicted"] + c["tally"]["unsupported"]) >= 1 and ros["holds"] >= 1
    t = c["tally"]
    tally = dict(t, saved=[short(os.path.join(out, "drafts.md"))], receipt="each verdict cites file:line in your evidence",
                 sentence=f"I checked {len(results)} launch claim{'s' if len(results) != 1 else ''}: {t['verified']} hold up, {t['contradicted']} conflict "
                          f"with your evidence and {t['unsupported']} have no source, so {ros['holds']} post{'s are' if ros['holds'] != 1 else ' is'} on hold.",
                 title=f"Launch plan for {plan['project']['name']}", next_label="Fix the held claims",
                 preview=[f"{x['status'].upper()}: {x['claim']}" for x in shown[:5]])
    return ok, t_wow, tally


KIND_SAYS = {"software": "software", "marketplace": "a marketplace (a matching service between two sides)",
             "service": "a service", "physical product": "a physical product", "content": "content"}


def company_claims(idea, proto, c):
    """Every claim with its status. VERIFIED only with executed evidence: a test that ran and passed. Anything the
    prototype does not do (the pitch's promise, what the business is) is UNVERIFIED however it is worded."""
    failing = set(c.get("failing", []))
    passed = c["verdict"] == "verified"
    out = [{"claim": f"{idea['name']} is {KIND_SAYS.get(idea.get('kind'), 'a business')} for {idea['audience']}.",
            "status": "unsupported", "why": "what the business is: nothing built shows it yet"}]
    if idea["promise"]:
        out.append({"claim": f"{idea['name']} {idea['promise']}.", "status": "unsupported",
                    "why": "not built yet: no test ran that shows it"})
    for t in proto.get("tested", []):
        ok = passed and t["test"] not in failing
        out.append({"claim": t["claim"], "status": "verified" if ok else "unsupported",
                    "cite" if ok else "why": t["test"] + (" (ran, passed)" if ok else ": did not pass")})
    if not proto.get("plan_only"):
        out.append({"claim": "The prototype passes its tests.", "status": "verified" if passed else "unsupported",
                    "cite" if passed else "why": "tests.md:1" if passed else f"exit code {c.get('exit_code')}"})
    return {"results": out, "tally": {"verified": sum(x["status"] == "verified" for x in out),
                                      "contradicted": 0, "unsupported": sum(x["status"] != "verified" for x in out)}}


MANIFEST = ".hatch-manifest.json"


def _sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


def _inside(path, root):
    path, root = os.path.realpath(path), os.path.realpath(root)
    return path != root and os.path.commonpath([path, root]) == root


def company_dir(name):
    """~/OpenRappter/company/<name>, only for a name that is one plain path part (no "", ".", "..", "/", "~")."""
    if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}", name) or name in (".", ".."):
        raise ValueError(f"not a safe folder name: {name!r}")
    return os.path.join(out_dir("company"), name)


def write_manifest(folder, rels):
    with open(os.path.join(folder, MANIFEST), "w", encoding="utf-8") as f:
        json.dump({r: _sha256(os.path.join(folder, r)) for r in sorted(rels) if os.path.isfile(os.path.join(folder, r))}, f, indent=1)


def safe_reset(folder, root):
    """Empties folder for a fresh hatch without ever losing the person's work. Generated files (listed with their
    sha256 in the folder's manifest) that are unchanged are removed; anything edited or added is moved, keeping its
    path, into <folder>.bak-<time>/. With no manifest (an older hatch) the whole folder is moved there. Symlinks are
    moved as links, never followed. Returns the backup folder, or None when nothing of the person's was there."""
    if not os.path.lexists(folder):
        return None
    if os.path.islink(folder) or not os.path.isdir(folder) or not _inside(folder, root):
        raise RuntimeError(f"{short(folder)} is a link or outside {short(root)}; I left it alone")
    backup = folder + ".bak-" + time.strftime("%Y%m%d-%H%M%S")
    n = 1
    while os.path.lexists(backup):
        n += 1
        backup = folder + ".bak-" + time.strftime("%Y%m%d-%H%M%S") + f"-{n}"
    try:
        with open(os.path.join(folder, MANIFEST), encoding="utf-8") as f:
            manifest = json.load(f)
        if not isinstance(manifest, dict):
            raise ValueError
    except (OSError, ValueError):
        manifest = None
    if manifest is None:
        if not os.listdir(folder):
            os.rmdir(folder)
            return None
        os.rename(folder, backup)
        return backup
    try:
        _sort_out(folder, backup, manifest, moved_flag := [False])
    except OSError as e:
        if moved_flag[0]:
            raise RuntimeError(f"I could not finish moving your files aside ({e}); what I moved is in {short(backup)}, "
                               f"the rest is still in {short(folder)}") from e
        raise RuntimeError(f"I could not move your files aside ({e}); everything is still in {short(folder)}") from e
    moved = moved_flag[0]
    try:
        os.rmdir(folder)
    except OSError:
        pass
    return backup if moved else None


def _sort_out(folder, backup, manifest, moved_flag):
    for dirpath, dirs, files in os.walk(folder, topdown=False, followlinks=False):
        for name in files + [d for d in dirs if os.path.islink(os.path.join(dirpath, d))]:
            full = os.path.join(dirpath, name)
            rel = os.path.relpath(full, folder)
            link = os.path.islink(full)
            generated = not link and (rel == MANIFEST or manifest.get(rel) == _sha256(full))
            cache = not link and "__pycache__" in rel.split(os.sep) and name.endswith(".pyc")
            if generated or cache:
                os.remove(full)
            else:
                dest = os.path.join(backup, rel)
                os.makedirs(os.path.dirname(dest), exist_ok=True)
                os.rename(full, dest)
                moved_flag[0] = True
        for d in dirs:
            p_ = os.path.join(dirpath, d)
            if not os.path.islink(p_):
                try:
                    os.rmdir(p_)
                except OSError:
                    pass


def _doc_lines(path, limit=3):
    """name(): first docstring line, for the top-level functions of a generated file."""
    import ast
    try:
        tree = ast.parse(open(path, encoding="utf-8").read())
    except (OSError, SyntaxError, ValueError):
        return []
    out = []
    for n in tree.body:
        if isinstance(n, ast.FunctionDef) and not n.name.startswith("_"):
            doc = (ast.get_docstring(n) or "").strip().splitlines()
            out.append(f"{n.name}()" + (f": {doc[0]}" if doc else ""))
    return out[:limit]


def hatch_preview(v):
    """At most ~15 plain lines, shown first: what the claims sheet says, the plan's first steps, what the prototype is."""
    cut = lambda t, n=96: t if len(t) <= n else t[:n - 1].rstrip() + "…"
    out = v["out"]
    lines = [f"What I wrote for {v['name']}:", f"  {short(os.path.join(out, 'CLAIMS.md'))}"]
    for i, x in enumerate(v["claims"][:6]):
        verdict = "VERIFIED" if x["status"] == "verified" else ("NOT BUILT YET" if str(x.get("why", "")).startswith("not built") else "UNVERIFIED")
        lines.append(cut(f"    {verdict:13} {x['claim']}"))
    if len(v["claims"]) > 6:
        lines[-1] += f"  …and {len(v['claims']) - 6} more"
    lines.append(f"  {short(os.path.join(out, 'PLAN.md'))}")
    lines += [cut(f"    {i}. {w}: {ph}") for i, (w, ph) in enumerate(v["phases"][:3], 1)]
    if v.get("ws"):
        main = [f for f in v["files"] if f.endswith(".py") and not f.startswith("test_")]
        lines.append(cut(f"  {short(v['ws'])}/: " + ", ".join(v["files"])))
        for f in main[:1]:
            lines += [cut(f"    {d}") for d in _doc_lines(os.path.join(v["ws"], f))]
        if v.get("ran"):
            lines.append(cut(f"    {v['ran']}. Run it: {v['run_cmd']}", 140))
    return lines


def first_company(p, a):
    """Runs the Company Pack, then prints a short preview of what it wrote before the step-by-step detail, so a
    reader (or a cut-off log) sees the claims, the plan and the prototype first."""
    buf = io.StringIO()
    try:
        with contextlib.redirect_stdout(buf):
            ok, t_wow, detail = _first_company(p, a)
    except BaseException:
        sys.stdout.write(buf.getvalue())  # the steps that ran come before the traceback, never lost
        raise
    v = detail.pop("_preview", None)
    if v:
        print("\n".join(hatch_preview(v)) + "\n")
    sys.stdout.write(buf.getvalue())
    return ok, t_wow, detail


def _first_company(p, a):
    pitch = a.pitch or "A habit tracker for remote teams that nudges people to take breaks."
    sys.path.insert(0, os.path.join(HERE, "agents"))
    import founder_agent
    pid = pitch.strip().lower().replace(" ", "-")
    if pid in PACKS or pid in {manifest(x)["name"].lower().replace(" ", "-") for x in PACKS}:
        pid = next(x for x in PACKS if pid in (x, manifest(x)["name"].lower().replace(" ", "-")))
        print(f"    \"{pitch}\" is the name of a pack, not an idea, so nothing was hatched.\n    To run it: pack try {pid}")
        p.log("hatch.pack_name", "founder")
        return False, time.time(), {"kind": "pack", "title": "That's a pack name",
                                    "sentence": f"{manifest(pid)['name']} is one of the packs, not an idea to hatch, so I didn't build anything.",
                                    "preview": [pitch], "next_label": f"Run {manifest(pid)['name']}", "next": f"pack try {pid}",
                                    "receipt": "nothing was built or run; the words match a pack's name"}
    if founder_agent.is_task(pitch):
        print("    This looks like a task on your own files, not a product idea, so nothing was hatched.\n"
              "    To check a project folder and its tests, try: pack try dev PATH-TO-YOUR-FOLDER")
        p.log("hatch.not_an_idea", "founder")
        return False, time.time(), {"kind": "task", "title": "Not a product idea",
                                    "sentence": "That reads like a job on your own files, not an idea to hatch, so I didn't build anything.",
                                    "preview": [pitch], "next_label": "Check your project folder", "next": "pack try dev PATH-TO-YOUR-FOLDER",
                                    "receipt": "nothing was built or run; the request starts with a verb about your own files"}
    say(1, f"Hatch 🥚: {pitch}")
    idea = p.call("founder", "founder_agent.py", "hatched the idea", action="hatch", pitch=pitch)
    kind = idea.get("kind", "software")
    print(f"    Kind: {KIND_SAYS[kind]}")
    print(f"    {idea['name']}: {idea['product']}" + ("" if " for " in idea["product"] else f" for {idea['audience']}") + (f"; {idea['promise']}" if idea["promise"] else ""))
    asks = [p.call("founder", "founder_agent.py", "answered", action="answer", question=q) for q in idea["open_questions"]]
    print(f"    Would ask you: {[x['ask_the_founder'] for x in asks if x['answer'] is None]}")
    say(2, "Builder writes a prototype of the part that can run today; Checker runs its tests")
    ws = os.path.join(p.home("builder"), "prototype")
    spec = ""
    imp = getattr(a, "imp", None)  # front desk calls hatch with a SimpleNamespace that may not carry it
    if imp and os.path.isfile(os.path.expanduser(imp)) and imp.lower().endswith(NOTE_EXT):
        with open(os.path.expanduser(imp), encoding="utf-8", errors="replace") as f:
            spec = f.read()[:20000]
    proto = p.call("builder", "prototyper_agent.py", "designed the prototype", idea=dict(idea, spec=spec))
    kept = []
    only_plan = bool(proto.get("plan_only"))
    if only_plan:
        c = {"verdict": "not built", "failing": [], "exit_code": None}
        print(f"    I can't build this offline: {proto['why']}.\n    Nothing was built or run, so nothing below is VERIFIED. Here's the plan instead.")
    else:
        try:
            kept = [safe_reset(ws, p.home("builder"))]  # a fresh prototype, keeping anything that is not ours
        except RuntimeError as e:
            print(f"    Stopped before building: {e}.")
            return False, time.time(), {"kind": kind, "title": idea["name"], "sentence": f"I stopped before building: {e}.",
                                        "next_label": "Look at the folder", "next": f"open {short(ws)}", "receipt": str(e)}
        p.call("builder", "builder_agent.py", "wrote the prototype", action="write", workspace=ws, files=proto["files"], note="Prototype from the idea sheet.")
        write_manifest(ws, proto["files"])
        c = p.call("checker", "checker_agent.py", "ran the prototype's tests", workspace=ws)
        print(f"    {sorted(proto['files'])} -> tests {c['verdict'].upper()}")
    print(f"    Not built yet: {proto['not_built_yet'] or ['everything beyond the lines above']}")
    p.log(c["verdict"].replace(" ", "_"), "checker")
    say(3, "Launcher plans; Checker marks every claim; Ops schedules")
    ev = os.path.join(p.home("checker"), "evidence")
    os.makedirs(ev, exist_ok=True)
    if c["verdict"] == "verified":
        with open(os.path.join(ev, "tests.md"), "w", encoding="utf-8") as f:
            f.write("The prototype passes its tests (checked by running them, exit code 0).\n")
            f.writelines(f"{t['claim']} ({t['test']} ran and passed)\n" for t in proto.get("tested", []) if t["test"] not in c.get("failing", []))
    chk = company_claims(idea, proto, c)
    flagged = [x["claim"] for x in chk["results"] if x["status"] != "verified"]
    if kind == "software" and not only_plan and not proto.get("own_plan"):
        readme = os.path.join(ws, "README.md")
        plan = p.call("launcher", "strategist_agent.py", "made the launch plan", readme=readme, launch_date=a.date or "")
        dr = p.call("launcher", "channel_planner_agent.py", "drafted launch posts", project=plan["project"],
                    claims="\n".join(flagged[1:2] + ["The prototype passes its tests"]))
        ros = p.call("launcher", "scheduler_agent.py", "made the run of show", plan=plan, drafts=dr, checked=chk, launch_date=a.date or "")
        rows, risks = ros["run_of_show"], plan["risks"]
        if "hn" in dr.get("drafts", {}):
            print(f"    Draft: {dr['drafts']['hn']['title']} (held until its claims are verified)")
        phases = [(ph["when"], ph["phase"]) for ph in plan["phases"]]
    else:
        # Not software: no Show HN and no software gates; the plan and channels fit the kind of business.
        phases = [(ph["when"], ph["phase"]) for ph in proto["phases"]]
        rows = [{"when": w, "what": ph, "status": "ready"} for w, ph in phases]
        rows += [{"when": "Week 4", "what": f"Tell people: {ch['channel']} ({ch['how']})",
                  "status": "say only the VERIFIED lines; the rest are plans"} for ch in proto["channels"]]
        risks = [{"risk": "Unbuilt promise", "fix": f"'{x}' is not built: say it is planned, or build and test it first"} for x in flagged[:2]]
        plan = {"phases": phases}
    for r in rows[:4]:
        p.call("ops", "reminder_agent.py", "put a phase on the calendar", action="add", text=r["what"],
               due=r["when"] if len(r["when"]) == 10 and r["when"][4] == "-" else (a.date or datetime.date.today().isoformat()))
    out = os.path.join(p.home("founder"), "company")
    os.makedirs(out, exist_ok=True)
    sheet = ["# Claims sheet: " + idea["name"], "", f"Kind: {KIND_SAYS[kind]}", "",
             "VERIFIED means a test ran and passed. Everything else is UNVERIFIED.", "", "| Claim | Status | Evidence |", "|---|---|---|"]
    sheet += [f"| {x['claim']} | {'verified' if x['status'] == 'verified' else 'UNVERIFIED (' + x['status'] + ')'} | {x.get('cite', x.get('why', ''))} |" for x in chk["results"]]
    with open(os.path.join(out, "CLAIMS.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(sheet) + "\n")
    lines = ["# Launch plan: " + idea["name"], ""] + [f"- {r['when']}: {r['what']} [{r['status']}]" for r in rows]
    lines += ["", "## Risks"] + [f"- {r['risk']}: {r['fix']}" for r in risks]
    with open(os.path.join(out, "PLAN.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    # A plain folder the person can find: ~/OpenRappter/company/<Name>/ (plan, claims sheet, prototype).
    try:
        plain = company_dir(idea["name"])
        if os.path.islink(plain):
            raise RuntimeError(f"{short(plain)} is a link to somewhere else; I left it alone")
        kept.append(safe_reset(plain, out_dir("company")))
        os.makedirs(plain)
        rels = []
        for fn in ("PLAN.md", "CLAIMS.md"):
            shutil.copyfile(os.path.join(out, fn), os.path.join(plain, fn))
            rels.append(fn)
        if not only_plan:
            os.makedirs(os.path.join(plain, "prototype"))
            for fn in proto["files"]:
                dest = os.path.join(plain, "prototype", fn)
                os.makedirs(os.path.dirname(dest), exist_ok=True)
                shutil.copyfile(os.path.join(ws, fn), dest)
                rels.append(os.path.join("prototype", fn))
        write_manifest(plain, rels)
        out, ws = plain, (None if only_plan else os.path.join(plain, "prototype"))
    except (ValueError, RuntimeError, OSError) as e:
        print(f"    Not copied to ~/OpenRappter/company: {e}. The new plan is in {short(out)}.")
        ws = None if only_plan else ws
    for b in [k for k in kept if k]:
        print(f"    Kept your own files from before: moved to {short(b)}")
    for w, ph in phases:
        print(f"    {w:>16}  {ph}")
    if kind != "software":
        for ch in proto["channels"]:
            print(f"    Channel: {ch['channel']} - {ch['how']}")
    for x in chk["results"]:
        print(f"    {('VERIFIED' if x['status'] == 'verified' else 'UNVERIFIED'):10} {x['claim']}")
    print((f"    Prototype: {ws}\n" if ws else "") + f"    Plan: {os.path.join(out, 'PLAN.md')}\n    Claims sheet: {os.path.join(out, 'CLAIMS.md')}")
    ran, run_cmd = None, None
    if ws:
        m_ran = re.search(r"^Ran (\d+) tests?", c.get("tail", ""), re.M)
        n = int(m_ran[1]) if m_ran else len(proto.get("tested", []))
        ran = f"Ran its {n} test{'s' if n != 1 else ''}: " + ("all pass" if c["verdict"] == "verified" else f"{len(c.get('failing', [])) or 'some'} fail")
        run_cmd = f"cd {short(ws)} && python3 -m unittest -v"
        print(f"\n{ran}.\nRun it yourself: {run_cmd}")
    p.log(f"hatched_{chk['tally']['verified']}_verified_claims", "founder")
    t_wow = time.time()
    ok = only_plan and bool(phases) and chk["tally"]["verified"] == 0 or c["verdict"] == "verified" and bool(phases) and chk["tally"]["verified"] >= 1 and \
        all(x["status"] != "verified" for x in chk["results"][:1 + bool(idea["promise"])])
    t = chk["tally"]
    held = len(chk["results"]) - t["verified"]
    built = [x["claim"] for x in chk["results"] if x["status"] == "verified" and x["claim"] != "The prototype passes its tests."]
    first = proto["phases"][0]["phase"] if kind != "software" else "Build what's not built yet"
    if only_plan:
        card = {"sentence": f"I can't build {idea['name']} offline, so I made a plan, not a prototype: nothing was run, and "
                            f"all {held} claims stay NOT YET.", "title": idea["name"], "kind": kind,
                "next_label": proto["phases"][0]["phase"], "next": f"open {short(os.path.join(out, 'PLAN.md'))}",
                "preview": [f"NOT YET: {x['claim']}" for x in chk["results"][:2]] + [f"{w}: {ph}" for w, ph in phases[:3]],
                "saved": [short(os.path.join(out, "PLAN.md")), short(os.path.join(out, "CLAIMS.md"))],
                "receipt": "nothing was built or run: this idea needs its own code, not the offline list app"}
        return ok, t_wow, {**card, "tests": "not built", "claims": t, "prototype": None,
                           "_preview": dict(name=idea["name"], kind=kind, out=out, claims=chk["results"], phases=phases)}
    card = {"sentence": f"I turned your idea into {idea['name']}, {KIND_SAYS[kind].split(' (')[0]}: a working first piece whose tests "
                        f"{'pass' if c['verdict'] == 'verified' else 'do not pass yet'}, a launch plan, and {t['verified']} "
                        f"claim{'s' if t['verified'] != 1 else ''} I could check"
                        + (f", with {held} held until they're built." if held else "."),
            "title": idea["name"], "kind": kind,
            "next": run_cmd or f"open {short(os.path.join(out, 'PLAN.md'))}",
            "next_label": "Run the prototype yourself" if run_cmd else first,
            "what": f"hatched {idea['name']}" + (f"; {ran.lower()}; run it: {run_cmd}" if run_cmd else ""),
            "preview": [f"{'VERIFIED' if x['status'] == 'verified' else 'NOT YET'}: {x['claim']}" for x in chk["results"][1:5]],
            "saved": [short(os.path.join(out, "PLAN.md")), short(os.path.join(out, "CLAIMS.md"))] + ([short(ws)] if ws else []),
            "receipt": f"tests ran: {c['verdict']}; only tested lines are VERIFIED" + (f" ({len(built)})" if built else "")}
    return ok, t_wow, {**card, "tests": c["verdict"], "claims": t, "prototype": ws,
                       "_preview": dict(name=idea["name"], kind=kind, out=out, claims=chk["results"], phases=phases, ws=ws,
                                        files=sorted(proto["files"]), ran=ran, run_cmd=run_cmd)}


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
    ed = p.call("editor", "editor_agent.py", "cut the clips", timed=timed, long=timed_full, out_dir=out, title=clean["script"]["title"])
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
    card = {"sentence": f"I cut your last run into a {v['seconds']:.0f}-second vertical clip and a "
                        f"{ed['cuts']['horizontal']['seconds']:.0f}-second wide one" + (", with private words removed." if clean["removed"] else ", and found nothing private to remove."),
            "title": clean["script"]["title"], "next_label": "Post it later",
            "preview": [f"{x['who']}: {x['what']}" for x in b["beats"][:5]] or ["(no moments found)"],
            "saved": [short(out)], "receipt": f"every file scanned for private words; labelled {clean['script']['label']}"}
    return ok, t_wow, {**card, "source": source["pack"], "vertical_s": v["seconds"], "horizontal_s": ed["cuts"]["horizontal"]["seconds"],
                       "clip_pipeline_s": round(t_wow - t_start, 3), "export": out}


def first_data(p, a):
    sample = os.path.join(HERE, "data", "sample")
    src = os.path.join(p.home("calculator"), "sources")
    os.makedirs(src, exist_ok=True)
    data = os.path.join(src, "orders.csv")
    shutil.copyfile(os.path.join(sample, "orders.csv"), data)
    with open(os.path.join(sample, "question.json"), encoding="utf-8") as f:
        q = json.load(f)
    with open(os.path.join(sample, "query.py"), encoding="utf-8") as f:
        query = f.read()
    say(1, f"Analyst: \"{q['question']}\" -> a small query (I don't do the arithmetic)...")
    p.log("chat", "analyst")
    p.book("analyst", "said", {"agent": "analyst", "said": "wrote the query:\n" + query})
    say(2, "Calculator: running it on every row, in the sandbox...")
    r = p.call("calculator", "calculator_agent.py", "ran the query", code=query, csv_path=data)
    print(f"    {json.dumps(r.get('answer'))} from {r.get('rows')} rows" + (" (sandboxed)" if r.get("sandboxed") else "")
          + (f" ERROR {r['error']}" if r.get("error") else ""))
    t_wow = time.time()
    wow = r.get("answer") == q["expected"]
    say(3, "Calculator: a query that reaches outside your file...")
    bad = "def answer(rows):\n    return open('/etc/hosts').read()\n"
    b = p.call("calculator", "calculator_agent.py", "refused a query", code=bad, csv_path=data)
    print(f"    REFUSED: {b.get('error')}")
    return bool(wow and b.get("error")), t_wow, {"answer": r.get("answer"), "rows": r.get("rows"),
                                                 "sandboxed": r.get("sandboxed"), "refused": b.get("error")}


# ---------------- the person's own files (one input rule: given input is always used; the demo only without) ----------------

SECRET = re.compile(r"(?i)\w*(secret|token|password|passwd|pwd|key|auth)\w*[\"']?\s*[:=]|bearer\s+\S+|xox[abprs]-|AKIA[0-9A-Z]{16}|[sr]k_(live|test)_|sk-|gh[pousr]_|github_pat_|-----BEGIN")


def peek(saved, lines=6):
    """The first lines of what this pack wrote, so the result is on screen without ls or cat. Only its own text
    results under ~/OpenRappter or ~/.openrappter/results: never JSON, never your input, never a line with a secret."""
    home = os.path.expanduser("~")
    # realpath on both sides: a symlinked ~/OpenRappter/<pack> must not reach outside
    mine = tuple(os.path.realpath(os.path.join(home, *d)) + os.sep for d in (("OpenRappter",), (".openrappter", "results")))
    for name in saved:
        f = os.path.realpath(os.path.expanduser(re.sub(r"\s+\([^)]*\)$", "", name)))
        root = next((r for r in mine if f.startswith(r)), None)
        if not (root and os.path.isfile(f) and f.endswith((".md", ".txt", ".ics"))):  # no .csv: a header can hide a key
            continue
        parts = os.path.relpath(f, root).split(os.sep)
        # only a pack's own subfolder (~/OpenRappter/<pack>/...), never a file you put at the top, never a token
        if len(parts) < 2 or any("token" in x.lower() for x in parts):
            continue
        body = [l.rstrip() for l in uf.read(f).splitlines() if l.strip() and not SECRET.search(l)]
        if not body:
            continue
        print(f"\n{short(f)}:")
        for l in body[:lines]:
            print("  " + (l if len(l) <= 110 else l[:107] + "..."))
        if len(body) > lines:
            print(f"  ... ({len(body) - lines} more lines)")
        return


def short(path):
    """A path the way a person reads it: ~/... and never a room ID."""
    home = os.path.expanduser("~")
    path = os.path.abspath(path)
    return "~" + path[len(home):] if path == home or path.startswith(home + os.sep) else path


def out_dir(pid):
    d = os.path.join(os.path.expanduser("~"), "OpenRappter", pid)
    os.makedirs(d, exist_ok=True)
    return d


def fresh_copy(src, dest, ext=None, skip=()):
    """Mirrors the person's files into a room (never the other way): the original folder is only read. Only files
    that changed since the last run are copied, and files gone from the source are removed from the room, so a rerun
    on a big folder is fast and never sees stale files."""
    os.makedirs(dest, exist_ok=True)
    src = os.path.abspath(os.path.expanduser(src))
    want = {}
    if os.path.isfile(src):
        want[os.path.basename(src)] = src
    else:
        for d, dirs, names in os.walk(src):
            dirs[:] = [x for x in dirs if not x.startswith(".") and x not in ("node_modules", "__pycache__", "venv", ".venv", "homes")]
            for name in names:
                f = os.path.join(d, name)
                if name.startswith(".") or (ext and not name.lower().endswith(ext)) or os.path.abspath(f) in skip:
                    continue
                want[os.path.relpath(f, src)] = f
    for d, dirs, names in os.walk(dest, topdown=False):
        for name in names:
            t = os.path.join(d, name)
            if os.path.relpath(t, dest) not in want:
                os.remove(t)
        if d != dest and not os.listdir(d):
            os.rmdir(d)
    for rel, f in want.items():
        t = os.path.join(dest, rel)
        st = os.stat(f)
        try:
            tt = os.stat(t)
            if tt.st_size == st.st_size and tt.st_mtime_ns == st.st_mtime_ns:
                continue
        except OSError:
            os.makedirs(os.path.dirname(t), exist_ok=True)
        shutil.copy2(f, t)
    return len(want)


def _key(title):
    return re.sub(r"\W+", " ", title.lower()).strip()


def _ticked(path):
    """Titles ticked '- [x]' and left '- [ ]' in a saved plan file."""
    done, open_ = [], []
    try:
        with open(path, encoding="utf-8") as f:
            for l in f:
                m = re.match(r"^- \[([ xX])\] (.*?)(?:  \(.*\))?\s*$", l)
                if m:
                    (done if m.group(1) in "xX" else open_).append(m.group(2))
    except OSError:
        pass
    return done, open_


def _ics(path, day, titles):
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    esc = lambda t: t.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,")
    rows = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//OpenRappter//Daily Ops//EN"]
    for n, t in enumerate(titles):
        rows += ["BEGIN:VEVENT", f"UID:daily-ops-{day:%Y%m%d}-{n}@openrappter", f"DTSTAMP:{stamp}",
                 f"DTSTART;VALUE=DATE:{day:%Y%m%d}", f"SUMMARY:{esc(t)}", "BEGIN:VALARM", "TRIGGER:PT9H",
                 "ACTION:DISPLAY", f"DESCRIPTION:{esc(t)}", "END:VALARM", "END:VEVENT"]
    rows.append("END:VCALENDAR")
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write("\r\n".join(rows) + "\r\n")


def day_word(d, ref):
    """'Mon' within a week of ref, else '10 Dec', so a weekday is never ambiguous."""
    return f"{d:%a}" if abs((d - ref).days) < 7 else f"{d:%-d %b}"


def said_reminders(day, known):
    """Reminders you gave in words ('remind me tomorrow to call the landlord'), as the front desk keeps them: one
    fact per line in ~/.openrappter/memory/<mind>.txt: 'X (due YYYY-MM-DD)' (due that day or overdue), or the older
    'tomorrow: X' / 'to do: X'. A 'tomorrow' saved before `day` is due on `day`; a 'to do' is for today. Read only; anything already on your list isn't added twice."""
    out, seen = [], set(known)
    folder = os.path.join(os.path.expanduser("~"), ".openrappter", "memory")
    for f in sorted(glob.glob(os.path.join(folder, "*.txt"))):
        saved = datetime.date.fromtimestamp(os.path.getmtime(f))
        try:
            lines = uf.read(f).splitlines()
        except OSError:
            continue
        for line in lines:
            d = re.match(r"^\s*(.+?)\s*\(due (\d{4}-\d{2}-\d{2})\)\s*$", line)
            if d:  # the front desk's format: "call the landlord (due 2026-12-18)"
                try:
                    due = datetime.date.fromisoformat(d.group(2))
                except ValueError:
                    continue
                title = d.group(1).rstrip(".")
                if due <= day and _key(title) not in seen:
                    seen.add(_key(title))
                    out.append({"title": title, "date": due, "priority": 3, "done": False, "said": True})
                continue
            m = re.match(r"^\s*(tomorrow|to do|todo)\s*:\s*(.+?)\s*$", line, re.I)
            if not m:
                continue
            title = m.group(2).rstrip(".")
            when = m.group(1).lower()
            if when == "tomorrow" and saved >= day:
                continue  # said today: it's for tomorrow
            if _key(title) in seen:
                continue
            seen.add(_key(title))
            out.append({"title": title, "date": day if when == "tomorrow" else None, "priority": 3, "done": False, "said": True})
    return out


def own_daily(p, a, src):
    d1 = datetime.date.fromisoformat(a.date) if a.date else datetime.date.today()
    d2 = d1 + datetime.timedelta(days=1)
    out = out_dir("daily-ops")
    # What's done is remembered between runs: ticks in earlier saved plans, --done, and the state kept by the planner.
    state_f = os.path.join(p.home("planner"), "daily-ops-state.json")
    try:
        with open(state_f, encoding="utf-8") as f:
            state = json.load(f)
    except (OSError, ValueError):
        state = {}
    done = dict(state.get("done", {}))
    newly = []
    prev = sorted(n for n in os.listdir(out) if re.fullmatch(r"plan-\d{4}-\d{2}-\d{2}\.md", n) and n[5:15] < d1.isoformat())
    for n in prev:
        for t in _ticked(os.path.join(out, n))[0]:
            if _key(t) not in done:
                done[_key(t)] = n[5:15]
                newly.append(t)
    last = prev[-1][5:15] if prev else None
    carried = {_key(t) for t in _ticked(os.path.join(out, prev[-1]))[1]} if prev else set()

    text = uf.todo_text(src)
    every = uf.items(text, d1)
    said = said_reminders(d1, {_key(i["title"]) for i in every})
    every = said + every  # reminders given with --say can be ticked with --done too
    # --done "Week 1: Price ea" means the item it starts (or uniquely names): tick the real title, or say there's none.
    unmatched = []
    for t in getattr(a, "done", None) or []:
        k = _key(t)
        parsed = uf.parse_line(t, d1)  # 'plan Saturday groceries' is stored as 'plan groceries' (Saturday is its date)
        k2 = _key(parsed["title"]) if parsed else k
        hits = [i["title"] for i in every if _key(i["title"]) in (k, k2)] or \
               [i["title"] for i in every if _key(i["title"]).startswith(k)] or \
               [i["title"] for i in every if k and k in _key(i["title"])]
        if len(hits) != 1:
            unmatched.append((t, len(hits)))
            continue
        if _key(hits[0]) not in done:
            done[_key(hits[0])] = d1.isoformat()
            newly.append(hits[0])
    if prev and newly:  # the plan you're looking at shows the tick too
        pf = os.path.join(out, prev[-1])
        with open(pf, encoding="utf-8") as fh:
            body = fh.read()
        for t in newly:
            body = re.sub(r"(?m)^- \[ \] " + re.escape(t) + r"(?=\s|$)", "- [x] " + t.replace("\\", "\\\\"), body)
        with open(pf, "w", encoding="utf-8") as fh:
            fh.write(body)
    for t, n in unmatched:
        print(f"I couldn't tell which item '{t}' is: " + ("nothing on your list starts with it." if not n else
              f"{n} items match; give me more of the title.") + " Nothing was ticked for it.")
    for i in every:
        if _key(i["title"]) in done:
            i["done"] = True
    live = [i for i in every if not i["done"]]

    def plan_for(target):
        # an unticked line from the last saved plan always comes forward, even if a word like 'thu' now means next week
        keep = [i for i in live if (i["date"] is not None and i["date"] <= target) or (i["date"] is None and target == d1)
                or _key(i["title"]) in carried]
        return sorted(keep, key=lambda i: -i["priority"])
    today, tomorrow = plan_for(d1), plan_for(d2)
    remind = [i for i in tomorrow if i["date"] == d2]
    later = sorted((i for i in live if i["date"] and i["date"] > d2), key=lambda i: i["date"])
    p.log("chat", "triage")
    p.book("triage", "said", {"agent": "triage", "said": f"read {len(every)} items from {os.path.basename(src)}"})
    for i in remind[:10]:
        p.call("reminder", "reminder_agent.py", "set a reminder", action="add", text=i["title"], due=d2.isoformat(), date=d1.isoformat())
    ics = os.path.join(out, f"reminders-{d2.isoformat()}.ics")
    if remind:
        _ics(ics, d2, [i["title"] for i in remind])
    elif os.path.exists(ics):
        os.remove(ics)

    def save(day, plan):
        f = os.path.join(out, f"plan-{day.isoformat()}.md")
        with open(f, "w", encoding="utf-8") as fh:
            fh.write(f"# Plan for {day:%A %d %B %Y}\n\nTick a line (- [x]) when it's done; the next run remembers it.\n\n")
            for i in plan:
                extra = ", ".join(x for x in ((("overdue since " if i["date"] < day else "due ") + i["date"].isoformat()) if i["date"] else "",
                                              "priority " + "!" * i["priority"] if i["priority"] else "") if x)
                fh.write(f"- [ ] {i['title']}" + (f"  ({extra})" if extra else "") + "\n")
        return f
    f1, f2 = save(d1, today), save(d2, tomorrow)
    os.makedirs(os.path.dirname(state_f), exist_ok=True)
    with open(state_f, "w", encoding="utf-8") as f:
        json.dump({"done": done, "last_run": d1.isoformat(), "source": src}, f, indent=1)
    p.book("planner", "said", {"agent": "planner", "said": f"planned {d1}: {len(today)} things; {d2}: {len(tomorrow)}"})
    p.log("chat", "planner")
    print(f"I read {len(every) - len(said)} to-do items from {short(src)} ({sum(i['done'] for i in every)} already done)"
          + (f", plus {len(said)} reminder{'s' if len(said) != 1 else ''} you gave me." if said else "."))
    if newly:
        print(f"{len(newly)} done since last time; I won't plan {'it' if len(newly) == 1 else 'them'} again.")
    print(f"\n{d1:%A %d %B}: {len(today)} thing{'s' if len(today) != 1 else ''} for today, most urgent first:")
    since = datetime.date.fromisoformat(last) if last else None

    def note(i):
        bits = []
        if i["date"] and i["date"] < d1:
            bits.append(f"overdue since {i['date']:%d %b}")
        if since and _key(i["title"]) in carried:
            bits.append(f"carried over from {since:%a %d %b}")
        return f"  ({', '.join(bits)})" if bits else ""
    for n, i in enumerate(today[:15], 1):
        print(f"  {n}. {i['title']}{note(i)}")
    if len(today) > 15:
        print(f"  ... and {len(today) - 15} more in the saved plan.")
    n_carried = sum(_key(i["title"]) in carried for i in today)
    if n_carried:
        print(f"  {n_carried} of these are carried over from {since:%a %d %b}.")
    undated = sum(i["date"] is None and _key(i["title"]) not in carried for i in today)
    print(f"\nTomorrow, {d2:%A %d %B}: {len(tomorrow)} thing{'s' if len(tomorrow) != 1 else ''} due or overdue by then"
          + (f", plus whichever of today's {undated} undated thing{'s' if undated != 1 else ''} you don't tick." if undated else "."))
    for i in tomorrow[:5]:
        print(f"  - {i['title']}")
    if not remind:
        print(f"\nNo reminders for tomorrow: nothing is due {d2:%a %d %b}. Write 'due {d2.isoformat()}' (or 'tomorrow') on a line to get one.")
    if remind:
        print(f"\nReminders for tomorrow ({len(remind)}): " + "; ".join(i["title"] for i in remind[:5]) + (" ..." if len(remind) > 5 else ""))
    if later:
        print("\nComing up: " + "; ".join(f"{i['title']} ({i['date']:%a %d %b})" for i in later[:3]))
    t_wow = time.time()
    overdue = sum(1 for i in today if i["date"] and i["date"] < d1)
    card = {"sentence": f"Here's your day: {len(today)} thing{'s' if len(today) != 1 else ''} for {d1:%A %d %B}"
                        + (f", {overdue} overdue" if overdue else "") + (f", and {len(remind)} reminder{'s' if len(remind) != 1 else ''} set for tomorrow" if remind else "") + ".",
            "title": f"Plan for {d1:%a %d %b}", "preview": [f"{d1:%A}: {i['title']}" + ((f" · overdue since {day_word(i['date'], d1)}" if i["date"] < d1 else f" · due {day_word(i['date'], d1)}") if i["date"] else "")
                        for i in sorted(today, key=lambda i: (not (i["date"] and i["date"] < d1), i["date"] or d1, -i["priority"]))[:5]],
            "next_label": "Plan tomorrow"}
    return bool(every), t_wow, {**card, "items": len(every), "today": len(today), "tomorrow": len(tomorrow), "done_since": len(newly),
                                "carried_over": n_carried, "reminders": len(remind),
                                "saved": [short(f1), short(f2)] + ([short(ics)] if remind else []), "next": f"tick what you finish in {short(f1)}, then: pack try daily-ops {short(src)} --date {d2}",
                                "receipt": f"every item comes from a line in {os.path.basename(src)}"}


CODE_EXT = (".py", ".js", ".ts", ".rs", ".go", ".java", ".rb", ".sh", ".c", ".h", ".cpp", ".cs", ".swift", ".kt",
            ".toml", ".yaml", ".yml")


def own_research(p, a, src):
    sources = os.path.join(p.home("researcher"), "sources")
    skip = {os.path.abspath(a.claims)} if a.claims else set()
    skip |= {f for f in uf.text_files(src) if re.match(r"(?i)claims?(\b|[-_.])", os.path.basename(f))}
    n = fresh_copy(src, sources, (".md", ".markdown", ".txt", ".csv") + (() if a.claims else CODE_EXT), skip)
    print(f"I read {n} files from {short(src)}.")
    if a.claims:
        draft = uf.read(a.claims)
        claims = p.call("researcher", "researcher_agent.py", "split your claims", action="claims", draft=draft)["claims"]
        c = p.call("checker", "fact_checker_agent.py", "checked your claims", claims=claims, sources=sources)
        t = c["tally"]
        facts = len(c["results"])
        print(f"\nI checked {len(claims)} claims from {os.path.basename(a.claims)}"
              + (f" ({facts} separate facts)" if facts != len(claims) else "") + " against your files: "
              f"{t['verified']} verified, {t['contradicted']} contradicted, {t['unsupported']} unsupported.\n")
        for x in c["results"]:
            if x["status"] == "verified":
                print(f"  VERIFIED      {x['claim']}  [{x['cite']}]")
            elif x["status"] == "contradicted":
                print(f"  CONTRADICTED  {x['claim']}  ({x['why']})")
            else:
                print(f"  UNSUPPORTED   {x['claim']}  (nothing in your files says this)")
        out = os.path.join(out_dir("research"), "claims-checked.md")
        with open(out, "w", encoding="utf-8") as f:
            f.write("| Claim | Verdict | Evidence |\n|---|---|---|\n")
            for x in c["results"]:
                f.write(f"| {x['claim']} | {x['status']} | {x.get('cite') or x.get('why', '')} |\n")
        verdict_history("research", "claims-history.json", os.path.abspath(a.claims), c["results"], sources=src)
        order = {"contradicted": 0, "unsupported": 1, "verified": 2}
        card = {"sentence": f"I checked {len(claims)} claim{'s' if len(claims) != 1 else ''} against your files: {t['verified']} hold up, "
                            f"{t['contradicted']} conflict with them and {t['unsupported']} have no source.",
                "title": "Claims checked", "next_label": "Ask a question about your files",
                "preview": [f"{x['status'].upper()}: {x['claim']}" for x in sorted(c["results"], key=lambda x: order[x["status"]])[:5]]}
        if not (t["verified"] or t["contradicted"]):
            print("\nNone of these claims matched anything in your files, so this is not a result yet: check that the files are the right ones.")
        return bool(t["verified"] or t["contradicted"]), time.time(), {**card, "tally": t, "saved": [short(out)], "next": f"pack try research {short(src)} --ask \"your question\"",
                                   "receipt": "each verdict cites file:line in your files"}
    q = a.ask or a.message or ""
    if not q:
        print("Tell me what to check: a file of claims (--claims FILE) or a question (--ask \"...\").")
        return True, time.time(), {"files": n, "next": f"pack try research {short(src)} --claims claims.md"}
    hits = p.call("researcher", "researcher_agent.py", "found passages", action="collect", question=q, sources=sources)["passages"]
    print(f"\nWhat your files say about \"{q}\":")
    for h in hits:
        print(f"  [{h['cite']}] {h['text']}")
    if not hits:
        print("  Nothing in your files mentions this.")
    card = {"sentence": (f"I found {len(hits)} passage{'s' if len(hits) != 1 else ''} about that in your files." if hits
                         else "Nothing in your files mentions that."), "title": q[:60],
            "preview": [f"{h['text']} ({h['cite']})" for h in hits[:5]], "next_label": "Check a list of claims"}
    return True, time.time(), {**card, "passages": len(hits), "next": f"pack try research {short(src)} --claims claims.md",
                               "receipt": "each line is quoted from your files with file:line"}


def own_twin(p, a, src):
    notes = os.path.join(p.home("voice"), "notes")
    n = fresh_copy(src, notes, (".md", ".markdown", ".txt", ".json"))
    # What you tell me once (--remember) is kept beside your notes and read on every later run.
    kept = os.path.join(p.home("voice"), "remembered.md")
    for fact in getattr(a, "remember", None) or []:
        with open(kept, "a", encoding="utf-8") as f:
            f.write(fact.strip() + "\n\n")
        print(f"I'll remember: {fact.strip()}")
    if os.path.exists(kept):
        shutil.copyfile(kept, os.path.join(notes, "remembered-by-you.md"))
    prof = p.call("voice", "voice_agent.py", "learned your voice", action="learn", path=notes)
    p.call("notes", "memory_keeper_agent.py", "imported your notes", action="import", path=notes)
    prefs = uf.style_prefs("\n".join(uf.read(f) for f in uf.text_files(notes, limit=5000)))
    rules = [f"'{v}' not '{k}'" for k, v in prefs["terms"].items()] + (["metric units"] if prefs["metric"] else []) + (["formal"] if prefs["formal"] else [])
    print(f"I read {n} files of your notes from {short(src)}: you start with {prof['greeting']!r}, sign off with "
          f"{prof['signoff'].splitlines()[0]!r}" + (f", and your style rules are: {', '.join(rules)}" if rules else "") + ".")
    msg = a.message or (uf.read(a.message_file) if a.message_file else "")
    if not msg:
        print("\nGive me a message to answer and I'll draft the reply in your voice: --message \"...\".")
        return True, time.time(), {"files": n, "next": f"pack try personal-twin {short(src)} --message \"the message you got\""}
    d = p.call("voice", "voice_agent.py", "drafted a reply", action="draft", message=msg, to=a.to or "")
    draft = uf.apply_style(d["draft"], prefs)
    print("\nDraft reply:\n\n" + draft + "\n")
    for x in d["answered"]:
        print(f"  from your notes ({x['from']}): {uf.apply_style(x['answer'], prefs)}")
    if d["ask_you"]:
        print("  Not in your notes, so I didn't guess: " + "; ".join(d["ask_you"]))
    out = os.path.join(out_dir("personal-twin"), "draft-reply.md")
    with open(out, "w", encoding="utf-8") as f:
        f.write(draft + "\n")
    keep = os.path.join(out_dir("personal-twin"), "drafts")
    os.makedirs(keep, exist_ok=True)
    slug = re.sub(r"[^a-z0-9]+", "-", msg.lower())[:40].strip("-") or "reply"
    kept_draft = os.path.join(keep, f"{time.strftime('%Y%m%d-%H%M%S')}-{len(os.listdir(keep)):03d}-{slug}.md")
    with open(kept_draft, "w", encoding="utf-8") as f:
        f.write(f"Draft:\n{draft}\n\nMessage:\n{msg.strip()}\n")
    asks = len(d["ask_you"])
    card = {"sentence": "I drafted a reply in your voice from your notes" + (f", and left {asks} question{'s' if asks != 1 else ''} for you." if asks else "."),
            "title": "Draft reply" + (f" to {a.to}" if a.to else ""), "preview": [l for l in draft.splitlines() if l.strip()][:5],
            "next_label": "Answer what I couldn't" if asks else "Put it in the inbox to send"}
    return True, time.time(), {**card, "answered": len(d["answered"]), "asked": d["ask_you"], "saved": [short(kept_draft), short(out)],
                               "next": "openrappter inbox", "receipt": "every sentence names the note it came from"}


def diagnose(ws, tail, failing):
    """Without a model: the assertion that failed (file:line and its code) and the line in your code it points to,
    found from the test's own words ('idempotency key') and the names in the assertion. Never a made-up fix."""
    frames = re.findall(r'File "([^"]+)", line (\d+), in (\w+)\n\s*(.+)', tail)
    test_frames = [f for f in frames if f[2].startswith("test")]
    if not test_frames:
        return []
    path, line, test, code = test_frames[-1]
    rel = next((os.path.relpath(os.path.join(d, n), ws) for d, _, ns in os.walk(ws) for n in ns
                if n == os.path.basename(path)), os.path.basename(path))
    error = next((l.strip() for l in reversed(tail.splitlines()) if re.match(r"^\s*\w+(Error|Exception)\b", l)), "AssertionError")
    out = [f"Why it fails: {test} stops at {rel}:{line}: {code.strip()}  ({error})"]
    test_words = set(re.split(r"_+", test.lower())) - {"test", "a", "an", "the", "is", "of", "on", "in", "to", "and", "across", "when", "with"}
    asserted = {w.lower() for w in re.findall(r"[A-Za-z_]\w*", code)} - {"assert", "len", "set", "list", "self", "true", "false", "none", "in", "not", "is", "and", "or"}
    stems = {w.rstrip("s") for w in test_words | {x for w in asserted for x in w.split("_")} if len(w) > 2}
    best = None
    for d, dirs, names in os.walk(ws):
        dirs[:] = [x for x in dirs if not x.startswith(".") and x not in ("__pycache__", "node_modules", ".venv", "venv")]
        for n in names:
            if not n.endswith(".py") or n.startswith("test") or n.endswith("_test.py"):
                continue
            f = os.path.join(d, n)
            try:
                lines = uf.read(f).splitlines()
            except OSError:
                continue
            loops = []
            for i, l in enumerate(lines, 1):
                st = l.strip()
                ind = len(l) - len(l.lstrip())
                loops = [(li, lind) for li, lind in loops if ind > lind]
                if re.match(r"^(for|while)\b", st):
                    loops.append((i, ind))
                    continue
                m = re.match(r"^([A-Za-z_]\w*)\s*=(?!=)\s*(.+)", st)
                if not m or st.startswith("#"):
                    continue
                around = " ".join(lines[max(0, i - 3):i + 2]).lower()
                hit = sum(1 for w in stems if w in around)
                score = hit + (2 if loops else 0)
                if hit and (best is None or score > best[0]):
                    best = (score, os.path.relpath(f, ws), i, st, loops[-1][0] if loops else None)
    if best:
        _, f, i, st, loop = best
        out.append(f"Look at {f}:{i}: {st}" + (f"  (it is set inside the loop that starts at {f}:{loop}, so it changes on every pass)" if loop else ""))
    return out


def own_dev(p, a, src):
    ws = os.path.join(p.home("builder"), "workspace")
    n = fresh_copy(src, ws)
    print(f"I copied your project ({n} files from {short(src)}) into my own workspace; your folder is not touched.")
    c = p.call("checker", "checker_agent.py", "ran your tests", workspace=ws)
    ran = c.get("ran")
    counts = f"{ran} test{'s' if ran != 1 else ''} ran, {len(c['failing'])} failing" if ran is not None else "no tests found"
    if c["verdict"] == "verified":
        print(f"\nVERIFIED: your tests pass ({counts}; I ran them myself).")
    else:
        print(f"\nNOT VERIFIED: " + (f"failing {', '.join(c['failing'])}" if c["failing"] else "the tests did not pass") + f" ({counts}).")
        print("  " + "\n  ".join((c.get("tail") or "").splitlines()[-8:]))
        why = diagnose(ws, c.get("tail") or "", c["failing"])
        for line in why:
            print(line)
        if why:
            print("I won't guess a fix without a mind: run openrappter login and I'll propose a patch you can check.")
    # Each run of this project is kept, so the next one says what got fixed and what broke.
    hist_f = os.path.join(out_dir("dev"), "test-history.json")
    try:
        with open(hist_f, encoding="utf-8") as f:
            hist = json.load(f)
    except (OSError, ValueError):
        hist = {}
    prev = hist.get(src)
    if prev:
        fixed = [t for t in prev["failing"] if t not in c["failing"]]
        broke = [t for t in c["failing"] if t not in prev["failing"]]
        if fixed:
            print(f"Fixed since last time: {', '.join(fixed)}.")
        if broke:
            print(f"Newly failing since last time: {', '.join(broke)}.")
        if not fixed and not broke:
            print(f"Same as last time ({prev['at'][:16].replace('T', ' ')}).")
    hist[src] = {"at": now_iso(), "verdict": c["verdict"], "failing": c["failing"], "ran": ran}
    with open(hist_f, "w", encoding="utf-8") as f:
        json.dump(hist, f, indent=1)
    p.call("memory", "memory_keeper_agent.py", "saved the result", action="remember", tags=["check"],
           text=f"{os.path.basename(src)}: {c['verdict']}" + (f", failing {c['failing']}" if c["failing"] else ""))
    card = {"sentence": (f"Your tests pass: {counts}, run in a copy of your project." if c["verdict"] == "verified" else
                         f"Your tests fail: {counts}, run in a copy of your project."),
            "title": f"Tests in {os.path.basename(src.rstrip(os.sep))}",
            "preview": (c["failing"][:5] or [l for l in (c.get("tail") or "").splitlines() if l.strip()][-5:]) if c["verdict"] != "verified" else [c["command"]],
            "next_label": "Run the tests again"}
    # exit code follows the verdict, so CI and git hooks stop on failing tests
    nxt_dev = f"pack try dev {short(src)}" if c["verdict"] == "verified" or not c["failing"] else "openrappter login"
    return c["verdict"] == "verified", time.time(), {**card, "verdict": c["verdict"], "failing": c["failing"], "next": nxt_dev,
                               "receipt": f"exit code {c['exit_code']} from {c['command']}"}


def own_data(p, a, src):
    files = uf.text_files(src, (".csv", ".tsv"))
    if not files:
        print(f"I found no .csv file in {short(src)}.")
        return False, time.time(), {"next": "pack try data your-file.csv"}
    lines = []
    hist_f = os.path.join(out_dir("data"), "history.json")
    try:
        with open(hist_f, encoding="utf-8") as fh:
            hist = json.load(fh)
    except (OSError, ValueError):
        hist = {}
    rows = 0
    for f in files[:10]:
        s = uf.summarize_csv(f)
        rows += s["rows"]
        print(f"{s['file']}: {s['rows']} rows, columns {', '.join(s['columns'])}.")
        key = os.path.abspath(f)
        prev = hist.get(key)
        now = {"at": now_iso(), "rows": s["rows"], "totals": {c: str(v["total"]) for c, v in s["numbers"].items()}}
        if prev:
            bits = []
            dr = s["rows"] - prev["rows"]
            if dr:
                bits.append(f"{abs(dr)} {'more' if dr > 0 else 'fewer'} rows")
            for col, v in s["numbers"].items():
                if col in prev["totals"]:
                    d = v["total"] - uf.Decimal(prev["totals"][col])
                    if d:
                        bits.append(f"{col} {'up' if d > 0 else 'down'} {abs(d):,.2f}")
            print("  Since last time: " + ("; ".join(bits) if bits else "nothing changed") + ".")
        hist[key] = now
        for col, v in s["numbers"].items():
            line = f"  {col} total: {v['total']:,.2f}" + (f" ({v['blank_or_bad']} blank or unreadable cells left out)" if v["blank_or_bad"] else "")
            print(line)
            lines.append(line)
        g = s["group"]
        if g:
            (k, v), rest = g["top"][0], g["top"][1:]
            print(f"  {g['by']} with the most {g['of']}: {k} ({v:,.2f})" + ("; then " + ", ".join(f"{a_} ({b:,.2f})" for a_, b in rest) if rest else ""))
    if a.ask:
        ans = uf.answer_csv(files[0], a.ask)
        ans["sentence"] = ans["sentence"].rstrip(".") + f" (from {os.path.basename(files[0])})."
        print(f"\n{a.ask.strip()}\n  {ans['sentence']}")
        lines.insert(0, ans["sentence"])
    p.log("chat", "calculator")
    p.book("calculator", "said", {"agent": "calculator", "said": "; ".join(lines)[:300]})
    with open(hist_f, "w", encoding="utf-8") as fh:
        json.dump(hist, fh, indent=1)
    out = os.path.join(out_dir("data"), "summary.md")
    with open(out, "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines) + "\n")
    card = {"sentence": lines[0] if a.ask else f"I added up {rows} row{'s' if rows != 1 else ''} in {len(files)} spreadsheet{'s' if len(files) != 1 else ''}; totals are exact, nothing sampled.",
            "title": "Spreadsheet totals", "preview": [l.strip() for l in lines[:5]], "next_label": "Summarize it again later"}
    return True, time.time(), {**card, "files": len(files), "saved": [short(out)], "next": f"pack try data {short(src)}",
                               "receipt": "exact totals over every row, nothing sampled"}


OWN = {"daily-ops": own_daily, "research": own_research, "personal-twin": own_twin, "dev": own_dev, "data": own_data}


RUNS = {"dev": first_dev, "research": first_research, "daily-ops": first_daily, "personal-twin": first_twin, "launch": first_launch, "company": first_company, "content": first_content, "data": first_data}


def record_run(pid, name, what, ok, saved=(), next_step="", kind="pack"):
    """One event log for every pack, hatch and skill run: the same files `openrappter --record`, `--doing`,
    `--welcome stats` and `openrappter inbox` read (~/.openrappter/record/DAY.jsonl and onboarding/log.jsonl)."""
    home = os.path.join(os.path.expanduser("~"), ".openrappter")
    now = datetime.datetime.now().astimezone()
    ev = {"time": now.strftime("%Y-%m-%dT%H:%M:%S%z")[:-2] + ":" + now.strftime("%z")[-2:], "who": name, "what": what,
          "kind": kind, "undo": "", "refs": [os.path.expanduser(x) for x in saved]}
    try:
        for d, f, line in ((os.path.join(home, "record"), now.strftime("%Y-%m-%d") + ".jsonl", ev),
                           (os.path.join(home, "onboarding"), "log.jsonl",
                            {"t": int(time.time() * 1000), "event": "pack.run", "pack": pid, "ok": bool(ok), "what": what,
                             "saved": list(saved), "next": next_step})):
            os.makedirs(d, exist_ok=True)
            with open(os.path.join(d, f), "a", encoding="utf-8") as fh:
                fh.write(json.dumps(line, ensure_ascii=False) + "\n")
    except OSError:
        pass


def source_file(root):
    return os.path.join(os.path.abspath(os.path.expanduser(root)), "packs", "source.json")


def remembered_source(p):
    for f in (p.index, source_file(p.root)):
        try:
            with open(f, encoding="utf-8") as fh:
                s = json.load(fh).get("source")
            if s and os.path.exists(s):
                return s
        except (OSError, ValueError):
            pass
    return None


class Tee(io.StringIO):
    """Prints as usual and keeps a copy, so the run's own words become the card's "How I know" receipt."""
    def __init__(self, out):
        super().__init__()
        self.out = out

    def write(self, t):
        self.out.write(t)
        return super().write(t)

    def text(self):
        return self.getvalue()


def make_card(m, detail, log, saved, nxt, ok, own, later):
    """The locked UI card: one plain sentence, a title, up to 5 preview lines, the artifact to open, the receipt
    ("How I know"), ONE next action, and whether it belongs in the inbox. No pack names or flags in the words."""
    lines = [l.strip() for l in log.splitlines() if l.strip()]
    body = [l for l in lines if not re.match(r"^(\[\d\]|Set up |Read \d|Proof:|Saved to:|Next:|\(This is)", l) and not l.startswith(m["name"])]
    sentence = detail.get("sentence") or (body[0] if own and body else
                                          "Here's what I do, shown on built-in example files; drop in your own file or folder to use yours.")
    sentence = re.sub(r"\s+", " ", sentence).strip()
    if not sentence.endswith((".", "!", "?")):
        sentence += "."
    preview = [str(x) for x in (detail.get("preview") or body[1:6])][:5]
    opened = os.path.abspath(os.path.expanduser(saved[0])) if saved else None
    rid = f"{time.strftime('%Y%m%d-%H%M%S')}-{m['id']}-{uuid.uuid4().hex[:6]}"
    rdir = os.path.join(os.path.expanduser("~"), "OpenRappter", "receipts")
    os.makedirs(rdir, exist_ok=True)
    rpath = os.path.join(rdir, rid + ".md")
    summary = detail.get("receipt") or ("worked on your files" if own else "the built-in example")
    with open(rpath, "w", encoding="utf-8") as f:
        f.write(f"# How I know\n\n{summary}\n\n```\n{log.strip()}\n```\n")
    label = detail.get("next_label") or ("Try it on your own files" if not own else "Do it again later")
    return {"sentence": sentence, "title": detail.get("title") or m["name"], "preview": preview, "open": opened,
            "receipt": {"summary": summary, "details": lines[-40:], "path": rpath, "id": rid},
            "next": {"label": label, "command": nxt}, "inbox": bool(later), "ok": bool(ok)}


def first_run(p, a, t0):
    m = p.m
    src = a.input
    p.log("pack.first_run", pack=m["id"])
    if src and m["id"] == "dev" and not any(f.endswith(".py") for f in uf.text_files(src, (".py",), limit=50)):
        src = None  # notes for the Memory Keeper, not a project: the Builder and Checker run the example
    log = Tee(sys.stdout)
    with contextlib.redirect_stdout(log):
        if src and m["id"] in OWN:
            print(f"{m['name']}, working on your files.\n")
            ok, t_wow, detail = OWN[m["id"]](p, a, src)
        elif m["id"] == "personal-twin" and (a.message or a.message_file or a.to or getattr(a, "remember", None)):
            print("To answer in your voice I need your notes or sent mail: pack try personal-twin ~/notes "
                  + ("--message-file " + a.message_file if a.message_file else f'--message "{a.message or "..."}"'))
            ok, t_wow, detail = False, time.time(), {"next": "pack try personal-twin ~/notes", "sentence": "I need your notes to write in your voice."}
        else:
            print(f"{m['name']}: {m['promise']}" + (f"\n{m['tagline']} {m['egg']}" if m.get("tagline") else ""))
            if m["id"] in OWN:
                print("(This is the built-in example. To use your own files: pack try " + m["id"] + " PATH-TO-YOUR-FILE-OR-FOLDER)")
            ok, t_wow, detail = RUNS[m["id"]](p, a)
    t_end = time.time()
    res = {"pack": m["id"], "wow": ok, "time_to_wow_s": round(t_wow - t0, 3), "total_s": round(t_end - t0, 3),
           "budget_s": m["first_run"]["budget_seconds"], "detail": detail, "rooms": p.rooms, "at": now_iso(),
           "own_files": bool(src and m["id"] in OWN)}
    a.input = src
    with open(os.path.join(p.root, "packs", m["id"] + ".first-run.json"), "w", encoding="utf-8") as f:
        json.dump(res, f, indent=1)
    saved = detail.get("saved") or []
    nxt = detail.get("next") or ("pack try " + m["id"] + " PATH-TO-YOUR-FILES" if m["id"] in OWN else "pack list")
    what = detail.get("what") or (f"ran {m['name']}" + (f" on {short(src)}" if res["own_files"] else " (example)") + ("" if ok else ", not finished"))
    if getattr(a, "later", False):
        # asked for later: point at the inbox, never at approving it now (it must still be waiting next session)
        nxt = "openrappter inbox"
        detail = {**detail, "next_label": "Open your inbox next time"}
    res["card"] = make_card(m, detail, log.text(), saved, nxt, ok, bool(src and m["id"] in OWN), getattr(a, "later", False))
    # The inbox shows a run only when it has a file to open: --later always gives it one (the result, else the receipt).
    later_refs = list(saved) or [res["card"]["receipt"]["path"]] if getattr(a, "later", False) else saved
    record_run(m["id"], m["name"], what, ok, later_refs, nxt, kind="later" if getattr(a, "later", False) else "pack")
    with open(os.path.join(p.root, "packs", m["id"] + ".first-run.json"), "w", encoding="utf-8") as f:
        json.dump(res, f, indent=1)
    print()
    if detail.get("receipt"):
        print(f"Proof: {detail['receipt']}.")
    if saved:
        print("Saved to: " + ", ".join(saved))
        # hatch prints its own structured preview; twin and daily-ops already printed the result itself
        if m["id"] not in ("company", "hatch", "personal-twin", "daily-ops"):
            peek(saved)
    if getattr(a, "later", False):
        print("It'll be waiting in your inbox next time: openrappter inbox")
    print(f"Next: {nxt}")
    return res


def main(argv=None):
    cmds = [("list", "show every pack and what it does"),
            ("try", "set a pack up and run it once: pack try daily-ops todo.txt"),
            ("install", "set a pack up without running it"),
            ("first-run", "run a pack that is already set up"),
            ("hatch", "the Company Pack on your idea: pack hatch \"A tool that ...\""),
            ("clip", "the Content Pack: a short video of your last pack run"),
            ("use", "point every pack at one file or folder: pack use ~/notes")]
    ap = argparse.ArgumentParser(
        prog="pack", formatter_class=argparse.RawDescriptionHelpFormatter,
        description="OpenRappter starter packs. Point a pack at your own file or folder: pack try daily-ops todo.txt",
        epilog="commands:\n" + "\n".join(f"  {c:10} {d}" for c, d in cmds) +
               "\n\npacks: " + ", ".join(PACKS) +
               "\n\nYour file or folder goes after the pack name (or --import), never in --root.")
    ap.add_argument("cmd", choices=[c for c, _ in cmds], metavar="command", help="what to do (listed below)")
    ap.add_argument("pack", nargs="?", help="which pack: " + ", ".join(PACKS))
    ap.add_argument("rest", nargs="*", help="your file or folder (or, for hatch, your idea)")
    ap.add_argument("--root", default=os.path.join("~", ".openrappter", "synapse"), metavar="DIR",
                    help="where OpenRappter keeps its own pack state (default ~/.openrappter/synapse); not your project")
    ap.add_argument("--import", dest="imp", help="your file or folder (same as giving it after the pack name)")
    ap.add_argument("--date", help="day 1 for Daily Ops, launch date for Launch (YYYY-MM-DD)")
    ap.add_argument("--readme", help="Launch Pack: your project's README")
    ap.add_argument("--claims", help="Research and Launch: a file of claims to check, one per line")
    ap.add_argument("--ask", help="Research: a question to answer from your files")
    ap.add_argument("--message", help="Personal Twin: the message you got, to draft a reply to")
    ap.add_argument("--message-file", dest="message_file", help="Personal Twin: a file with the message you got")
    ap.add_argument("--to", help="Personal Twin: who the reply is for")
    ap.add_argument("--remember", action="append", metavar="FACT", help="Personal Twin: a fact to keep for every later reply (repeat for more)")
    ap.add_argument("--done", action="append", metavar="TASK", help="Daily Ops: a task you finished (repeat for more); remembered for later runs")
    ap.add_argument("--pitch", help="Company Pack: your idea in one sentence")
    ap.add_argument("--source", help="Content Pack: which pack's last run to clip (default: the newest)")
    ap.add_argument("--audio", action="store_true", help="Content Pack: also record each line with the system voice")
    ap.add_argument("--later", action="store_true", help="put the result in the inbox to look at later")
    ap.add_argument("--json", action="store_true", help="print the result as JSON instead of sentences")
    a = ap.parse_intermixed_args(argv)  # `pack hatch --import spec.md my idea in words` works too
    t0 = time.time()
    if a.cmd == "hatch":  # pack.py hatch your idea in one sentence = try the Company Pack with that pitch
        a.cmd, a.pitch, a.pack, a.rest = "try", a.pitch or " ".join([a.pack or ""] + a.rest).strip(), "company", []
    if a.cmd == "clip":  # pack.py clip [PACK] = the Content Pack on your last pack run (or PACK's)
        a.cmd, a.source, a.pack = "try", a.source or a.pack, "content"
    if a.cmd == "list":
        for pid in PACKS:
            m = manifest(pid)
            print(f"{pid:14} {m['name']}: {m['promise']}")
        print("\nNext: pack try daily-ops todo.txt   (any pack, pointed at your own file or folder)")
        return 0
    if a.cmd == "use":
        path = a.pack or (a.rest[0] if a.rest else a.imp)
        if not path or not os.path.exists(os.path.expanduser(path)):
            print(f"I can't find {path!r}. Give me a file or folder: pack use ~/Documents/notes")
            return 2
        f = source_file(a.root)
        os.makedirs(os.path.dirname(f), exist_ok=True)
        with open(f, "w", encoding="utf-8") as fh:
            json.dump({"source": os.path.abspath(os.path.expanduser(path))}, fh)
        print(f"Every pack will now work on {short(path)}.\nNext: pack try daily-ops   (or research, personal-twin, dev, data)")
        return 0
    if not a.pack:
        ap.error("which pack? (pack list shows them)")
    if a.pack not in PACKS and os.path.exists(os.path.expanduser(a.pack)):
        ap.error(f"put the pack name first: pack {a.cmd} daily-ops {a.pack}")
    given = a.imp or (a.rest[0] if a.rest else None)
    root = os.path.expanduser(a.root)
    if (not given and a.root != ap.get_default("root") and os.path.isdir(root)
            and not any(os.path.exists(os.path.join(root, d)) for d in ("homes", "packs", "synapse"))
            and any(not n.startswith(".") for n in os.listdir(root))):
        # `--root proj` on a folder of the person's own files: they mean "work on proj", so read it and keep our
        # state out of it.
        given, a.root = a.root, ap.get_default("root")
        print(f"{short(given)} looks like your own folder, so I'll work on it and keep my files out of it.", file=sys.stderr)
    if given and not os.path.exists(os.path.expanduser(given)):
        print(f"I can't find {given!r}. Check the name and try again.")
        return 2
    p = Pack(a.root, a.pack)
    buf = io.StringIO() if a.json else None
    with contextlib.redirect_stdout(buf) if buf else contextlib.nullcontext():
        if a.cmd in ("install", "try") or (not p.rooms and (given or a.readme or a.claims)):
            p.install()
            print(f"Set up {p.m['name']} ({len(p.rooms)} helpers: {', '.join(r['title'] for r in p.m['rooms'])}).")
            if given:
                given = os.path.abspath(os.path.expanduser(given))
                if a.imp or p.m["id"] not in OWN:
                    r = p.import_notes(given)
                    print(f"Read {r['copied']} files from {short(given)}.")
                with open(p.index, encoding="utf-8") as fh:
                    idx = json.load(fh)
                if p.m["id"] == "dev" and not any(f.endswith(".py") for f in uf.text_files(given, (".py",), limit=50)):
                    print("Kept as notes for the Memory Keeper; your project to test stays "
                          + (short(idx["source"]) if idx.get("source") else "the one you point me at next") + ".")
                else:
                    idx["source"] = given
                with open(p.index, "w", encoding="utf-8") as fh:
                    json.dump(idx, fh, indent=1)
        elif not p.rooms:
            print(f"{p.m['name']} is not set up yet.\nNext: pack try {a.pack}" + (f" {given}" if given else ""))
            return 1
        a.input = os.path.abspath(os.path.expanduser(given)) if given else (
            None if a.pack == "launch" and a.readme else remembered_source(p))  # a new README means new evidence only
        if a.cmd == "install":
            print(f"Next: pack first-run {a.pack}")
            return 0
        res = first_run(p, a, t0)
    if buf is not None:
        print(json.dumps(res, indent=1, ensure_ascii=False, default=str))
    return 0 if res["wow"] else 1


if __name__ == "__main__":
    sys.exit(main())
