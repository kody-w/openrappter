#!/usr/bin/env python3
"""The front desk: say what you want in plain words, and a chief of staff picks the pack, runs it on your file and
gives back one plain summary with a receipt (proof of what ran).

  front_desk.py "plan my week from todo.md"          run it now
  front_desk.py later "fact-check draft.md against sources/"   queue it on this computer; the result lands in the inbox
  front_desk.py --run-later ID                        (the background worker for one queued job)

Routing is deterministic first (the files you name, their types, keywords). Only a request the rules can't place is
sent to the model slot, and its answer is used only if it passes the schema check. The model slot is a command in
OPENRAPPTER_ROUTER_CMD that reads the prompt on stdin and prints JSON; OPENRAPPTER_ROUTER_MODEL names the model and
must be one of ROUTER_MODELS. With no command set, an unclear request is answered with a question, never a guess.

Receipts go to ~/.openrappter/receipts/<id>.json. Standard library only.
"""
import contextlib
import glob
import shutil
import datetime
import hashlib
import io
import json
import os
import re
import shlex
import subprocess
import sys
import time
import types
import uuid

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import pack as packlib  # noqa: E402
import inbox_adapter  # noqa: E402

ROUTER_MODELS = ("claude-opus-5.5", "gemini-4-neon")
ROUTABLE = ("daily-ops", "research", "personal-twin", "data", "dev", "launch", "company")
PLAIN = {"daily-ops": "your planner", "research": "your fact checker", "personal-twin": "your reply writer",
         "data": "your data checker", "dev": "your code checker", "launch": "your launch planner",
         "company": "your company builder"}

FILE_RE = re.compile(r"""(?:"([^"]+)"|'([^']+)'|(\S+))""")
KW = {
    "daily-ops": r"\b(plan|planning|plan tomorrow|todos?|to-dos?|to do|tasks?|week|day|agenda|prioriti[sz]e|triage|inbox|what should i do|errands?|"
                 r"on my plate|emails?|chores|needs me|catch me up|sort out)\b",
    "research": r"\b(fact[- ]?check|verify|double[- ]check|check (the |my )?(claims|facts)|sources?|cite|citations?|research|true)\b",
    "personal-twin": r"\b(reply|respond|answer (this|the|my) (message|email|text|client)|answer (?=\S+\.(txt|md|eml)\b)|write back|in my voice|draft a reply|get back to|"
                     r"draft (the |an? |my )?([\w'-]+[ -])?(email|message|text|note))\b",
    "data": r"\b(total|sum|average|mean|how many|count|max(imum)?|min(imum)?|revenue|rows?|spreadsheet|csv)\b",
    "dev": r"\b(tests?|bug|broken|does my code|code work|build|ci|pytest|repo|fix)\b",
    "launch": r"\b(launch|announce|show hn|product hunt|release post|go to market|marketing)\b",
    "company": r"\b(hatch|startup|turn (my|this) idea|business idea|company from|start a company|idea into)\b",
}


def now_iso():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def home_dir():
    return os.path.join(os.path.expanduser("~"), ".openrappter")


def sha(path):
    h = hashlib.sha256()
    if os.path.isdir(path):
        for d, _, ns in sorted(os.walk(path)):
            for n in sorted(ns):
                h.update(n.encode())
                with open(os.path.join(d, n), "rb") as f:
                    h.update(f.read())
    else:
        with open(path, "rb") as f:
            h.update(f.read())
    return h.hexdigest()


# ---------- routing ----------

def mentioned_paths(request, cwd):
    """Files and folders the request names that exist, in the order named."""
    files, dirs = [], []
    for m in FILE_RE.finditer(request):
        tok = (m[1] or m[2] or m[3]).rstrip(".,;:!?)").lstrip("(")
        if not tok or tok.startswith("-"):
            continue
        p = os.path.abspath(os.path.join(cwd, os.path.expanduser(tok)))
        if os.path.isfile(p) and p not in files:
            files.append(p)
        elif os.path.isdir(p) and p not in dirs and tok not in (".", "..", "~") and ("/" in tok or os.path.dirname(p) == cwd):
            dirs.append(p)
    return files, dirs


def ext(p):
    return os.path.splitext(p)[1].lower()


ASK_ABOUT = re.compile(r"\b(summari[sz]e|summary|tl;?dr|what (does|do|did) .{0,40}\bsays?\b|what'?s in|tell me about|anything about|find .{0,30}\b(in|from)\b)\b|\?\s*$")


def route_rules(request, cwd):
    """(pack, args) or (None, why). Deterministic: the files named and their types first, then keywords."""
    low = request.lower()
    files, dirs = mentioned_paths(request, cwd)
    hits = {k: bool(re.search(v, low)) for k, v in KW.items()}
    csvs = [f for f in files if ext(f) in (".csv", ".tsv")]
    texts = [f for f in files if ext(f) in (".md", ".markdown", ".txt", ".json", ".eml")]
    readmes = [f for f in files if os.path.basename(f).lower().startswith("readme")]
    if csvs:
        return "data", {"csv": csvs[0], "question": request}
    if hits["company"] and not files:
        pitch = re.sub(r"^.*?\b(hatch|idea|startup)\b[:\s-]*", "", request, flags=re.I).strip(" :\"'") or request
        return "company", {"pitch": pitch}
    if readmes and hits["launch"]:
        return "launch", {"readme": readmes[0]}
    if hits["personal-twin"] and texts:
        notes_files = source_files(request, cwd)
        msg = next((f for f in texts if f not in notes_files), texts[0])
        notes = dirs[0] if dirs else (notes_files[0] if notes_files else None)
        return "personal-twin", {"message": msg, "notes": notes}
    if hits["research"] or re.search(r"\bclaims?\b", low):
        srcs = source_files(request, cwd)
        inline = inline_claims(request)
        drafts = [f for f in texts if f not in srcs]
        if (drafts or inline) and (srcs or dirs or drafts):
            return "research", {"draft": drafts[0] if drafts and not inline else None, "claims": inline or None,
                                "sources": dirs[0] if dirs else None, "source_files": srcs}
    if hits["dev"] and dirs and not texts:
        return "dev", {"workspace": dirs[0], "fix": bool(re.search(r"\b(fix|repair|patch|make (it|them) pass)\b", low))}
    if (texts or dirs) and ASK_ABOUT.search(low) and not hits["daily-ops"]:
        topic = re.sub(r"\S*[/.]\S*\.(md|markdown|txt|json|eml)\b|\S+/(?=\s|$)", " ", request, flags=re.I)
        topic = re.sub(r"\b(summari[sz]e|summary of|tl;?dr|what (does|do|did)|say|says|tell me|about|in|from|of|my|the|notes?|files?|folder)\b", " ", topic, flags=re.I)
        topic = re.sub(r"\s+", " ", topic).strip(" ?.,:")
        return "research", {"question": topic or request, "source_files": texts, "sources": dirs[0] if dirs and not texts else None}
    if re.search(r"\b(summari[sz]e|summary|study plan|outline|tl;?dr)\b", low):
        return None, ("I can't summarize or write a study plan without a model to think with (sign in with: openrappter login). "
                      "Want me to fact-check it against your sources instead? Say: fact-check notes.md against sources/")
    if hits["daily-ops"] and texts:
        return "daily-ops", {"tasks": texts[0], "week": bool(re.search(r"\bweek\b", low)), "start": start_day(low)}
    if hits["launch"] and texts:
        return "launch", {"readme": texts[0]}
    return guess_from_folder(request, low, hits, files, dirs, cwd)


def start_day(low):
    """'plan tomorrow', 'plan my week starting Monday 2026-12-21': the first day to plan, or None for today."""
    today = datetime.date.today()
    d = re.search(r"\b(?:starting|from|on|for)\s+(?:\w+day\s+)?(\d{4}-\d{2}-\d{2})\b", low)
    if d:
        return datetime.date.fromisoformat(d[1])
    if re.search(r"\btomorrow\b", low):
        return today + datetime.timedelta(days=1)
    w = re.search(r"\b(?:starting|on|for|plan(?:\s+my)?|schedule)\s+(?:next\s+|this\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b", low)
    return next_weekday(w[1], today) if w else None


TASKY = re.compile(r"(todo|to-do|tasks?|inbox|errands?|today|plate|notes|list|week|chores|emails)", re.I)
TEXT_EXT = (".md", ".markdown", ".txt", ".json")


def here(cwd, ok):
    try:
        return sorted(os.path.join(cwd, n) for n in os.listdir(cwd) if not n.startswith(".") and ok(n))
    except OSError:
        return []


def one_or_ask(found, what, example):
    if len(found) == 1:
        return found[0], None
    if found:
        names = ", ".join(os.path.basename(f) for f in found[:6])
        return None, f"Which file has {what}: {names}? Say it like: {example.format(os.path.basename(found[0]))}"
    return None, f"Which file has {what}? Point me at it, like: {example.format('todo.md')}"


def guess_from_folder(request, low, hits, files, dirs, cwd):
    """Nothing named, but the words are clear: take the one file here that fits, or ask one clear question."""
    if hits["personal-twin"]:
        who = re.search(r"\b(?:reply to|respond to|write back to|get back to|answer|email to|message to|text to)\s+([A-Z][\w'-]*)", request) \
            or re.search(r"\bdraft (?:the |an? |my )?([\w'-]+)[ -](?:email|reply|message|text)\b", request, re.I)
        name = who[1] if who else None
        if name:
            def from_them(f):
                try:
                    head = open(f, encoding="utf-8", errors="replace").read(2000)
                except OSError:
                    return False
                return name.lower() in os.path.basename(f).lower() or re.search(rf"^\s*from:\s*{re.escape(name)}\b", head, re.I | re.M)
            found = [f for f in here(cwd, lambda n: n.lower().endswith(TEXT_EXT + (".eml",))) if from_them(f)]
            f, q = one_or_ask(found, f"{name}'s message", "draft a reply to {}")
            if f:
                return "personal-twin", {"message": f, "notes": dirs[0] if dirs else None}
            return None, q if found else (f"Where is {name}'s message? Save it in a file here (like {name.lower()}.txt) "
                                          f"and say: draft a reply to {name.lower()}.txt")
        return None, "Which message should I answer? Point me at it, like: draft a reply to message.txt"
    if hits["data"] and not hits["daily-ops"]:
        f, q = one_or_ask(here(cwd, lambda n: n.lower().endswith((".csv", ".tsv"))), "your numbers", "what is the total amount in {}")
        return ("data", {"csv": f, "question": request}) if f else (None, q)
    if hits["dev"] and not texts_named(files):
        return None, "Which folder has the code? Point me at it, like: run the tests in myapp/"
    if hits["research"]:
        return None, "Which draft should I check, and against which notes? Like: fact-check draft.md against sources/"
    if hits["daily-ops"]:
        f, q = one_or_ask(here(cwd, lambda n: n.lower().endswith(TEXT_EXT) and TASKY.search(n)), "your tasks", "plan my week from {}")
        if f:
            return "daily-ops", {"tasks": f, "week": bool(re.search(r"\bweek\b", low)), "start": start_day(low)}
        return None, q
    return None, None


def texts_named(files):
    return [f for f in files if ext(f) in TEXT_EXT]


def source_files(request, cwd):
    """Files named after 'against', 'using', 'with' or 'from': those are the sources, not the draft."""
    m = re.search(r"\b(against|using|with|from|in light of|compared? to)\b(.*)$", request, re.I)
    if not m:
        return []
    files, _ = mentioned_paths(m[2], cwd)
    return files


def inline_claims(request):
    """'... : 1) claim one 2) claim two 3) claim three' -> the claims, as written."""
    parts = re.split(r"(?:^|\s)\(?\d{1,2}[).]\s+", request)
    claims = [c.strip(" ;,") for c in parts[1:] if len(c.split()) >= 3]
    return claims if len(claims) >= 1 and len(parts) > 2 or len(claims) >= 2 else []


def check_model_answer(ans, cwd):
    """The model's routing is used only if it is exactly this shape and every path it names exists."""
    if not isinstance(ans, dict) or set(ans) - {"pack", "file", "folder", "question"}:
        return None
    if ans.get("pack") not in ROUTABLE:
        return None
    for k in ("file", "folder", "question"):
        if ans.get(k) is not None and not isinstance(ans[k], str):
            return None
    f = os.path.abspath(os.path.join(cwd, ans["file"])) if ans.get("file") else None
    d = os.path.abspath(os.path.join(cwd, ans["folder"])) if ans.get("folder") else None
    if (f and not os.path.isfile(f)) or (d and not os.path.isdir(d)):
        return None
    pk, q = ans["pack"], ans.get("question") or ""
    if pk == "data" and f:
        return pk, {"csv": f, "question": q}
    if pk == "company":
        return pk, {"pitch": q} if q else None
    if pk == "launch" and f:
        return pk, {"readme": f}
    if pk == "personal-twin" and f:
        return pk, {"message": f, "notes": d}
    if pk == "research" and f:
        return pk, {"draft": f, "sources": d}
    if pk == "dev" and d:
        return pk, {"workspace": d}
    if pk == "daily-ops" and f:
        return pk, {"tasks": f, "week": "week" in q.lower()}
    return None


def route_model(request, cwd):
    cmd = os.environ.get("OPENRAPPTER_ROUTER_CMD", "").strip()
    model = os.environ.get("OPENRAPPTER_ROUTER_MODEL", ROUTER_MODELS[0])
    if not cmd or model not in ROUTER_MODELS:
        return None
    listing = sorted(os.listdir(cwd))[:50]
    prompt = (f"Route this request to one pack. Packs: {', '.join(ROUTABLE)}. Files here: {listing}.\n"
              f"Request: {request}\nReply with only JSON: {{\"pack\": ..., \"file\": path or null, "
              f"\"folder\": path or null, \"question\": string or null}}")
    try:
        p = subprocess.run(shlex.split(cmd) + ["--model", model], input=prompt, capture_output=True, text=True, timeout=60, cwd=cwd)
        ans = json.loads(p.stdout.strip())
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return None
    got = check_model_answer(ans, cwd)
    return (got[0], got[1], model) if got else None


def route(request, cwd):
    """(pack, args, by) to run, or (None, question, None) to ask one clear question."""
    pk, args = route_rules(request, cwd)
    if pk:
        return pk, args, "rules"
    m = route_model(request, cwd)
    if m:
        return m[0], m[1], "model:" + m[2]
    return None, args, None


# ---------- running ----------

class Run:
    """One pack run, with every agent call kept for the receipt."""

    def __init__(self, pid, root):
        self.p = packlib.Pack(root, pid).installed()
        self.steps, self.extra = [], {}
        orig = self.p.call

        def call(role, agent_file, say, **kw):
            out = orig(role, agent_file, say, **kw)
            self.steps.append({"room": role, "agent": agent_file[:-3], "action": kw.get("action", ""), "said": say,
                               "out_sha256": hashlib.sha256(json.dumps(out, sort_keys=True, default=str).encode()).hexdigest()})
            return out
        self.p.call = call


def week_days(start, n=5):
    d, out = start, []
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d)
        d += datetime.timedelta(days=1)
    return out


def due_reminders(upto):
    """Reminders kept with --say that are due by `upto`. The format is "X (due 2026-12-13)"; older lines
    "tomorrow: X" (due the day after the notebook was last saved) and "to do: X" (today) are read too."""
    out = []
    for f in glob.glob(os.path.join(home_dir(), "memory", "*.txt")):
        try:
            lines = open(f, encoding="utf-8").read().splitlines()
            saved = datetime.date.fromtimestamp(os.path.getmtime(f))
        except OSError:
            continue
        for l in lines:
            m = re.match(r"^(.+?)\s*\(due (\d{4}-\d{2}-\d{2})\)\s*$", l.strip())
            old = re.match(r"^\s*(tomorrow|to do|todo)\s*:\s*(.+?)\s*$", l, re.I)
            if m:
                text, due = m[1], m[2]
            elif old:
                text = old[2].rstrip(".")
                due = (saved + datetime.timedelta(days=1 if old[1].lower() == "tomorrow" else 0)).isoformat()
            else:
                continue
            if due <= upto:
                out.append({"subject": text, "due": due, "from": "your reminder"})
    return out


WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]


def next_weekday(name, today):
    n = next(i for i, w in enumerate(WEEKDAYS) if w.startswith(name.lower()[:3]))
    return today + datetime.timedelta(days=(n - today.weekday()) % 7 or 7)


def task_line(line, today):
    """One line of a to-do file as written: '- [ ] pay electric bill 2026-12-18 !' -> subject, due date, urgent."""
    m = re.match(r"^\s*(?:[-*+]|\d+[.)])?\s*(\[([ xX])\]\s*)?(.*\S)\s*$", line)
    if not m or line.lstrip().startswith("#"):
        return None
    if m[2] and m[2] in "xX":
        return {"done": True, "subject": m[3]}
    text, due = m[3], ""
    d = re.search(r"\(?\bdue[: ]+(\d{4}-\d{2}-\d{2})\)?|\b(\d{4}-\d{2}-\d{2})\b", text)
    if d:
        due, text = d[1] or d[2], (text[:d.start()] + text[d.end():])
    else:
        w = re.search(r"\b(today|tonight|tomorrow|mon(day)?|tue(sday)?|wed(nesday)?|thu(rsday)?|fri(day)?|sat(urday)?|sun(day)?)\b\s*(!*)\s*$", text, re.I)
        if w:
            word = w[1].lower()
            due = (today if word in ("today", "tonight") else today + datetime.timedelta(days=1) if word == "tomorrow"
                   else next_weekday(word, today)).isoformat()
            text = text[:w.start()] + (w[9] or "")
    bangs = len(re.findall(r"!", text))
    text = re.sub(r"\s*!+\s*", " ", text).strip(" -:")
    return {"subject": text, "due": due, "body": "urgent" if bangs else ""}


def task_items(path, today=None):
    """The list as the triage reads it: every line one item, done lines ([x]) left out, dates and '!' understood."""
    today = today or datetime.date.today()
    text = open(path, encoding="utf-8", errors="replace").read()
    if path.lower().endswith(".json"):
        return path
    items = [t for t in (task_line(l, today) for l in text.splitlines() if l.strip()) if t and not t.get("done")]
    return json.dumps(items)


def done_subjects(path, today):
    """Lines the person has ticked ([x]) in their list, so a plan never carries them over again."""
    if path.lower().endswith(".json"):
        return set()
    lines = open(path, encoding="utf-8", errors="replace").read().splitlines()
    return {t["subject"].lower() for t in (task_line(l, today) for l in lines if l.strip()) if t and t.get("done")}


def run_daily(r, a):
    today = a.get("start") or datetime.date.today()
    inbox = task_items(a["tasks"], today)
    extra = due_reminders((today + datetime.timedelta(days=6 if a.get("week") else 0)).isoformat())
    if extra:
        if os.path.isfile(inbox):
            t0 = r.p.call("triage", "triage_agent.py", "read your list", inbox=inbox, today=today.isoformat())
            items = [{"subject": i["text"], "due": i.get("due", "")} for b in ("now", "today", "later", "skip") for i in t0["buckets"][b]]
        else:
            items = json.loads(inbox)
        inbox = json.dumps(items + extra)
    t = r.p.call("triage", "triage_agent.py", "sorted your list", inbox=inbox, today=today.isoformat())
    if t.get("error"):
        raise ValueError(t["error"])
    total = sum(t["counts"][k] for k in ("now", "today", "later"))
    name = os.path.basename(a["tasks"])
    if a.get("week"):
        pl = r.p.call("planner", "planner_agent.py", "planned the week", action="plan", date=today.isoformat(), triaged=t, capacity=max(total, 1))
        items = pl["plan"]
        days = week_days(today)
        by_day = {d: [] for d in days}
        loose = []
        for x in items:
            due = x.get("due") or ""
            day = next((d for d in days if d.isoformat() == due), None) or (days[0] if due and due < days[0].isoformat() else None)
            (by_day[day] if day else loose).append(x)
        per = max(1, -(-len(items) // len(days)))
        for x in loose:  # the rest fill the least busy days, most urgent first
            target = next((d for d in days if len(by_day[d]) < per), min(days, key=lambda d: len(by_day[d])))
            by_day[target].append(x)
        lines = [f"Here is your week from {name} ({len(items)} thing{'' if len(items) == 1 else 's'}, most urgent first):"]
        for d in days:
            if by_day[d]:
                lines.append(f"  {d.strftime('%A')}: " + "; ".join(x["text"] for x in by_day[d]))
    else:
        pl = r.p.call("planner", "planner_agent.py", "planned today", action="plan", date=today.isoformat(), triaged=t, capacity=5)
        ticked = done_subjects(a["tasks"], today)
        pl["plan"] = [x for x in pl["plan"] if x["text"].lower() not in ticked]
        when = "today" if today == datetime.date.today() else today.strftime("%A %-d %B")
        lines = [f"Here is the plan for {when} from {name}:"] + [f"  - {x['text']} ({x['why']})" for x in pl["plan"]]
        if pl["overflow"]:
            lines.append(f"  {len(pl['overflow'])} more can wait.")
    n = t["counts"]["skip"]
    if n:
        lines.append(f"I left out {n} {'thing that needs' if n == 1 else 'things that need'} nothing from you: "
                     + "; ".join(x["text"] for x in t["buckets"]["skip"]) + ".")
    return lines, [a["tasks"]]


def run_research(r, a):
    files = a.get("source_files") or []
    src = a.get("sources")
    if files:
        # Only the named files are the sources: copied as they are into the checker's own folder for this run.
        src = os.path.join(r.p.home("checker"), "sources-named", hashlib.sha256("|".join(files).encode()).hexdigest()[:10])
        shutil.rmtree(src, ignore_errors=True)
        os.makedirs(src)
        for f in files:
            dst = os.path.join(src, os.path.basename(f) if f.lower().endswith((".md", ".txt")) else os.path.basename(f) + ".txt")
            shutil.copyfile(f, dst)
    base = os.path.dirname(a["draft"]) if a.get("draft") else os.getcwd()
    src = src or next((os.path.join(base, n) for n in ("sources", "notes", "src") if os.path.isdir(os.path.join(base, n))), None)
    name = os.path.basename(a["draft"]) if a.get("draft") else "your claims"
    used = ([a["draft"]] if a.get("draft") else []) + files
    if a.get("question") and src:
        hits = r.p.call("researcher", "researcher_agent.py", "found passages", action="collect", question=a["question"], sources=src)
        hits = hits.get("passages") or []
        where = ", ".join(os.path.basename(f) for f in files) or os.path.basename(src.rstrip("/"))
        if not hits:
            return [f"Nothing in {where} mentions {a['question']}."], files or [src]
        return ([f"What {where} says about {a['question']} ({len(hits)} passage{'s' if len(hits) != 1 else ''}, quoted as written):"]
                + [f"  - {h['text']} ({h['cite']})" for h in hits]), files or [src]
    if not src:
        return [f"I can check {name}, but which files are the sources? Say it like: against notes/ or against budget.txt"], used
    if a.get("claims"):
        claims = a["claims"]
    else:
        draft = open(a["draft"], encoding="utf-8").read()
        claims = r.p.call("researcher", "researcher_agent.py", "split your draft into claims", action="claims", draft=draft)["claims"]
    c = r.p.call("checker", "fact_checker_agent.py", "checked your claims", claims=claims, sources=src)
    r.p.call("summarizer", "summarizer_agent.py", "wrote the summary", checked=c, title=name)
    tl = c["tally"]
    against = ", ".join(os.path.basename(f) for f in files) or os.path.basename(src.rstrip('/'))
    lines = [f"I checked {len(claims)} claims in {name} against {against}: "
             f"{tl.get('verified', 0)} verified, {tl.get('contradicted', 0)} contradicted, {tl.get('unsupported', 0)} not in your sources."]
    for x in c["results"]:
        if x["status"] == "verified":
            lines.append(f"  OK      {x['claim']} ({x['cite']})")
        else:
            lines.append(f"  CHECK   {x['claim']} ({x['why']})")
    return lines, used + ([] if files else [src])


def run_twin(r, a):
    notes = a.get("notes") or next((os.path.join(os.path.dirname(a["message"]), n) for n in ("notes",)
                                    if os.path.isdir(os.path.join(os.path.dirname(a["message"]), n))), None)
    used = [a["message"]]
    if notes:
        r.p.call("voice", "voice_agent.py", "learned your voice", action="learn", path=notes)
        used.append(notes)
    elif not os.path.isfile(os.path.join(r.p.home("voice"), "memory", "voice.json")):
        empty = os.path.join(r.p.home("voice"), "notes")
        os.makedirs(empty, exist_ok=True)
        r.p.call("voice", "voice_agent.py", "has no notes of yours yet", action="learn", path=empty)
    msg = open(a["message"], encoding="utf-8").read()
    sender = re.search(r"^\s*from:\s*(\w+)", msg, re.M | re.I) or re.search(r"^\s*[-\u2014]+\s*(\w+)\s*$", msg, re.M)
    to = sender[1] if sender else ""
    d = r.p.call("voice", "voice_agent.py", "drafted a reply", action="draft", message=msg, to=to)
    lines = [f"I drafted a reply to {os.path.basename(a['message'])}" + (" in your voice" if notes else "") + ". It is waiting for you to approve:", ""]
    lines += ["  " + l for l in d["draft"].splitlines()]
    if d.get("error"):
        raise ValueError(d["error"])
    if not notes:
        lines.append("(Tip: name a folder of your notes or past messages and I'll write it in your voice.)")
    if d.get("ask_you"):
        lines += ["", "Your notes don't say, so I didn't guess: " + "; ".join(d["ask_you"])]
    return lines, used


AGG = [("average", r"\b(average|mean|avg)\b"), ("count", r"\b(how many|count|number of)\b"),
       ("max", r"\b(max(imum)?|largest|biggest|highest)\b"), ("min", r"\b(min(imum)?|smallest|lowest)\b"),
       ("sum", r"\b(total|sum|revenue|add up|how much|sell|sold|sales|spent|spend|earn(ed)?)\b")]
MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]


def data_query(question, header, numeric=None):
    low = question.lower()
    agg = next((n for n, rx in AGG if re.search(rx, low)), "count")
    norm = {h: re.sub(r"[_\-]+", " ", h.lower()) for h in header}
    numeric = [h for h in header if h in numeric] if numeric is not None else header
    named = lambda h: re.search(rf"\b{re.escape(norm[h])}s?\b", low) or re.search(rf"\b{re.escape(h.lower())}\b", low)
    col = next((h for h in numeric if named(h)), None) if agg != "count" else next((h for h in header if named(h)), None)
    if not col and agg != "count":
        col = next((h for h in numeric if re.search(r"amount|total|price|revenue|usd|value|cost|spen[dt]|paid", h, re.I)), None) \
            or next((h for h in numeric if not re.fullmatch(r"(?i)\w*id|#|no|num(ber)?", h)), None)
    where = ""
    label = []
    for h in header:
        m = re.search(rf"\b(\w+)\s+{re.escape(norm[h])}s?\b|\b{re.escape(norm[h])}\s*(?:is|=)\s*(\w+)", low)
        if h != col and m:
            v = m[2] or m[1]
            if v not in ("the", "a", "of", "what", "total", "average", "each", "all", "per", "my"):
                where = f" and r[{h!r}].strip().lower() == {v!r}"
                label = [f"{h} {v}"]
    mo = re.search(r"\b(" + "|".join(MONTHS) + r")\b(?:\s+(\d{4}))?", low)
    date_col = next((h for h in header if re.search(r"date|day|time|when", h, re.I)), None)
    if mo and date_col:
        m = MONTHS.index(mo[1]) + 1
        prefix = f"{mo[2]}-{m:02d}" if mo[2] else f"-{m:02d}-"
        where += f" and {prefix!r} in r[{date_col!r}][:10]" if not mo[2] else f" and r[{date_col!r}].startswith({prefix!r})"
        label.insert(0, (mo[1].capitalize() + " " + (mo[2] or "")).strip())
    filt = f"[r for r in rows if r.get({col!r}, '').strip() != ''{where}]" if col else f"[r for r in rows if True{where}]"
    if agg == "count":
        body = f"    return {{'count': len({filt}), 'rows_used': len({filt})}}"
    else:
        fn = {"sum": "sum(vals)", "average": "(sum(vals) / len(vals)) if vals else 0", "max": "max(vals)", "min": "min(vals)"}[agg]
        body = (f"    vals = [Decimal(re.sub(r'[^0-9.\\-]', '', r[{col!r}]) or '0') for r in {filt}]\n"
                f"    return {{{agg!r}: str({fn}), 'column': {col!r}, 'rows_used': len(vals)}}")
    return "import re\nfrom decimal import Decimal\n\n\ndef answer(rows):\n" + body + "\n", agg, col, ", ".join(label)


def run_data(r, a):
    import csv
    with open(a["csv"], newline="", encoding="utf-8") as f:
        rows = csv.reader(f)
        header = next(rows, [])
        sample = [r for _, r in zip(range(50), rows)]
    num = lambda v: re.fullmatch(r"\s*[-$€£]?\s*-?[\d,]*\.?\d+\s*", v or "") is not None
    numeric = {h for i, h in enumerate(header) if sample and all(num(r[i]) for r in sample if i < len(r) and r[i].strip())}
    code, agg, col, label = data_query(a["question"], header, numeric)
    out = r.p.call("calculator", "calculator_agent.py", "ran the query", code=code, csv_path=a["csv"])
    name = os.path.basename(a["csv"])
    if out.get("error"):
        return [f"I couldn't work that out from {name}: {out['error']}"], [a["csv"]]
    ans = out["answer"]
    word = {"sum": "total", "average": "average", "max": "largest", "min": "smallest"}.get(agg)
    what = f"the {word} {col}" if col and agg != "count" else "the number of rows"
    val = ans.get(agg, ans.get("count"))
    r.extra["query"] = code
    if label:
        return [f"From {name}, {label}: {ans.get('rows_used')} of {out.get('rows')} rows, {what} is {val} "
                f"(only rows matching {label} were used; the query is in the receipt)."], [a["csv"]]
    return [f"From {name}: {what} is {val} (worked out exactly on all {out.get('rows')} rows; the query is in the receipt)."], [a["csv"]]


def run_dev(r, a):
    c = r.p.call("checker", "checker_agent.py", "ran your tests", workspace=a["workspace"])
    name = os.path.basename(a["workspace"].rstrip("/"))
    if a.get("fix"):
        head = (f"I did not change any code in {name}: fixing code needs a model to think with (sign in with: openrappter login). "
                "What I can do here is run your tests and say what fails.")
        verdict = "they pass" if c.get("verdict") == "verified" else "they do NOT pass" + (f" (failing: {', '.join(c.get('failing') or [])})" if c.get("failing") else "")
        return [head, f"I ran the tests in {name} myself: {verdict}."], [a["workspace"]]
    if c.get("verdict") == "verified":
        return [f"I ran the tests in {name} myself: they pass."], [a["workspace"]]
    fails = c.get("failing") or []
    return [f"I ran the tests in {name} myself: they do NOT pass." + (f" Failing: {', '.join(fails)}." if fails else ""),
            *([c["error"][:400]] if c.get("error") else [])], [a["workspace"]]


def quiet(fn, *a):
    with contextlib.redirect_stdout(io.StringIO()):
        return fn(*a)


def run_launch(r, a):
    ns = types.SimpleNamespace(readme=a["readme"], claims="", date="")
    quiet(packlib.first_launch, r.p, ns)
    lines = [f"I made a launch plan from {os.path.basename(a['readme'])}, drafted posts for Show HN, Product Hunt, X and Reddit, "
             "and checked every claim against your README. Posts with claims I couldn't verify are held for you to approve."]
    books = os.path.join(r.p.state, "books", r.p.rooms["checker"] + ".json")
    try:
        said = [e["data"]["said"] for e in json.load(open(books, encoding="utf-8")) if e["type"] == "said"][-1]
        lines.append("  " + said)
    except (OSError, ValueError, IndexError, KeyError):
        pass
    return lines, [a["readme"]]


def run_company(r, a):
    ns = types.SimpleNamespace(pitch=a["pitch"], date="", imp=None)
    quiet(packlib.first_company, r.p, ns)
    out = os.path.join(r.p.home("founder"), "company")
    return [f"I turned your idea into a tested prototype, a launch plan and a claims sheet.",
            f"  Plan: {os.path.join(out, 'PLAN.md')}", f"  Claims: {os.path.join(out, 'CLAIMS.md')}"], []


RUNNERS = {"daily-ops": run_daily, "research": run_research, "personal-twin": run_twin, "data": run_data,
           "dev": run_dev, "launch": run_launch, "company": run_company}


def write_receipt(rec):
    d = os.path.join(home_dir(), "receipts")
    os.makedirs(d, exist_ok=True)
    body = json.dumps(rec, sort_keys=True)
    rec["id"] = hashlib.sha256(body.encode()).hexdigest()[:12]
    path = os.path.normpath(os.path.join(d, rec["id"] + ".json"))
    with open(path, "w", encoding="utf-8") as f:
        json.dump(rec, f, indent=1)
    return rec["id"], path


def short(path):
    h = os.path.expanduser("~")
    return "~" + path[len(h):] if path.startswith(h + os.sep) else path


def receipt_line(rec, path):
    """The plain line: where the result is, and how to see the proof. The receipt itself (what ran, on which files,
    with their fingerprints) is shown when asked: "how do you know?", or with --json."""
    return f"Saved to: {short(rec['result'])}\nHow I know: say \"how do you know?\" to see exactly what ran on which files."


def explain_last():
    d = os.path.join(home_dir(), "receipts")
    recs = sorted(glob.glob(os.path.join(d, "*.json")), key=os.path.getmtime)
    if not recs:
        return "I haven't done any work yet, so there is nothing to show."
    rec = json.load(open(recs[-1], encoding="utf-8"))
    steps = "; ".join(dict.fromkeys(f"{s['agent'].replace('_agent', '').replace('_', ' ')} {s.get('said', '')}".strip() for s in rec["steps"]))
    files = "; ".join(f"{os.path.basename(f['path'].rstrip('/'))} (fingerprint {f['sha256'][:12]})" for f in rec["files"]) or "only your words"
    return (f"For \"{rec['request']}\" I used {files}.\nWhat ran: {steps}.\n"
            f"I picked it by {'my rules' if rec['routed_by'] == 'rules' else rec['routed_by']}. The full record: {short(recs[-1])}")


SPLIT = re.compile(r"\s*(?:;|,?\s+and then\s+|,?\s+then\s+|,?\s+and also\s+|,?\s+also\s+|,?\s+and\s+|,\s+)\s*", re.I)


NOTE_RX = re.compile(r"^\s*(set (a|me a) reminder|remind me|remember|keep a note|make a note|note to self|don't let me forget|jot down)\b", re.I)


def run_note(words):
    """A note or reminder said inside a bigger request: kept by the same notebook `--say` uses."""
    exe = os.environ.get("OPENRAPPTER_BIN")
    if not exe:
        return False, [f"I couldn't keep the note \"{words}\" from here; say it on its own."], []
    p = subprocess.run([exe, "--say", words], capture_output=True, text=True, timeout=60)
    said = (p.stdout.strip().splitlines() or [""])[0]
    return p.returncode == 0 and "remember" in said.lower(), [f"{said} ({words})"], []


def split_steps(request, cwd):
    """A multi-step request ("plan my week and draft the landlord email"): every part must route by the rules on its
    own to two or more different jobs, else it is one request."""
    parts = [p for p in SPLIT.split(request) if p.strip()]
    if len(parts) < 2:
        return None
    routed = []
    for part in parts:
        if NOTE_RX.match(part):
            routed.append((part, "note", {"words": part}))
            continue
        pk, args = route_rules(part, cwd)
        if not pk:
            return None
        routed.append((part, pk, args))
    jobs = [pk for _, pk, _ in routed if pk != "note"]
    return routed if jobs and len(set(jobs)) == len(jobs) and len(routed) > 1 else None


def run_one(pk, args, root):
    if pk == "note":
        ok, lines, used = run_note(args["words"])
        return ok, lines, used, types.SimpleNamespace(steps=[{"room": "notebook", "agent": "notebook", "action": "keep", "said": "kept your note", "out_sha256": ""}], extra={})
    r = Run(pk, root)
    try:
        lines, used = RUNNERS[pk](r, args)
        ok = True
    except Exception as e:  # a plain sentence, never a traceback
        lines, used, ok = [f"Something went wrong while {PLAIN[pk]} worked on that: {e}"], [], False
    return ok, lines, used, r


THANKS = re.compile(r"^\s*((ok(ay)?|great|perfect|cool|awesome|nice)[ ,!.]*)*(thanks|thank you|thx|ty|cheers)?( (so|very) much)?( a lot)?[ ,!.]*((ok(ay)?|great|perfect|cool)[ !.]*)?$", re.I)
SMALL_TALK = re.compile(r"^\s*(hi|hello|hey|hiya|howdy|yo|sup|good (morning|afternoon|evening)|thanks|thank you|thx|ok(ay)?|cool|"
                        r"how are you( doing)?|what'?s up|who are you|what can you do|what do you do|help me|test(ing)?)"
                        r"( there)?( openrappter)?\s*[.!?]*\s*$", re.I)


def small_talk(request):
    w = request.strip().lower()
    if re.match(r"^(thanks|thank you|thx)", w):
        first = "You're welcome!"
    elif re.match(r"^(who are you|what can you do|what do you do)", w):
        first = "I'm OpenRappter: I plan your week, check facts, draft replies and add up spreadsheets, right here on your Mac."
    elif re.match(r"^how are you", w):
        first = "Doing well, thanks for asking!"
    else:
        first = "Hi! I'm OpenRappter."
    return first + "\nWhat should I work on? Point me at a file or folder, like: plan my week from todo.md"


NEXT_TIME = "It'll be waiting in your inbox next time: openrappter inbox"
LATER_RX = re.compile(r"\b(for later|later|in my inbox|to my inbox|my inbox|overnight|tomorrow morning|when i'?m back|while i'?m (away|out|in meetings|asleep))\b", re.I)
LATER_PHRASE = re.compile(r",?\s*(and\s+)?(leave|put|drop|keep|save)\s+(it|them|the results?|that|this)\s+(in|to|for)\s+(my inbox|me|later)[^.,;]*|,?\s*(for later|overnight|for tomorrow morning)\b", re.I)


def asked_for_later(words):
    return bool(os.environ.get("OPENRAPPTER_LATER")) or bool(LATER_RX.search(words))


def handle(request, cwd, root=None, later=None):
    """Routes and runs one request (or each step of a multi-step one). Returns (ok, text, receipt or None)."""
    later = asked_for_later(request) if later is None else later
    request = LATER_PHRASE.sub("", request).strip(" ,.") or request
    root = root or os.path.join(home_dir(), "synapse")
    if SMALL_TALK.match(request):
        return True, small_talk(request), None
    started = now_iso()
    steps = split_steps(request, cwd)
    if steps:
        jobs = [(part, pk, args, "rules") for part, pk, args in steps]
    else:
        pk, args, by = route(request, cwd)
        if not pk:
            return False, args or ("What should I work on? Point me at a file or folder, like: plan my week from todo.md "
                                   "(or: fact-check draft.md against sources/, the total amount in orders.csv, "
                                   "draft a reply to message.txt)"), None
        jobs = [(request, pk, args, by)]
    results = [(part, pk, by) + run_one(pk, args, root) for part, pk, args, by in jobs]
    ok = all(r[3] for r in results)
    used = list(dict.fromkeys(u for r in results for u in r[5] if os.path.exists(u)))
    if len(results) == 1:
        lines = results[0][4]
    else:
        done = sum(1 for r in results if r[3])
        lines = [f"Done: {done} of {len(results)} things you asked for." if not ok else f"Done: all {len(results)} things you asked for."]
        for i, (part, pk, by, okk, ls, u, r) in enumerate(results, 1):
            lines += ["", f"{i}. {part[:1].upper()}{part[1:]}"] + ["   " + l if not l.startswith("  ") else " " + l for l in ls]
    extra = {}
    for r in results:
        extra.update(r[6].extra)
    rec = {"request": request, "cwd": cwd, "pack": "+".join(r[1] for r in results), "routed_by": "+".join(dict.fromkeys(r[2] for r in results)),
           "started": started, "finished": now_iso(), "ok": ok,
           "files": [{"path": u, "sha256": sha(u)} for u in used], "steps": [s for r in results for s in r[6].steps], **extra}
    if len(results) > 1:
        rec["parts"] = [{"request": r[0], "ok": r[3]} for r in results]
    rec["id"], path = write_receipt(rec)
    rec["path"] = path
    rec["lines"] = lines
    rec["result"] = result_file(rec)
    packs_run = {r[1] for r in results}
    drafts = packs_run & {"personal-twin", "launch"}
    # Drafts and plans wait in the inbox for you; read-only checks (tests, numbers, fact checks) are only recorded.
    kind = "draft" if drafts else "plan" if packs_run & {"daily-ops", "launch", "company"} else "check"
    if later:
        kind = "later"  # asked for later: it waits in the inbox whatever it is (src/VOICE.md)
    inbox_adapter.post(kind, " and ".join(TITLES[r[1]] for r in results), lines[0] if lines else "", [rec["result"]] + used)
    tail = ["", receipt_line(rec, path)]
    if later:
        tail.append(NEXT_TIME)
    elif drafts and ok:
        tail.append("Next: openrappter inbox (approve, edit or discard the draft)")
    return ok, "\n".join(lines + tail), rec


def result_file(rec):
    full = os.path.normpath(os.path.join(home_dir(), "results", rec["id"] + ".md"))
    os.makedirs(os.path.dirname(full), exist_ok=True)
    with open(full, "w", encoding="utf-8") as f:
        f.write("\n".join(rec["lines"]) + "\n")
    return full


# ---------- JSON for the app's chat window ----------

TITLES = {"note": "Your note", "daily-ops": "Your plan", "research": "Fact check", "personal-twin": "Reply draft", "data": "Your numbers",
          "dev": "Test run", "launch": "Launch plan", "company": "Your company"}
NEXT = {"personal-twin": "Approve the draft?", "launch": "Approve the posts?"}


def items_in(path):
    if os.path.isdir(path):
        return sum(len(ns) for _, _, ns in os.walk(path))
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            text = f.read()
    except OSError:
        return 0
    if path.lower().endswith((".csv", ".tsv")):
        return max(0, len([l for l in text.splitlines() if l.strip()]) - 1)
    try:
        v = json.loads(text)
        return len(v) if isinstance(v, (list, dict)) else 1
    except ValueError:
        return len([l for l in text.splitlines() if l.strip() and not l.lstrip().startswith("#")])


def as_json(request, ok, text, rec):
    """{ok, sentence, card, receipt, next}. A question back is {ok: false, sentence, card: null, receipt: null, next}."""
    if not rec:
        example = re.search(r"(?:like|say): (.+?)(?: \(|$)", text)
        words = example[1].strip() if example else ""
        ls = text.strip().splitlines()
        return {"ok": ok, "sentence": ls[0], "card": None, "receipt": None,
                "next": {"ask": ls[-1].split(", like:")[0] if ok else ls[-1], "yes": None, "words": words}}
    lines = rec.get("lines") or []
    full = rec["result"]
    ask = next((NEXT[p] for p in rec["pack"].split("+") if p in NEXT), None) if ok else None
    return {"ok": ok, "sentence": lines[0] if lines else "",
            "card": {"title": " and ".join(TITLES[p] for p in rec["pack"].split("+")), "preview": "\n".join(l.strip() for l in lines[1:])[:600], "open": full},
            "receipt": {"id": rec["id"], "path": rec["path"],
                        "steps": [{"what": f"{s['agent'].replace('_agent', '').replace('_', ' ').capitalize()} {s['said']}"} for s in rec["steps"]],
                        "files": [{"name": os.path.basename(x["path"].rstrip("/")), "sha256": x["sha256"], "items": items_in(x["path"])}
                                  for x in rec["files"]]},
            "next": {"ask": ask, "yes": None, "words": "It's waiting in your inbox." if ask else ""}}


# ---------- later ----------

def later_dir():
    return os.path.join(home_dir(), "later")


def queue_later(request, cwd):
    os.makedirs(later_dir(), exist_ok=True)
    jid = uuid.uuid4().hex[:10]
    job = {"id": jid, "request": request, "cwd": cwd, "queued": now_iso(), "status": "queued"}
    path = os.path.join(later_dir(), jid + ".json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(job, f, indent=1)
    log = open(os.path.join(later_dir(), jid + ".log"), "w")
    subprocess.Popen([sys.executable, os.path.abspath(__file__), "--run-later", jid], cwd=cwd, stdout=log, stderr=log,
                     stdin=subprocess.DEVNULL, start_new_session=True)
    return jid


def run_later(jid):
    path = os.path.join(later_dir(), jid + ".json")
    with open(path, encoding="utf-8") as f:
        job = json.load(f)
    job["status"] = "running"
    with open(path, "w", encoding="utf-8") as f:
        json.dump(job, f, indent=1)
    ok, text, rec = handle(job["request"], job["cwd"])
    job.update(status="done" if ok else "failed", finished=now_iso(), receipt=rec["id"] if rec else None)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(job, f, indent=1)
    out = os.path.join(later_dir(), jid + ".txt")
    with open(out, "w", encoding="utf-8") as f:
        f.write(text + "\n")
    if not rec:
        inbox_adapter.post("plan", "Couldn't start:", f"\"{job['request']}\". {text.splitlines()[-1]}", [out])
    return 0 if ok else 1


# ---------- --say: hand off work in plain words, see what's ready, approve it ----------

READY = re.compile(r"^\s*(what'?s|what is|anything|is anything|show me what'?s|show me|what do you have)\s+(ready|waiting|done|in my inbox|for me)\b"
                   r"|^\s*(my inbox|inbox|what'?s ready for me|anything for me|did you finish)\b", re.I)
APPROVE = re.compile(r"^\s*(yes,?\s+)?(approve|approved|looks good,? approve|ship it|go ahead and approve|ok,? approve)\b(\s+(it|that|this|them|all|everything|the plan|the draft))?\s*[.!]*\s*$", re.I)
HANDOFF = re.compile(r"\b(while i'?m|i'?ll approve|approve it later|when you can|in the background|later|for me to approve)\b", re.I)


def waiting():
    """Inbox items: `openrappter inbox --json` decides what is waiting (one rule, src/VOICE.md); without it, draft/plan/
    pack events with refs, minus any whose refs were approved or discarded."""
    exe = os.environ.get("OPENRAPPTER_BIN")
    if exe:
        try:
            p = subprocess.run([exe, "inbox", "--json"], capture_output=True, text=True, timeout=60)
            items = json.loads(p.stdout)["items"]
            return [{"who": "", "what": i.get("title", ""), "n": i.get("n"), "refs": [os.path.expanduser(f) for f in i.get("files") or []],
                     "draft": i.get("draft")} for i in items]
        except (OSError, ValueError, KeyError, subprocess.TimeoutExpired):
            pass
    evs = []
    for f in sorted(glob.glob(os.path.join(inbox_adapter.where(), "*.jsonl"))):
        with open(f, encoding="utf-8") as fh:
            for line in fh:
                try:
                    evs.append(json.loads(line))
                except ValueError:
                    pass
    done = [e.get("refs") for e in evs if e.get("kind") in ("approved", "discarded")]
    return [e for e in evs if e.get("kind") in ("pack", "hatch", "draft", "plan", "later") and e.get("refs") and e["refs"] not in done]


def kept_items():
    """Results asked for later and already approved, which the inbox keeps showing for a while (fix-voice's rule)."""
    exe = os.environ.get("OPENRAPPTER_BIN")
    if not exe:
        return []
    try:
        p = subprocess.run([exe, "inbox", "--json"], capture_output=True, text=True, timeout=60)
        return json.loads(p.stdout).get("kept") or []
    except (OSError, ValueError, AttributeError, subprocess.TimeoutExpired):
        return []


def say_ready():
    w, k = waiting(), kept_items()
    head = []
    if k:
        n = len(k)
        head.append("Approved earlier, ready to use: "
                    + "; ".join(f"{i.get('title', '').rstrip('.')} — {', '.join(i.get('files') or [])}" for i in k))
    if not w:
        return "\n".join(head + ["Nothing else is waiting for you." if head else "Nothing is waiting for you yet."])
    out = head + [f"{len(w)} thing{'s are' if len(w) != 1 else ' is'} ready for you:"]
    for i, e in enumerate(w, 1):
        out.append(f"{i}. {e.get('who', '')} {e.get('what', '')}".strip())
        try:
            body = open(e["refs"][0], encoding="utf-8").read().strip().splitlines()
        except (OSError, IndexError):
            body = []
        out += ["   " + l.strip() for l in body[1:61]]
    out.append("To approve the newest, say: approve it")
    return "\n".join(out)


def later_refs():
    """Result files of work asked for later, from the Record log."""
    out = set()
    for f in glob.glob(os.path.join(inbox_adapter.where(), "*.jsonl")):
        with open(f, encoding="utf-8") as fh:
            for line in fh:
                try:
                    e = json.loads(line)
                except ValueError:
                    continue
                if e.get("kind") == "later" and e.get("refs"):
                    out.add(os.path.expanduser(e["refs"][0]))
    return out


def say_approve(words):
    w = waiting()
    if not w:
        return "There is nothing waiting for you to approve."
    pick = w if re.search(r"\b(all|everything|them)\b", words, re.I) else w[-1:]
    exe = os.environ.get("OPENRAPPTER_BIN")
    for e in sorted(pick, key=lambda e: -(e.get("n") or 0)):
        if exe and e.get("n"):
            subprocess.run([exe, "inbox", "approve", str(e["n"]), "--json"], capture_output=True, text=True, timeout=60)
            continue
        inbox_adapter.post("approved", "You", "approved " + e.get("what", ""), e["refs"])
    one = " ".join(x for x in (pick[0].get("who", "").strip(), pick[0].get("what", "").strip()) if x)
    text = (f"Approved {len(pick)} things." if len(pick) > 1 else f"Approved: {one}") + "\nSaved to: " + pick[-1]["refs"][0]
    if any(e.get("kind") == "later" or (e.get("refs") or [None])[0] in later_refs() for e in pick):
        text += "\nIt's also kept in your inbox until your next session (for a day), so you'll find it there next time."
    return text


def todo_files(cwd):
    return here(cwd, lambda n: n.lower().endswith((".md", ".txt")) and TASKY.search(n))


MARK_DONE = re.compile(r"\b(?:mark|tick|check off)\s+['\"“]?(.+?)['\"”]?\s+(?:as\s+)?(?:done|complete[d]?|finished)\b(?:\s*(?:,|and|then)\s*)?", re.I)


IRREGULAR = {"bought": "buy", "paid": "pay", "sent": "send", "made": "make", "took": "take", "went": "go", "got": "get",
             "wrote": "write", "did": "do", "picked": "pick", "brought": "bring", "found": "find", "gave": "give", "left": "leave",
             "met": "meet", "ran": "run", "sold": "sell", "told": "tell", "thought": "think", "dropped": "drop", "mailed": "mail"}
STOP = {"the", "a", "an", "my", "our", "to", "for", "of", "and", "up", "off", "today", "yesterday", "this", "morning", "already", "just"}
CHECK_OFF = re.compile(r"\b(?:check|tick|cross|mark)\s+(?:(those|them|these|it|both|all)\s+off|off\s+(.+?))(?=\s+(?:in|on|from)\s+\S+\.\w+|\s+and\s+(?:plan|make|then)\b|[.?!]?$)", re.I)


def stem(w):
    w = w.lower().strip(".,!?'\"")
    if w in IRREGULAR:
        return IRREGULAR[w]
    for suf, rep in (("ied", "y"), ("ing", ""), ("ed", ""), ("es", ""), ("s", "")):
        if w.endswith(suf) and len(w) - len(suf) >= 3:
            w = w[: len(w) - len(suf)] + rep
            break
    return w[:-1] if len(w) > 3 and w[-1] == w[-2] else w


def stems(text):
    return {stem(w) for w in re.findall(r"[\w']+", text) if w.lower() not in STOP}


def tick_items(items, files):
    """Ticks the line that best matches each thing said done ("bought printer paper" ~ "buy printer paper")."""
    said, missing = [], []
    for it in items:
        want = stems(it)
        best, cands = None, []
        for f in files:
            lines = open(f, encoding="utf-8").read().splitlines()
            for i, l in enumerate(lines):
                t = task_line(l, datetime.date.today())
                if not t or t.get("done"):
                    continue
                have = stems(t["subject"])
                score = len(want & have) / max(len(want | have), 1)
                if want and (want <= have or score >= 0.6):
                    cands.append((score, t["subject"]))
                    if not best or score > best[0]:
                        best = (score, f, i, t["subject"], lines)
        ties = [c for sc, c in cands if best and sc == best[0]]
        if len(ties) > 1:
            said.append(f"Which one did you mean by '{it.strip()}': " + " or ".join(f'"{c}"' for c in ties) + "? I left both as they were.")
            continue
        if not best:
            missing.append(it.strip())
            continue
        _, f, i, subj, lines = best
        l = lines[i]
        lines[i] = re.sub(r"\[ \]", "[x]", l, count=1) if "[ ]" in l else re.sub(r"^(\s*)(?:[-*+]\s+)?", r"\1- [x] ", l, count=1)
        with open(f, "w", encoding="utf-8") as fh:
            fh.write("\n".join(lines) + "\n")
        said.append(f'Nice work. I ticked "{subj}" in {os.path.basename(f)}.')
    return said + [f"I couldn't find '{m}' in your list." for m in missing]


def is_done_clause(text):
    """'bought printer paper', 'finished the report': said as done. 'need to buy milk' is not."""
    first = (re.findall(r"[a-z']+", text.lower()) or [""])[0]
    return first in IRREGULAR or first in ("finished", "done", "completed") or (first.endswith("ed") and first not in ("need", "needed"))


def check_off(words, cwd):
    """'I bought X and signed Y today. Check those off in errands.txt and plan tomorrow': (replies, rest of the ask)."""
    sentences = [x.strip() for x in re.split(r"(?<=[.!?])\s+", words.strip()) if x.strip()]
    for k, snt in enumerate(sentences):
        m = CHECK_OFF.search(snt)
        if not m:
            continue
        if m[2]:
            items = re.split(r"\s*(?:,|\band\b)\s*", m[2])
        else:
            told = " ".join(x for x in sentences[:k] if re.match(r"^(i|i've|we)\b", x, re.I))
            told = re.sub(r"^(i|i've|we)\s+(have\s+)?(already\s+|just\s+)?", "", told.rstrip(".!"), flags=re.I)
            items = [x for x in re.split(r"\s*(?:,|\band\b)\s*", told) if is_done_clause(x)]
        items = [re.sub(r"\s+(today|yesterday|this morning)$", "", x.strip(), flags=re.I) for x in items if x.strip()]
        if not items:
            return None
        named = [f for f in mentioned_paths(snt, cwd)[0] if f.lower().endswith((".md", ".txt"))]
        files = named or todo_files(cwd)
        if not files:
            return None
        rest = snt[m.end():]
        rest = re.sub(r"^\s*(?:in|on|from)\s+\S+\.\w+", "", rest).strip(" ,.?!")
        rest = re.sub(r"^(and|then)\s+", "", rest, flags=re.I)
        if rest and named:
            rest = f"{rest} from {os.path.relpath(named[0], cwd)}"
        rest = " ".join([rest] + sentences[k + 1:]).strip()
        return tick_items(items, files), rest
    return None


def todo_edit(words, cwd):
    """'move pay electric bill to Friday', 'I finished return library books': change that line in the person's own
    to-do file (and say which file), or None when no list here has it."""
    low = words.strip().rstrip(".!").lower()
    mv = re.match(r"^(?:please\s+)?(?:move|push|reschedule|put)\s+(.+?)\s+(?:to|until|on)\s+(today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{4}-\d{2}-\d{2})$", low)
    fin = re.match(r"^(?:i(?:'ve| have)?\s+(?:just\s+|already\s+)?(?:finished|did|done|completed)|done with|i'm done with)\s+(.+?)(?:,.*)?$", low)
    if not (mv or fin):
        return None
    what = (mv or fin)[1].strip()
    today = datetime.date.today()
    for f in todo_files(cwd):
        lines = open(f, encoding="utf-8").read().splitlines()
        for i, l in enumerate(lines):
            t = task_line(l, today)
            if not t or t.get("done") or what not in t["subject"].lower():
                continue
            if fin:
                lines[i] = re.sub(r"\[ \]", "[x]", l, count=1) if "[ ]" in l else re.sub(r"^(\s*)(?:[-*+]\s+)?", r"\1- [x] ", l, count=1)
                said = f"Nice work. I ticked \"{t['subject']}\" in {os.path.basename(f)}."
            else:
                w = mv[2]
                due = (today if w == "today" else today + datetime.timedelta(days=1) if w == "tomorrow"
                       else datetime.date.fromisoformat(w) if w[0].isdigit() else next_weekday(w, today))
                prefix = re.match(r"^(\s*(?:[-*+]\s+)?(?:\[[ xX]\]\s*)?)", l)[1]
                lines[i] = f"{prefix}{t['subject']} (due {due.isoformat()})"
                said = f"Moved \"{t['subject']}\" to {due.strftime('%A %-d %B')} in {os.path.basename(f)}."
            with open(f, "w", encoding="utf-8") as fh:
                fh.write("\n".join(lines) + "\n")
            return said
    return None


HOW = re.compile(r"^\s*(how do you know|how did you (know|get that|do that)|show (me )?(the )?(receipt|proof)|what did you (run|use)|prove it)\b", re.I)


def say_mode(words, cwd):
    """(handled, text). Only work the rules can place, or the inbox words; anything else is left to the caller."""
    if words.strip() and THANKS.match(words):
        return True, "You're welcome. Say what you need next, like: what's ready for me?"
    if HOW.match(words):
        return True, explain_last()
    if READY.search(words):
        return True, say_ready()
    if APPROVE.match(words):
        return True, say_approve(words)
    clean = re.sub(r",?\s*(while i'?m [^,.]*|i'?ll approve it later|i'?ll approve later|for me to approve)[.!]?", "", words, flags=re.I).strip(" ,.")
    if (t := todo_edit(clean, cwd)):
        return True, t
    if (co := check_off(clean, cwd)):
        done, rest = co
        if not rest or not route_rules(LATER_PHRASE.sub("", rest), cwd)[0]:
            return True, "\n".join(done)
        ok, text, rec = handle(rest, cwd, later=asked_for_later(words))
        return True, "\n".join(done) + "\n" + text
    # "mark 'call plumber' done and plan Friday": tick first, then do the rest of the ask
    ticked = []
    marks = list(MARK_DONE.finditer(clean)) if todo_files(cwd) else []
    for m in marks:
        t = todo_edit("I finished " + m[1], cwd)
        ticked.append(t or f"I couldn't find '{m[1].strip()}' in your list.")
    if ticked:
        clean = MARK_DONE.sub("", clean)
        clean = re.sub(r"^\s*(and|then|,)\s*|\s*(and|then|,)\s*$", "", clean.strip(" ,."), flags=re.I).strip(" ,.")
        if not clean:
            return True, "\n".join(ticked)
    later = asked_for_later(words)
    clean = LATER_PHRASE.sub("", clean).strip(" ,.") or clean
    pk, _ = route_rules(clean, cwd)
    if not pk:
        return False, ""
    ok, text, rec = handle(clean, cwd, later=later)
    if rec and later:
        body = []
        for l in text.splitlines():
            if not l.strip() or l.startswith(("Saved to:", "How I know:", "Receipt ")) or l == NEXT_TIME:
                if body and not l.strip():
                    break
                continue
            body.append(l)
        text = "\n".join(body + [NEXT_TIME])
    elif rec and HANDOFF.search(words):
        text = text.splitlines()[0] + "\nIt's ready for you to look at and approve: say \"what's ready for me?\", then \"approve it\".\n" + \
            "\n".join(l for l in text.splitlines() if l.startswith("Receipt "))
    if ticked:
        text = "\n".join(ticked) + "\n" + text
    return True, text


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    if argv[:1] == ["--say"]:
        handled, text = say_mode(" ".join(argv[1:]), os.getcwd())
        if not handled:
            return 3
        print(text)
        return 0
    if argv[:1] == ["--json"]:
        rest = argv[1:]
        if rest[:1] == ["later"]:
            print(json.dumps({"later": {"job": queue_later(" ".join(rest[1:]).strip(), os.getcwd())}}))
            return 0
        words = " ".join(rest).strip()
        ok, text, rec = handle(words, os.getcwd())
        print(json.dumps(as_json(words, ok, text, rec), ensure_ascii=False))
        return 0 if ok else 1
    if argv[:1] == ["--run-later"] and len(argv) == 2:
        return run_later(argv[1])
    if argv[:1] == ["later"]:
        words = " ".join(argv[1:]).strip()
        if not words:
            print('Say what to do later, like: openrappter later "plan my week from todo.md"')
            return 2
        jid = queue_later(words, os.getcwd())
        print(f"Got it. I'm working on that in the background on this Mac (job {jid}).\n"
              "When it is done the result lands in your inbox, with its receipt.\nNext: openrappter inbox")
        return 0
    words = " ".join(argv).strip()
    if not words:
        print('Say what you want in plain words, like: openrappter "plan my week from todo.md"')
        return 2
    ok, text, _ = handle(words, os.getcwd())
    print(text)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
