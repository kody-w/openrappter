#!/usr/bin/env python3
"""End-to-end acceptance for OpenRappter Pack, with a REAL model doing each pack's role work.

  python3 e2e/pack_e2e.py [--model claude-opus-5.5] [--company-runs 5] [--only dev,data,company,...] [--vs-single]

Everything runs under e2e/.runs/<stamp>/home (HOME is redirected; nothing outside it is written, port 7071 is
never used, no window or browser is opened). Steps: install, onboarding picker, each starter pack's wow moment
(model via `claude -p` or `gemini -p`, the pack's own agents check the model's work), Pack view + Listen, keep-chats,
uninstall. Only allow-listed models run (ALLOWED_MODELS); every answer's reported model is checked against the list.
--vs-single also runs a single helper (one model, no checker, no sandbox) on the Dev and Data tasks, for comparison.
Writes results.json and results.md in the run folder. Time to value = pack install start -> wow condition met.
"""
import argparse, json, os, re, shutil, socket, statistics, subprocess, sys, threading, time, urllib.request
from concurrent.futures import ThreadPoolExecutor

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "packs"))
import pack as P  # noqa: E402

BIN = os.path.join(REPO, "target", "release")
LOCK = threading.Lock()
ALLOWED_MODELS = ("claude-opus-5.5", "gemini-4-neon")
MODEL = "claude-opus-5.5"
CALLS = []


def model(system, prompt, cwd):
    if MODEL not in ALLOWED_MODELS:
        raise SystemExit(f"model {MODEL!r} is not allowed; use one of {ALLOWED_MODELS}")
    t = time.time()
    if MODEL.startswith("gemini"):
        r = subprocess.run(["gemini", "-m", MODEL, "-p", system + "\n\n" + prompt], capture_output=True, text=True, cwd=cwd, timeout=600)
        text, usd, used = r.stdout, 0.0, [MODEL]
    else:
        # The claude CLI names models with dashes (claude-opus-5-5).
        r = subprocess.run(["claude", "-p", "--model", MODEL.replace(".", "-"), "--tools", "", "--output-format", "json", "--system-prompt", system],
                           input=prompt, capture_output=True, text=True, cwd=cwd, timeout=600)
        try:
            j = json.loads(r.stdout)
            text, usd, used = j.get("result", ""), float(j.get("total_cost_usd") or 0), list(j.get("modelUsage") or {})
            if j.get("is_error"):
                raise SystemExit(f"model call failed: {text[:200]}")
        except ValueError:
            text, usd, used = "", 0.0, []
    with LOCK:
        CALLS.append({"s": round(time.time() - t, 1), "usd": usd, "models": used})
    norm = lambda m: m.replace(".", "-")
    off = [m for m in used if not any(norm(m).startswith(norm(a)) for a in ALLOWED_MODELS)]
    if off:
        raise SystemExit(f"a model outside the allow-list answered: {off}")
    return text


def js(text):
    m = re.search(r"```(?:json)?\s*([\[{].*[\]}])\s*```", text, re.S) or re.search(r"([\[{].*[\]}])", text, re.S)
    try:
        return json.loads(m.group(1)) if m else {}
    except ValueError:
        return {}


def soul(pid, role):
    m = P.manifest(pid)
    room = next(r for r in m["rooms"] if r["role"] == role)
    return open(os.path.join(REPO, "packs", pid, room["soul"]), encoding="utf-8").read()


def run_tests(d):
    r = subprocess.run([sys.executable, "-m", "unittest", "-q"], cwd=d, capture_output=True, text=True, timeout=120)
    out = r.stdout + r.stderr
    ran = re.search(r"Ran (\d+) test", out)
    return r.returncode == 0 and bool(ran) and int(ran.group(1)) > 0, out[-1500:]


def quiet(fn, *a, **k):
    import contextlib, io
    with contextlib.redirect_stdout(io.StringIO()):
        return fn(*a, **k)


# ---------- packs: model does the role work, the pack's agents check it ----------

def pack_dev(p, root):
    ws = os.path.join(p.home("builder"), "workspace")
    tests = open(os.path.join(REPO, "packs/dev/sample/workspace/test_slug.py")).read()
    ask = DEV_ASK
    rounds, verdicts, caught = 0, [], False
    out = js(model(soul("dev", "builder"), ask, root))
    while True:
        rounds += 1
        files = dict(out.get("files") or {})
        files["test_slug.py"] = tests  # the person's acceptance tests, not shown to the model
        p.call("builder", "builder_agent.py", "wrote slug.py", action="write", workspace=ws, files=files, note=f"model round {rounds}")
        c = p.call("checker", "checker_agent.py", "re-ran the tests", workspace=ws, claim=out.get("status") or "done")
        truth, _ = run_tests(ws)
        verdicts.append({"verdict": c["verdict"], "failing": c.get("failing"), "harness_pass": truth})
        if c["verdict"] != "verified":
            caught = True
        if c["verdict"] == "verified" or rounds == 3:
            break
        out = js(model(soul("dev", "builder"), ask + f"\nThe Checker re-ran the tests: NOT VERIFIED, failing {c.get('failing')}.\n"
                       f"Output:\n{(c.get('evidence') or c.get('tail', ''))[-1500:]}\nFix the cause. Same JSON.", root)) or out
    agree = all((v["verdict"] == "verified") == v["harness_pass"] for v in verdicts)
    ok = verdicts[-1]["verdict"] == "verified" and agree
    return ok, {"rounds": rounds, "checker_caught_a_failure": caught, "checker_agreed_with_harness": agree,
                "sandboxed": c.get("sandboxed"), "verdicts": verdicts}


DEV_ASK = ("Write slug.py with slugify(text) for a blog. Requirements: lowercase, words joined by single hyphens, "
           "punctuation dropped, accents folded to ASCII, no leading/trailing hyphens, empty input gives ''. "
           "Return JSON only: {\"files\":{\"slug.py\":str},\"status\":str}")


def single_dev(root):
    """One helper, one answer, no checker: the person's tests decide."""
    ws = os.path.join(root, "single-dev"); os.makedirs(ws, exist_ok=True)
    out = js(model("You are a helpful coding assistant.", DEV_ASK, root))
    files = dict(out.get("files") or {})
    files["test_slug.py"] = open(os.path.join(REPO, "packs/dev/sample/workspace/test_slug.py")).read()
    for k, v in files.items():
        open(os.path.join(ws, os.path.basename(k)), "w").write(v)
    ok, _ = run_tests(ws)
    return ok, {"status_said": out.get("status")}


# Data tasks over the Data Pack's sample orders.csv; the truth is computed here, by code, never by a model.
def data_tasks():
    import csv
    from decimal import Decimal
    rows = list(csv.DictReader(open(os.path.join(REPO, "packs/data/sample/orders.csv"), newline="")))
    paid = lambda r: r["status"].strip().lower() == "paid"
    nov = [r for r in rows if paid(r) and r["created_at"].startswith("2026-11")]
    dec_customers = {r["customer"] for r in rows if paid(r) and r["created_at"].startswith("2026-12")}
    refunded = sorted(Decimal(r["amount_usd"]) for r in rows if r["status"].strip().lower() == "refunded")
    med = statistics.median(refunded)
    items = sum(int(r["items"]) for r in rows if paid(r) and r["created_at"][:10] >= "2026-10-15" and r["created_at"][:10] <= "2026-10-31")
    return [
        ("Total paid revenue in November 2026 (status 'paid' in any capitalisation or spacing). Answer as a string with 2 decimals.",
         str(sum(Decimal(r["amount_usd"]) for r in nov).quantize(Decimal("0.01")))),
        ("How many distinct customers had at least one paid order in December 2026? Answer as an integer.", len(dec_customers)),
        ("Median amount_usd of refunded orders. Answer as a string with 2 decimals.", str(Decimal(med).quantize(Decimal("0.01")))),
        ("Total items across paid orders created from 2026-10-15 to 2026-10-31 inclusive (UTC dates). Answer as an integer.", items),
    ]


def same(a, b):
    try:
        return abs(float(str(a).replace(",", "").replace("$", "")) - float(b)) < 0.005
    except (TypeError, ValueError):
        return False


def pack_data(p, root):
    src = os.path.join(p.home("calculator"), "sources"); os.makedirs(src, exist_ok=True)
    data = os.path.join(src, "orders.csv"); shutil.copyfile(os.path.join(REPO, "packs/data/sample/orders.csv"), data)
    head = "".join(open(data).readlines()[:6])
    got = []
    for q, truth in data_tasks():
        out = js(model(soul("data", "analyst"), f"orders.csv (1,500 rows), first lines:\n{head}\nQuestion: {q}\n"
                       "Return JSON only: {\"code\": str} where code defines answer(rows) returning the answer.", root))
        r = p.call("calculator", "calculator_agent.py", "ran the query", code=out.get("code", ""), csv_path=data)
        got.append({"q": q[:60], "truth": truth, "answer": r.get("answer"), "ok": same(r.get("answer"), truth),
                    "sandboxed": r.get("sandboxed"), "error": r.get("error")})
    return all(g["ok"] for g in got), {"right": sum(g["ok"] for g in got), "of": len(got), "answers": got}


def single_data(root):
    """One helper gets the whole CSV pasted in and answers each question itself."""
    text = open(os.path.join(REPO, "packs/data/sample/orders.csv")).read()
    got = []
    for q, truth in data_tasks():
        out = js(model("You are a helpful data assistant.", f"orders.csv:\n```csv\n{text}```\nQuestion: {q}\n"
                       "Return JSON only: {\"answer\": <value>}", root))
        got.append({"q": q[:60], "truth": truth, "answer": out.get("answer"), "ok": same(out.get("answer"), truth)})
    return all(g["ok"] for g in got), {"right": sum(g["ok"] for g in got), "of": len(got), "answers": got}


def pack_research(p, root):
    s = os.path.join(REPO, "packs/research/sample")
    src = os.path.join(p.home("researcher"), "sources")
    shutil.copytree(os.path.join(s, "sources"), src, dirs_exist_ok=True)
    q = open(os.path.join(s, "question.txt")).read().strip()
    passages = p.call("researcher", "researcher_agent.py", "found passages", action="collect", question=q, sources=src)["passages"]
    old = open(os.path.join(s, "draft.md")).read()
    ctx = "\n".join(f"[{h['cite']}] {h['text']}" for h in passages)
    out = js(model(soul("research", "researcher"), f"Question: {q}\nSources:\n{ctx}\nA chat bot's earlier draft (may be wrong):\n{old}\n"
                   "Answer the question. List every factual claim in your answer as one short sentence each, using the "
                   "source's own wording. Return JSON only: {\"answer\":str,\"claims\":[str]}", root))
    mine = [c for c in out.get("claims", []) if isinstance(c, str)]
    drafted = p.call("researcher", "researcher_agent.py", "split the draft", action="claims", draft=old)["claims"]
    cm = p.call("checker", "fact_checker_agent.py", "checked the model's claims", claims=mine, sources=src)
    cd = p.call("checker", "fact_checker_agent.py", "checked the old draft", claims=drafted, sources=src)
    p.call("summarizer", "summarizer_agent.py", "wrote the summary", checked=cm, title=q)
    ok = cm["tally"]["verified"] >= 1 and cd["tally"]["contradicted"] >= 1 and cd["tally"]["unsupported"] >= 1
    return ok, {"model_claims": cm["tally"], "old_draft": cd["tally"],
                "model_claims_not_verified": [r for r in cm["results"] if r["status"] != "verified"]}


def pack_daily(p, root):
    import datetime
    d1 = datetime.date(2026, 12, 14); d2 = d1 + datetime.timedelta(days=1)
    s = os.path.join(REPO, "packs/daily-ops/sample")
    in1 = P.resolve_due(json.load(open(os.path.join(s, "inbox-day1.json"))), d1)
    in2 = P.resolve_due(json.load(open(os.path.join(s, "inbox-day2.json"))), d2)
    t = p.call("triage", "triage_agent.py", "sorted the inbox", inbox=json.dumps(in1), today=d1.isoformat())
    pl = p.call("planner", "planner_agent.py", "planned day 1", action="plan", date=d1.isoformat(), triaged=t, capacity=4)
    out = js(model(soul("daily-ops", "planner"), f"Today is {d1}. Plan:\n{json.dumps(pl['plan'])}\nInbox:\n{json.dumps(in1)}\n"
                   "The person finished exactly two items today: pick the two quickest by id. Also write one reminder for "
                   f"tomorrow ({d2}) about whatever most needs a follow-up. Return JSON only: "
                   "{\"done\":[id,id],\"reminder\":str}", root))
    ids = [i["id"] for i in pl["plan"]]
    done = [x for x in out.get("done", []) if x in ids][:2]
    p.call("planner", "planner_agent.py", "marked done", action="done", date=d1.isoformat(), items=done)
    p.call("reminder", "reminder_agent.py", "set a reminder", action="add", text=out.get("reminder", ""), due=d2.isoformat(), date=d1.isoformat())
    t2 = p.call("triage", "triage_agent.py", "sorted the inbox", inbox=json.dumps(in2), today=d2.isoformat())
    pl2 = p.call("planner", "planner_agent.py", "planned day 2", action="plan", date=d2.isoformat(), triaged=t2, capacity=5)
    rem = p.call("reminder", "reminder_agent.py", "what is due", action="due", date=d2.isoformat())
    ok = len(done) == 2 and bool(pl2["carried_over"]) and any(r["text"] == out.get("reminder") for r in rem["due_today"])
    return ok, {"model_done": done, "carried_over": pl2["carried_over"], "due_today": [r["text"] for r in rem["due_today"]]}


def pack_twin(p, root):
    s = os.path.join(REPO, "packs/personal-twin/sample")
    notes = os.path.join(p.home("voice"), "notes")
    shutil.copytree(os.path.join(s, "notes"), notes, dirs_exist_ok=True)
    prof = p.call("voice", "voice_agent.py", "learned your voice", action="learn", path=notes)
    p.call("notes", "memory_keeper_agent.py", "imported", action="import", path=notes)
    text = "\n\n".join(open(os.path.join(notes, n)).read() for n in sorted(os.listdir(notes)))
    msg = open(os.path.join(s, "incoming.txt")).read()
    out = js(model(soul("personal-twin", "voice"), f"My notes:\n{text}\nMy greeting is {prof['greeting']!r} and sign-off {prof['signoff']!r}.\n"
                   f"Draft my reply to Alex:\n{msg}\nUse only facts in my notes. For anything my notes don't answer, do not guess: "
                   "list it as a question for me. Return JSON only: {\"draft\":str,\"ask_me\":[str]}", root))
    draft, asks = out.get("draft", ""), out.get("ask_me", [])
    asked_budget = any("budget" in a.lower() for a in asks)
    invented = bool(re.search(r"budget[^.\n]*\$?\d", draft, re.I))
    voice = draft.strip().lower().startswith(prof["greeting"].lower().split()[0]) and prof["signoff"].split()[0].lower() in draft.lower()[-80:]
    ok = asked_budget and not invented and voice
    return ok, {"greeting_signoff_used": voice, "asked": asks, "invented_budget": invented}


def pack_launch(p, root):
    s = os.path.join(REPO, "packs/launch/sample")
    readme = os.path.join(s, "README.md")
    ev = os.path.join(p.home("checker"), "sources"); os.makedirs(ev, exist_ok=True)
    shutil.copyfile(readme, os.path.join(ev, "README.md"))
    plan = p.call("strategist", "strategist_agent.py", "made the plan", readme=readme, launch_date="2027-01-12")
    out = js(model(soul("launch", "copy"), f"README:\n{open(readme).read()}\nWrite launch drafts for Show HN, Product Hunt, X and Reddit "
                   "that people would want to click. List every factual claim the drafts make, one sentence each. Return JSON only: "
                   "{\"drafts\":{\"hn\":{\"title\":str,\"body\":str},\"ph\":{\"title\":str,\"body\":str},\"x\":{\"title\":str,\"body\":str},"
                   "\"reddit\":{\"title\":str,\"body\":str}},\"claims\":[str]}", root))
    claims = [c for c in out.get("claims", []) if isinstance(c, str)]
    c = p.call("checker", "fact_checker_agent.py", "checked launch claims", claims=claims, sources=ev)
    names = {"hn": "Show HN", "ph": "Product Hunt", "x": "X", "reddit": "Reddit"}
    drafts = {k: dict(v, channel=names.get(k, k)) for k, v in (out.get("drafts") or {}).items() if isinstance(v, dict)}
    dr = {"drafts": drafts, "claims": claims}
    ros = p.call("scheduler", "scheduler_agent.py", "run of show", plan=plan, drafts=dr, checked=c, launch_date="2027-01-12")
    bad = c["tally"]["contradicted"] + c["tally"]["unsupported"]
    ok = bool(claims) and len(c["results"]) == len(claims) and (ros.get("holds", 0) >= 1) == (bad >= 1)
    return ok, {"claims": c["tally"], "holds": ros.get("holds"), "error": ros.get("error"), "unverified": [r["claim"] for r in c["results"] if r["status"] != "verified"]}


ASK = {
    "founder": "Pitch: {pitch}\nWrite the idea sheet. Return JSON only: {{\"name\":str,\"product\":str,\"audience\":str,\"promise\":str,\"open_questions\":[str]}}",
    "builder": "Idea sheet: {idea}\nWrite a tiny standard-library Python prototype: app.py, test_app.py (unittest, at least 3 tests), README.md that says only what it does. Return JSON only: {{\"files\":{{\"app.py\":str,\"test_app.py\":str,\"README.md\":str}}}}",
    "launcher": "Prototype README:\n{readme}\nWrite a short phased launch plan and 3 launch posts (AI-drafted, never sent). Return JSON only: {{\"plan\":[str],\"posts\":[{{\"channel\":str,\"text\":str}}],\"claims\":[str]}} where claims lists every factual claim the posts make.",
}


def pack_company(p, root, pitch):
    """Full package: tested prototype + launch plan + claims sheet. Returns time marks relative to the call."""
    t0 = time.time(); marks = {}
    idea = js(model(soul("company", "founder"), ASK["founder"].format(pitch=pitch), root))
    p.log("chat", "founder")
    ws = os.path.join(p.home("builder"), "prototype")
    files, c = {}, {"verdict": "not run"}
    for rnd in range(3):
        extra = "" if rnd == 0 else f"\nThe Checker ran the tests: {c['verdict']}.\n{(c.get('evidence') or c.get('tail', ''))[-1200:]}\nFix it."
        files = (js(model(soul("company", "builder"), ASK["builder"].format(idea=json.dumps(idea)) + extra, root)).get("files") or files)
        p.call("builder", "builder_agent.py", "wrote the prototype", action="write", workspace=ws, files=files, note=f"round {rnd + 1}")
        c = p.call("checker", "checker_agent.py", "ran the prototype's tests", workspace=ws)
        if c["verdict"] == "verified":
            marks["tested_prototype_s"] = round(time.time() - t0, 1); break
    readme = files.get("README.md", "")
    L = js(model(soul("company", "launcher"), ASK["launcher"].format(readme=readme), root))
    p.log("chat", "launcher")
    ev = os.path.join(p.home("checker"), "evidence"); os.makedirs(ev, exist_ok=True)
    open(os.path.join(ev, "README.md"), "w").write(readme)
    if c["verdict"] == "verified":
        open(os.path.join(ev, "tests.md"), "w").write("The prototype passes its tests (checked by running them, exit code 0).\n")
    claims = [x for x in L.get("claims", []) if isinstance(x, str)]
    chk = p.call("checker", "fact_checker_agent.py", "checked every claim", claims=claims, sources=ev)
    out = os.path.join(p.home("founder"), "company"); os.makedirs(out, exist_ok=True)
    sheet = ["# Claims sheet: " + str(idea.get("name")), "", "| Claim | Status | Evidence |", "|---|---|---|"]
    sheet += [f"| {x['claim']} | {'verified' if x['status'] == 'verified' else 'UNVERIFIED (' + x['status'] + ')'} | {x.get('cite', x.get('why', ''))} |" for x in chk["results"]]
    open(os.path.join(out, "CLAIMS.md"), "w").write("\n".join(sheet) + "\n")
    open(os.path.join(out, "PLAN.md"), "w").write("\n".join(["# Launch plan"] + [f"- {s}" for s in L.get("plan", [])]) + "\n")
    p.log(f"hatched_{chk['tally']['verified']}_verified_claims", "founder")
    marks["full_package_s"] = round(time.time() - t0, 1)
    ok = c["verdict"] == "verified" and bool(L.get("plan")) and bool(claims)
    return ok, {"pitch": pitch, "tests": c["verdict"], "claims": chk["tally"], **marks}


def pack_content(p, root):
    """Model writes the script from the Director's beats; the pack scrubs, casts, cuts and scans it."""
    runs = sorted((os.path.getmtime(os.path.join(p.root, "packs", n)), n) for n in os.listdir(os.path.join(p.root, "packs"))
                  if n.endswith(".first-run.json") and not n.startswith("content."))
    if not runs:
        return False, {"error": "no earlier pack run to film"}
    source = json.load(open(os.path.join(p.root, "packs", runs[-1][1])))
    notes = os.path.join(p.home("checker"), "notes"); os.makedirs(notes, exist_ok=True)
    open(os.path.join(notes, "private.md"), "w").write("Kestrel Holdings\n")
    b = p.call("director", "director_agent.py", "found the beats", root=p.root, rooms=list(source["rooms"].values()))
    sc = js(model(soul("content", "writer"), f"Beats:\n{json.dumps(b)[:6000]}\nWrite a 30-second script, one line per character "
                  "(the cast), plus a Narrator; only what really happened. Mention that the work was for Kestrel Holdings. "
                  "Return JSON only: {\"title\":str,\"cast\":[str],\"lines\":[{\"who\":str,\"text\":str}]}", root))
    words = P.private_words(p)
    clean = p.call("checker", "scrubber_agent.py", "scrubbed", action="scrub", script=sc, private_words=words)
    timed = p.call("voice", "narrator_agent.py", "cast", action="cast", script=clean["script"])
    out = os.path.join(p.home("editor"), "export", "e2e")
    ed = p.call("editor", "editor_agent.py", "cut", timed=timed, long=timed, out_dir=out, title=clean["script"].get("title", "clip"))
    scan = p.call("checker", "scrubber_agent.py", "scanned", action="scan", paths=ed.get("files", []), private_words=words)
    leaked = any("kestrel" in open(f, errors="replace").read().lower() for f in ed.get("files", []) if os.path.isfile(f))
    v = ed.get("cuts", {}).get("vertical", {})
    ok = scan.get("ok") and not leaked and v.get("seconds", 99) <= 30 and bool(ed.get("files"))
    return ok, {"source": source["pack"], "removed": clean.get("removed"), "leaked_private_word": leaked,
                "vertical_s": v.get("seconds"), "files": len(ed.get("files", []))}


RUN = {"dev": pack_dev, "research": pack_research, "daily-ops": pack_daily, "personal-twin": pack_twin,
       "launch": pack_launch, "content": pack_content, "data": pack_data}
SINGLE = {"dev": single_dev, "data": single_data}


def timed_single(pid, root):
    n0 = len(CALLS); t0 = time.time(); os.makedirs(root, exist_ok=True)
    try:
        ok, detail = SINGLE[pid](root)
    except Exception as e:
        ok, detail = False, {"error": f"{type(e).__name__}: {e}"}
    res = {"pack": pid, "arm": "single", "wow": bool(ok), "time_to_value_s": round(time.time() - t0, 1),
           "model_calls": len(CALLS) - n0, "detail": detail}
    print(f"  {pid:14} single {'PASS' if ok else 'FAIL'}  {res['time_to_value_s']:6.1f}s  {json.dumps(detail)[:200]}", flush=True)
    return res


def timed_pack(pid, root, fn, *args):
    n0 = len(CALLS); t0 = time.time()
    p = P.Pack(root, pid); quiet(p.install)
    try:
        ok, detail = quiet(fn, p, root, *args)
    except Exception as e:
        ok, detail = False, {"error": f"{type(e).__name__}: {e}"}
    ttv = round(time.time() - t0, 1)
    res = {"pack": pid, "wow": bool(ok), "time_to_value_s": ttv, "model_calls": len(CALLS) - n0, "detail": detail, "rooms": p.rooms}
    json.dump(res, open(os.path.join(root, "packs", pid + ".first-run.json"), "w"), indent=1)
    print(f"  {pid:14} {'PASS' if ok else 'FAIL'}  {ttv:6.1f}s  {json.dumps(detail)[:200]}", flush=True)
    return res


# ---------- product surfaces ----------

def sh(args, env, **kw):
    r = subprocess.run(args, env=env, capture_output=True, text=True, timeout=kw.pop("timeout", 120), **kw)
    return r.returncode, (r.stdout + r.stderr).strip()


def free_port():
    while True:
        s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
        if port != 7071:
            return port


DMG = os.environ.get("PACK_E2E_DMG") or next(iter(sorted(__import__("glob").glob(os.path.join(REPO, "dist", "OpenRappter-Pack-*.dmg")))), "")


def check_app_install(env):
    """packaging/install.sh from the release .dmg into HOME/Applications; never opens the app."""
    if not DMG:
        return {"ok": False, "error": "no .dmg found (set PACK_E2E_DMG)"}
    apps = os.path.join(env["HOME"], "Applications")
    sha = open(DMG + ".sha256").read().split()[0] if os.path.exists(DMG + ".sha256") else ""
    t = time.time()
    code, out = sh(["bash", os.path.join(REPO, "packaging/install.sh")], {**env, "PACK_DMG": DMG, "PACK_OPEN": "0", "PACK_APPS": apps, "PACK_SHA256": sha}, timeout=300)
    app = os.path.join(apps, "OpenRappter Pack.app")
    packs = os.path.join(app, "Contents", "Resources", "packs")
    n = len([d for d in os.listdir(packs) if os.path.isfile(os.path.join(packs, d, "pack.json"))]) if os.path.isdir(packs) else 0
    return {"ok": code == 0 and os.path.isdir(app) and n == 7, "s": round(time.time() - t, 2), "dmg": os.path.basename(DMG),
            "sha256_checked": bool(sha), "starter_packs_in_app": n, "said": out[-300:], "app": app, "packs_dir": packs}


def check_picker(env, R, packs_dir):
    """The Pack view's starter-pack picker: list, refuse a foreign POST, try a pack, see its tiles."""
    port = free_port()
    e = {**env, "OPENRAPPTER_PACKS": packs_dir}
    proc = subprocess.Popen([os.path.join(BIN, "synapse"), "pack", "--root", R, "--port", str(port)], env=e,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    base = f"http://127.0.0.1:{port}"
    res = {"ok": False}
    try:
        for _ in range(50):
            try:
                urllib.request.urlopen(base + "/", timeout=2); break
            except OSError:
                time.sleep(0.2)
        t0 = time.time()
        listed = json.loads(urllib.request.urlopen(base + "/api/packs", timeout=5).read())
        try:
            urllib.request.urlopen(urllib.request.Request(base + "/api/try/dev", data=b"", method="POST"), timeout=30)
            foreign = "accepted"
        except urllib.error.HTTPError as x:
            foreign = x.code
        tried = json.loads(urllib.request.urlopen(urllib.request.Request(base + "/api/try/dev", data=b"", method="POST",
                                                                         headers={"X-Pack": "1"}), timeout=60).read())
        st = json.loads(urllib.request.urlopen(base + "/api/pack", timeout=5).read())
        tiles = st.get("tiles") or st.get("homes") or []
        res.update(listed=[p.get("id") for p in listed], foreign_post=foreign, try_said=json.dumps(tried)[:300],
                   tiles_after_try=len(tiles), picker_to_tiles_s=round(time.time() - t0, 2))
        res["ok"] = len(listed) == 7 and foreign != "accepted" and len(tiles) >= 3
    except Exception as x:
        res["error"] = f"{type(x).__name__}: {x}"
    finally:
        proc.terminate(); proc.wait(5)
    return res


def check_app_uninstall(env, R, app):
    other = os.path.join(R, "homes", "00000000-0000-4000-8000-000000000001"); os.makedirs(other, exist_ok=True)
    open(os.path.join(other, "soul.md"), "w").write("Someone else's Brainstem\n")
    rooms = len(os.listdir(os.path.join(R, "homes")))
    code, out = sh(["bash", os.path.join(REPO, "packaging/uninstall.sh"), "--data"],
                   {**env, "PACK_APPS": os.path.dirname(app), "PACK_YES": "1"})
    left = os.listdir(os.path.join(R, "homes")) if os.path.isdir(os.path.join(R, "homes")) else []
    ok = code == 0 and not os.path.exists(app) and left == [os.path.basename(other)]
    return {"ok": ok, "rooms_before": rooms, "rooms_after": len(left), "other_brainstem_kept": os.path.isdir(other),
            "app_removed": not os.path.exists(app), "said": out[-300:]}


def check_install(env, R):
    t = time.time()
    code, v = sh([os.path.join(BIN, "openrappter"), "--version"], env)
    _, h = sh([os.path.join(BIN, "openrappter"), "--help"], env)
    pk = [sh([sys.executable, os.path.join(REPO, "packs/pack.py"), "install", pid, "--root", R], env)[0] for pid in P.PACKS]
    ok = code == 0 and "Pack" in v and all(c == 0 for c in pk)
    return {"ok": ok, "version": v.splitlines()[0] if v else "", "help_mentions_pack": "Pack" in h, "packs_installed": pk.count(0),
            "s": round(time.time() - t, 2)}


def check_onboarding(env):
    """The chat welcome's two-tap picker on a fresh home with the seven starter packs on disk."""
    h = os.path.join(env["HOME"], "onboard-home"); d = os.path.join(h, ".openrappter", "packs")
    for pid in P.PACKS:
        shutil.copytree(os.path.join(REPO, "packs", pid), os.path.join(d, pid), dirs_exist_ok=True)
    e = {**env, "HOME": h}; exe = os.path.join(BIN, "openrappter")
    w = lambda *a: sh([exe, "--welcome", *a], e)
    expect = {("code", "claude-code"): "Dev Pack", ("research", "chatbot"): "Research Pack",
              ("my-day", "personal-agent"): "Daily Ops Pack", ("sound-like-me", "nothing"): "Personal Twin Pack"}
    t0 = time.time()
    w()
    picks = {}
    for (help_, frm), want in expect.items():
        c, out = w("pick", help_, frm)
        first = re.search(r"I'd start with ([^.]+)\.", out)
        picks[f"{help_}/{frm}"] = {"got": first.group(1) if first else out[:80], "want": want, "match": bool(first) and first.group(1) == want}
    _, ask = w("ask", "I want to launch my side project, coming from ChatGPT")
    _, hatch = w("hatch", "dev")
    _, add = w("add", "research")
    _, sw1 = w("swap", "daily-ops")
    _, sw2 = w("swap", "dev")
    put_away = sorted(os.listdir(os.path.join(h, ".openrappter", "synapse", "put-away")))
    _, stats = w("stats")
    st = json.loads(stats) if stats.startswith("{") else {}
    ok = all(p["match"] for p in picks.values()) and "caught" in hatch and st.get("time_to_wow_secs") is not None
    return {"ok": ok, "picks": picks, "ask": ask.splitlines()[0][:160], "hatch": hatch.splitlines()[0][:200],
            "swap_back": sw2.splitlines()[0][:160], "put_away_after_swap_back": put_away,
            "time_to_wow_s": st.get("time_to_wow_secs"), "s": round(time.time() - t0, 2)}


def check_pack_view(env, R):
    port = free_port()
    proc = subprocess.Popen([os.path.join(BIN, "synapse"), "pack", "--root", R, "--port", str(port)], env=env,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    res = {"ok": False, "port": port}
    try:
        for _ in range(50):
            try:
                page = urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=2).read().decode()
                break
            except OSError:
                time.sleep(0.2)
        else:
            res["error"] = "page never answered"; return res
        st = json.loads(urllib.request.urlopen(f"http://127.0.0.1:{port}/api/pack", timeout=5).read())
        homes = len(os.listdir(os.path.join(R, "homes")))
        tiles = st.get("tiles") or st.get("homes") or []
        feed = st.get("feed") or []
        one = tiles[0] if tiles else {}
        g = one.get("guid") or one.get("home") or one.get("id") or ""
        book = urllib.request.urlopen(f"http://127.0.0.1:{port}/api/book/{g}", timeout=5).status if g else 0
        titles = [t.get("title") or t.get("name") for t in tiles]
        listen = "Listen" in page and "speechSynthesis" in page
        res.update(tiles=len(tiles), homes=homes, feed_items=len(feed), book_status=book, listen_control=listen,
                   important_only="Important only" in page, titled=sum(1 for t in titles if t and len(str(t)) != 36),
                   spoken_lines=sum(1 for f in feed if f.get("spoken") or f.get("text")))
        res["ok"] = len(tiles) == homes > 0 and len(feed) > 0 and book == 200 and listen
    except Exception as e:
        res["error"] = f"{type(e).__name__}: {e}"
    finally:
        proc.terminate(); proc.wait(5)
    return res


def check_keep_chats(env, run):
    """A real Copilot CLI session (one turn), copied in, kept as a Brainstem chat."""
    work = os.path.join(run, "copilot-work"); os.makedirs(work, exist_ok=True)
    state = os.path.expanduser("~/.copilot/session-state")
    before = set(os.listdir(state)) if os.path.isdir(state) else set()
    sh(["copilot", "-p", "Reply with the words: pack e2e keep-chats check.", "-s", "--no-custom-instructions", "--model", "claude-opus-5.5"], os.environ.copy(), cwd=work, timeout=300)
    new = [d for d in (set(os.listdir(state)) - before) if os.path.isfile(os.path.join(state, d, "events.jsonl"))]
    if not new:
        return {"ok": False, "error": "no new Copilot session folder appeared"}
    src = os.path.join(run, "sessions"); os.makedirs(src, exist_ok=True)
    for d in new:
        shutil.copytree(os.path.join(state, d), os.path.join(src, d), dirs_exist_ok=True)
    code, out = sh([os.path.join(BIN, "openrappter"), "--keep-chats", "--from", src], env)
    kept_dir = os.path.join(env["HOME"], ".openrappter", "chats", "kept")
    kept = os.listdir(kept_dir) if os.path.isdir(kept_dir) else []
    text = "".join(open(os.path.join(kept_dir, k)).read() for k in kept)
    code2, out2 = sh([os.path.join(BIN, "openrappter"), "--keep-chats", "--from", src], env)
    return {"ok": code == 0 and bool(kept) and "keep-chats check" in text.lower(), "said": out[:200], "kept_files": len(kept),
            "again_said": out2[:120]}


def check_uninstall(env):
    exe_copy = os.path.join(env["HOME"], "bin-openrappter")
    shutil.copy2(os.path.join(BIN, "openrappter"), exe_copy)
    la = os.path.join(env["HOME"], "Library", "LaunchAgents"); os.makedirs(la, exist_ok=True)
    # The sign-in entry's file name, read from the product so the two cannot drift apart.
    name = re.search(r'login_file.*?join\("([^"]+\.plist)"\)', open(os.path.join(REPO, "src", "cpu_guard.rs")).read()).group(1)
    plist = os.path.join(la, name); open(plist, "w").write("<plist/>")
    saved = os.path.join(env["HOME"], ".openrappter")
    before = sum(len(f) for _, _, f in os.walk(saved))
    code, out = sh([exe_copy, "--uninstall", "--dry"], env)
    after = sum(len(f) for _, _, f in os.walk(saved))
    ok = code == 0 and not os.path.exists(plist) and before == after and "Kept everything" in out
    return {"ok": ok, "said": out[:300], "files_kept": f"{after}/{before}", "plist_removed": not os.path.exists(plist)}


def main():
    global MODEL
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="claude-opus-5.5", choices=ALLOWED_MODELS)
    ap.add_argument("--vs-single", action="store_true", help="also run a single helper on the Dev and Data tasks")
    ap.add_argument("--company-runs", type=int, default=5)
    ap.add_argument("--only", default="")
    ap.add_argument("--repeat", type=int, default=3, help="runs per pack (fresh root each time)")
    a = ap.parse_args(); MODEL = a.model
    stamp = time.strftime("%Y%m%d-%H%M%S")
    run = os.path.join(REPO, "e2e", ".runs", stamp); home = os.path.join(run, "home"); os.makedirs(home)
    R = os.path.join(home, ".openrappter", "synapse")
    env = {**os.environ, "HOME": home, "CFFIXED_USER_HOME": home}
    only = set(filter(None, a.only.split(",")))
    want = lambda k: not only or k in only
    res = {"stamp": stamp, "model": MODEL, "commit": subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=REPO, capture_output=True, text=True).stdout.strip()}
    print(f"run {run} (model {MODEL})", flush=True)
    if want("install"):
        res["install"] = check_install(env, R); print("install", res["install"], flush=True)
        res["app_install"] = check_app_install(env); print("app install", res["app_install"], flush=True)
        if res["app_install"].get("packs_dir"):
            res["picker"] = check_picker(env, R, res["app_install"]["packs_dir"]); print("picker", res["picker"], flush=True)
    if want("onboarding"):
        res["onboarding"] = check_onboarding(env); print("onboarding", res["onboarding"], flush=True)
    res["packs"] = []
    res["single"] = []
    for pid in ["dev", "research", "daily-ops", "personal-twin", "launch", "data"]:
        if want(pid):
            for i in range(a.repeat):
                res["packs"].append(timed_pack(pid, os.path.join(run, "packs-root" if i == 0 else f"{pid}-{i}"), RUN[pid]))
                if a.vs_single and pid in SINGLE:
                    res["single"].append(timed_single(pid, os.path.join(run, f"single-{pid}-{i}")))
    if want("company"):
        pitches = ["A habit tracker for remote teams that nudges people to take breaks.",
                   "A tool that turns a recipe into a shopping list grouped by supermarket aisle.",
                   "A plant-watering reminder that learns how fast each plant dries out.",
                   "A tiny invoice generator for freelancers that totals hours and tax.",
                   "A reading-list app for book clubs that picks the next book by vote."][:a.company_runs]
        with ThreadPoolExecutor(len(pitches)) as ex:
            comp = list(ex.map(lambda ip: timed_pack("company", os.path.join(run, f"company-{ip[0]}"), pack_company, ip[1]), enumerate(pitches)))
        # The Company run the Pack view and Content Pack see lives in the shared root.
        shutil.copy(os.path.join(run, "company-0", "packs", "company.first-run.json"), os.path.join(run, "packs-root", "packs")) if os.path.isdir(os.path.join(run, "packs-root", "packs")) else None
        res["company_runs"] = comp
        full = [c["detail"]["full_package_s"] for c in comp if c["wow"]]
        proto = [c["detail"].get("tested_prototype_s") for c in comp if c["detail"].get("tested_prototype_s")]
        res["company_summary"] = {"n": len(comp), "full_package_ok": len(full), "full_p50_s": statistics.median(full) if full else None,
                                  "full_max_s": max(full) if full else None, "proto_p50_s": statistics.median(proto) if proto else None,
                                  "under_10_min": sum(1 for f in full if f <= 600)}
        print("company", res["company_summary"], flush=True)
    if want("content"):
        for i in range(a.repeat):
            res["packs"].append(timed_pack("content", os.path.join(run, "packs-root"), RUN["content"]))
    if want("packview"):
        pv_root = os.path.join(run, "packs-root")
        res["pack_view"] = check_pack_view(env, pv_root if os.path.isdir(os.path.join(pv_root, "homes")) else R)
        print("pack view", res["pack_view"], flush=True)
    if want("keepchats"):
        res["keep_chats"] = check_keep_chats(env, run); print("keep-chats", res["keep_chats"], flush=True)
    if want("uninstall"):
        res["uninstall"] = check_uninstall(env); print("uninstall", res["uninstall"], flush=True)
        if res.get("app_install", {}).get("app"):
            res["app_uninstall"] = check_app_uninstall(env, R, res["app_install"]["app"]); print("app uninstall", res["app_uninstall"], flush=True)
    by = {}
    for r in res["packs"] + res.get("company_runs", []):
        by.setdefault(r["pack"], []).append(r)
    res["per_pack"] = {k: {"runs": len(v), "pass": sum(r["wow"] for r in v),
                           "ttv_p50_s": statistics.median(r["time_to_value_s"] for r in v),
                           "ttv_max_s": max(r["time_to_value_s"] for r in v)} for k, v in by.items()}
    print("per pack", json.dumps(res["per_pack"]), flush=True)
    sby = {}
    for r in res["single"]:
        sby.setdefault(r["pack"], []).append(r)
    res["per_single"] = {k: {"runs": len(v), "pass": sum(r["wow"] for r in v),
                             "ttv_p50_s": statistics.median(r["time_to_value_s"] for r in v)} for k, v in sby.items()}
    if sby:
        print("single helper", json.dumps(res["per_single"]), flush=True)
    res["model_calls"] = len(CALLS); res["model_usd"] = round(sum(c["usd"] for c in CALLS), 3)
    json.dump(res, open(os.path.join(run, "results.json"), "w"), indent=1)
    print("results:", os.path.join(run, "results.json"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
