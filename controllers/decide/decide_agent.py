"""Decide: one decision at a time, in words anyone walking in cold understands.

Every open ask (the board's waiting list, open proposals, the owner's open call-outs) is framed with only what is
known; the app's own mind shapes each frame into a card (one plain sentence, my pick first, what each answer gets
you); code checks the card (facts quote the frame, no jargon, the who/what/where/when/why/how is traced) before
it may reach the tray. A ready card goes to the needs box as a decision: it never pops up by itself and is never
answered by default. The person's press becomes a rapp/1 decision.answer frame chained to the card.
Standard library only; everything stays in this OpenRappter's home.
"""
import datetime
import hashlib
import json
import os
import re
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

try:
    from agents.basic_agent import BasicAgent
except ImportError:
    class BasicAgent:
        def __init__(self, **kwargs):
            self.__dict__.update(kwargs)

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import rapp as R  # noqa: E402  (kody-w/rapp-1, MIT: frames are built and verified by it, never by hand)


def home():
    return Path(os.environ.get("OPENRAPPTER_HOME") or HERE.parent.parent)


def _boards():
    return home() / "boards"


def _json(path, default):
    try:
        return json.loads(Path(path).read_text())
    except (OSError, ValueError):
        return default


def _write(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, indent=1))
    os.replace(tmp, path)


def _read(path, cap=6000):
    try:
        p = Path(os.path.expanduser(str(path).split(" ")[0]))
        if p.is_dir():
            return "(folder) " + ", ".join(sorted(x.name for x in p.iterdir())[:40])
        return p.read_text(errors="replace")[:cap]
    except OSError:
        return ""


# ---- frames: what is known about each open ask, gaps recorded, never guessed ----
SLOTS = ("question", "origin", "options", "stakes", "state_now", "evidence", "dissent", "history", "rules",
         "cost_of_waiting", "urgency")
OWNER = {"question": "the asker", "origin": "the asker's record (by, date, trigger)",
         "options": "the asker: each answer's effect and undo", "stakes": "the asker + a policy check",
         "state_now": "a live check (resolved_if)", "evidence": "test runs / evidence files",
         "dissent": "witnesses or judges", "history": "earlier answers", "rules": "standing rules",
         "cost_of_waiting": "dependents and holds", "urgency": "the asker"}
STAKE_WORDS = {"public": "goes public", "push": "pushes code", "install": "installs code", "delete": "deletes",
               "merge": "changes main", "rule": "changes a standing rule", "money": "money", "send": "sends something"}


def _stakes(text):
    t = text.lower()
    return "; ".join(v for k, v in STAKE_WORDS.items() if k in t)


def _git_facts(rule):
    g = rule.get("git_merged") if isinstance(rule, dict) else None
    if not isinstance(g, dict):
        return ""
    repo, into, lines = os.path.expanduser(str(g.get("repo", ""))), g.get("into", "origin/main"), []
    for b in g.get("branches", []):
        try:
            r = subprocess.run(["git", "-C", repo, "rev-list", "--count", f"{into}..{b}"], capture_output=True, text=True, timeout=15)
            lines.append(f"{b}: {r.stdout.strip() or '?'} commits not yet in {into}")
        except (OSError, subprocess.SubprocessError):
            pass
    return "\n".join(lines)


def _frame(fid, kind, slots):
    filled = {k: v for k, v in slots.items() if v not in (None, "", [], {})}
    f = {"id": fid, "kind": kind, "slots": filled,
         "gaps": [{"slot": k, "should_come_from": OWNER[k]} for k in SLOTS if k not in filled]}
    f["hash"] = hashlib.sha1(json.dumps(f, sort_keys=True, default=str).encode()).hexdigest()[:16]
    return f


def frames():
    out, B = [], _boards()
    for item in _json(B / "waiting.json", []):
        item = {"title": item} if isinstance(item, str) else item
        if not isinstance(item, dict) or not item.get("title"):
            continue
        dec = str(item.get("decision", ""))
        asked = _json(home() / f"needs/archive/decision-{dec}.json", None) if dec else None
        answered = _json(home() / f"needs/archive/decision-{dec}.answer.json", None) if dec else None
        witness = dec.startswith("witness")
        opts = [o.get("label") for o in (asked or {}).get("opts", []) if isinstance(o, dict)] or item.get("opts") or []
        text = json.dumps(item) + json.dumps(asked or {})
        out.append(_frame(dec or item["title"], "witness split" if witness else "owner decision", {
            "question": (asked or {}).get("title") or item["title"],
            "origin": {k: v for k, v in {"source": (asked or {}).get("source") or item.get("source"),
                                          "asked_at": (asked or {}).get("created"), "context": (asked or {}).get("ctx")}.items() if v},
            "options": [{"label": o} for o in opts] or (["accept", "reject"] if witness else []),
            "stakes": _stakes(text), "state_now": _git_facts(item.get("resolved_if")),
            "evidence": item.get("detail") if witness else "", "dissent": item.get("detail") if witness else "",
            "history": {"previous_answer": answered.get("label"), "at": answered.get("answered")} if answered else "",
            "rules": "", "cost_of_waiting": "", "urgency": ""}))
    for item in _json(B / "proposals.json", []):
        if isinstance(item, dict) and item.get("title") and item.get("status", "open") == "open":
            by = str(item.get("by", ""))
            out.append(_frame("proposal:" + hashlib.sha1(item["title"].encode()).hexdigest()[:10], f"proposal by {by}", {
                "question": item["title"], "origin": {"by": by, "date": item.get("date")}, "options": [],
                "stakes": _stakes(item["title"]) or ("changes a standing rule" if by == "retro" else "installs code"),
                "evidence": _read(item["evidence"]) if item.get("evidence") else "",
                "draft": _read(item["draft"], 2500) if item.get("draft") else ""}))
    for line in _read(B / "orp-review/CALLOUTS.md", 10**6).splitlines():
        if line.startswith("- [ ]") and "(owner)" in line:
            m = re.match(r"- \[ \] (\S+) \(owner\) (.*)", line)
            out.append(_frame("callout:" + hashlib.sha1(line.encode()).hexdigest()[:10], "owner call-out to the overnight climb", {
                "question": "Is this request of yours to the overnight run still open?",
                "origin": {"by": "you", "at": m.group(1) if m else ""}, "evidence": m.group(2) if m else line,
                "options": [{"label": "Keep open"}, {"label": "Mark done"}, {"label": "Withdraw"}],
                "cost_of_waiting": "the overnight run keeps treating it as a blocker"}))
    return out


def gap_report(fr):
    counts = {}
    for f in fr:
        for g in f.get("gaps", []):
            counts.setdefault(g["slot"], {"missing_in": 0, "should_come_from": g["should_come_from"]})["missing_in"] += 1
    return dict(sorted(counts.items(), key=lambda kv: -kv[1]["missing_in"]))


# ---- shape: the app's own mind turns frames into cards ----
BRIEF = """COLD-READER RULE (above all): the headline and the buttons must make sense to ANYONE walking in cold, with no
technical knowledge and no context: a family member, a new hire. Reading only the headline and the button words, they
can make an educated guess. Everyday words only: say "saved work" not "commit", "the main copy" not "main branch",
"upload" not "push", "helper" not "agent", "check" not "witness/lane/exam/hook/checker". No names of tools, files or systems.

GROUNDWORK RULE: attention is scarce. Do every bit of the work before asking: the headline carries the conclusion
(what you found, what it is worth), not a puzzle. "call" must name the answer you recommend, starting with that
answer's exact label and a colon ("Install: ..."), so the card can offer it first for a one-press confirm.

Use ONLY the frames below; never invent. Return ONLY a JSON object: {"cards": [ ... one per frame, same order ... ]}.
Each card: {"id": <frame id>, "settled": true|false, "settled_why": "", "q": "" (<= 90 chars),
 "headline": "" (THE one sentence: payoff and ask together, <= 100 chars, the frame's numbers, no jargon),
 "why": "" (why this needs the person), "call": "" (recommended label + ": " + the one reason),
 "answers": [{"label": "", "does": "" (exactly what happens, incl. undo), "gets": "" (what the person ends up with),
              "costs": "" (or "Nothing"), "short": "" (<= 40 chars, shown on the button)}] (2-4),
 "facts": [{"text": "", "quote": "" (verbatim from the frame)}] (1-3), "missing": "",
 "trace": {"who"|"what"|"where"|"when"|"why"|"how": {"text": "", "quote": "" (verbatim), "ref": "" (verbatim)}}}
If slots.options lists choices, the answers are exactly those. Never fill a gap by guessing. Short, plain, concrete.
FRAMES:
"""


def _mind():
    # A named mind is the only one asked: a proof or test home never falls through to the person's own kernel.
    named = os.environ.get("OPENRAPPTER_MIND", "")
    for url in [named] if named else ["http://127.0.0.1:%s" % os.environ.get("OPENRAPPTER_OWN_PORT", "18790")]:
        try:
            urllib.request.urlopen(url.rstrip("/") + "/health", timeout=3)
            return url.rstrip("/")
        except Exception:
            continue
    return None


def shape(fr):
    """One ask to this OpenRappter's own mind over all frames. Returns the parsed cards or []."""
    mind = _mind()
    if not mind:
        return []
    req = urllib.request.Request(mind + "/chat", data=json.dumps({"user_input": BRIEF + json.dumps(fr, indent=1, default=str),
                                 "conversation_history": []}).encode(), headers={"Content-Type": "application/json"})
    try:
        text = json.loads(urllib.request.urlopen(req, timeout=600).read()).get("response", "")
    except Exception:
        return []
    m = re.search(r"\{.*\}", text, re.S)
    try:
        return json.loads(m.group(0)).get("cards", []) if m else []
    except ValueError:
        return []


def _norm(t):
    return re.sub(r"\s+", " ", str(t)).strip().lower()


JARGON = re.compile(r"\b(commit|commits|push|pushed|unpushed|main branch|branch|merge|repo|lane|lanes|agent|witness|"
                    r"checker|checkers|exam|hook|frame|kernel|rar|pr|ci|cli|json|api|token|deploy|stage|staging|rebase|diff)\b", re.I)


def jargon(card):
    text = " ".join([str(card.get("headline") or "")] + [f"{a.get('label','')} {a.get('short','')}" for a in card.get("answers", []) if isinstance(a, dict)])
    return sorted({m.lower() for m in JARGON.findall(text)})


def check(card, frame):
    """Code, not trust: a card is kept only if it is complete, plain, and every fact quotes its frame."""
    if not isinstance(card, dict) or card.get("id") != frame["id"]:
        return None, "wrong id"
    if card.get("settled"):
        return {"id": frame["id"], "hash": frame["hash"], "settled": True, "settled_why": str(card.get("settled_why", ""))[:200]}, ""
    raw = _norm(json.dumps(frame, default=str, ensure_ascii=False)) + " " + _norm(json.dumps(frame, default=str))
    facts = [f for f in card.get("facts", []) if isinstance(f, dict) and f.get("quote") and _norm(f["quote"]) in raw]
    answers = [a for a in card.get("answers", []) if isinstance(a, dict) and a.get("label") and a.get("does")]
    if not card.get("q") or not card.get("why") or not 2 <= len(answers) <= 4:
        return None, "incomplete"
    if card.get("facts") and not facts:
        return None, "no fact quotes the frame"
    if jargon(card):
        return None, "a cold reader would not know: " + ", ".join(jargon(card))
    trace, held = {}, []
    for part in ("who", "what", "where", "when", "why", "how"):
        t = (card.get("trace") or {}).get(part) or {}
        ok = isinstance(t, dict) and t.get("text") and t.get("quote") and _norm(t["quote"]) in raw
        ref = str(t.get("ref", "")) if ok and t.get("ref") and _norm(t["ref"]) in raw else ""
        if ok:
            trace[part] = {"text": str(t["text"])[:200], "ref": ref[:300]}
        else:
            held.append(part)
    return ({"id": frame["id"], "hash": frame["hash"], "settled": False, "ready": not held, "trace": trace, "untraced": held,
             "q": str(card["q"])[:140], "headline": str(card.get("headline") or card["q"])[:140], "why": str(card["why"])[:240],
             "call": str(card.get("call", ""))[:240],
             "answers": [{"label": str(a["label"])[:40], "does": str(a["does"])[:240], "gets": str(a.get("gets", ""))[:160],
                          "costs": str(a.get("costs", ""))[:160], "short": str(a.get("short", ""))[:48]} for a in answers],
             "facts": [str(f["text"])[:200] for f in facts[:3]], "missing": str(card.get("missing", ""))[:200]}, "")


def _utc():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def _frames_dir():
    return _boards() / "frames"


def _stream(ask_id):
    idx = _frames_dir() / "streams.json"
    m = _json(idx, {})
    if ask_id not in m:
        m[ask_id] = R.mint_rappid("owner", "decision")
        _write(idx, m)
    return m[ask_id]


def _frame_dir(card_id):
    return _frames_dir() / hashlib.sha1(card_id.encode()).hexdigest()[:12]


def write_frames(frame, card):
    """The ask as a verified rapp/1 frame (seq 0) and the shaped card as its child (seq 1)."""
    sid = _stream(frame["id"])
    payload = json.loads(json.dumps({k: v for k, v in frame.items() if k != "hash"}, default=str))
    ask = R.build_frame(kind="decision.ask", stream_id=sid, seq=0, utc=_utc(), payload=payload, prev=None)
    ok, step, why = R.verify_frame(ask, head=None, stream_id_of_record=sid)
    if not ok:
        raise ValueError(f"ask frame failed at {step}: {why}")
    child = R.build_frame(kind="decision.card", stream_id=sid, seq=1, utc=_utc(), payload=json.loads(json.dumps(card, default=str)), prev=ask["payload_hash"])
    ok, step, why = R.verify_frame(child, head=ask, stream_id_of_record=sid)
    if not ok:
        raise ValueError(f"card frame failed at {step}: {why}")
    d = _frame_dir(frame["id"])
    d.mkdir(parents=True, exist_ok=True)
    (d / "0-decision.ask.json").write_text(json.dumps(ask, indent=1))
    (d / "1-decision.card.json").write_text(json.dumps(child, indent=1))
    return ask["frame_hash"], child["frame_hash"]


def shape_all(shaper=shape):
    out = _boards() / "decision_cards.json"
    fr = frames()
    old = {c["id"]: c for c in _json(out, {}).get("cards", []) if isinstance(c, dict)}
    todo = [f for f in fr if old.get(f["id"], {}).get("hash") != f["hash"]]
    kept, refused = [old[f["id"]] for f in fr if f not in todo], []
    if todo:
        got = {c.get("id"): c for c in shaper(todo) if isinstance(c, dict)}
        for f in todo:
            card, why = check(got.get(f["id"]), f)
            if card:
                card["ask_frame"], card["card_frame"] = write_frames(f, card)
                kept.append(card)
            else:
                refused.append({"id": f["id"], "why": why})
    gaps = {f["id"]: [g["slot"] for g in f.get("gaps", [])] for f in fr}
    for c in kept:
        c["gaps"] = gaps.get(c["id"], [])
    _write(out, {"cards": kept, "refused": refused, "gap_report": gap_report(fr)})
    return {"ok": True, "frames": len(fr), "shaped": len(todo), "kept": len(kept), "refused": refused}


# ---- sync: publish ready cards as decisions, record presses ----
PREFIX, ARROW = "decide-", " \u2192 "


def need_id(card_id):
    return PREFIX + re.sub(r"[^a-z0-9]+", "-", card_id.lower()).strip("-")[:60]


def pending(cards, answered):
    return [c for c in cards if c.get("ready") and not c.get("settled") and c.get("id") not in answered]


def button(a):
    short = (a.get("short") or "").strip()
    return a.get("label", "") + (ARROW + short if short else "")


def options(card):
    """My pick first and highlighted; the other answers stay one press away."""
    pick = (card.get("call") or "").split(":")[0].strip().lower()
    opts = [{"label": button(a), "action": "decide:" + a.get("label", ""), **({"rec": True} if a.get("label", "").lower() == pick else {})}
            for a in card.get("answers", [])]
    return sorted(opts, key=lambda o: not o.get("rec"))


def need(card, now=None):
    return {"id": need_id(card["id"]), "title": card.get("headline") or card.get("q", ""), "source": "decide",
            "opts": options(card), "created": now or time.time()}


def answer_frame(card, label, by="owner"):
    d = _frame_dir(card["id"])
    head = _json(d / "1-decision.card.json", None)
    sid = _json(_frames_dir() / "streams.json", {}).get(card["id"])
    if not head or not sid:
        return None
    f = R.build_frame(kind="decision.answer", stream_id=sid, seq=2, utc=_utc(),
                      payload={"label": label, "by": by, "card": card["id"]}, prev=head["payload_hash"])
    ok, step, why = R.verify_frame(f, head=head, stream_id_of_record=sid)
    if not ok:
        raise ValueError(f"answer frame failed at {step}: {why}")
    (d / "2-decision.answer.json").write_text(json.dumps(f, indent=1))
    return f["frame_hash"]


def sync(now=None):
    needs_dir, B = home() / "needs", _boards()
    cards = {c["id"]: c for c in _json(B / "decision_cards.json", {}).get("cards", []) if isinstance(c, dict) and c.get("id")}
    by_need = {need_id(i): c for i, c in cards.items()}
    answered = _json(B / "answered.json", {})
    recorded = []
    for a in sorted(needs_dir.glob(PREFIX + "*.answer.json")):
        card, got = by_need.get(a.name[: -len(".answer.json")]), _json(a, {})
        label = got.get("label", "").split(ARROW)[0]
        # Only the person's own press counts: the app writes no "by"; a steward or a default does.
        if not card or card["id"] in answered or not label or label == "Later" or got.get("by"):
            continue
        answered[card["id"]] = {"label": label, "by": "owner", "at": got.get("answered") or time.time(), "q": card.get("q", ""),
                                "does": next((x.get("does") for x in card.get("answers", []) if x.get("label") == label), ""),
                                "frame": answer_frame(card, label)}
        recorded.append(card["id"])
    if recorded:
        _write(B / "answered.json", answered)
    want = {need_id(c["id"]): c for c in pending(list(cards.values()), answered)}
    published, withdrawn = [], []
    needs_dir.mkdir(parents=True, exist_ok=True)
    for nid, c in want.items():
        p = needs_dir / f"{nid}.json"
        if (needs_dir / f"{nid}.answer.json").exists():
            continue
        n, old = need(c, now), _json(p, None)
        if old is None or old.get("page") or old.get("title") != n["title"] or old.get("opts") != n["opts"]:
            if old:
                n["created"] = old.get("created", n["created"])
            _write(p, n)
            published.append(c["id"])
    for p in needs_dir.glob(PREFIX + "*.json"):
        if not p.name.endswith(".answer.json") and p.stem not in want:
            p.unlink()
            withdrawn.append(p.stem)
    return {"ok": True, "pending": len(want), "published": published, "recorded": recorded, "withdrawn": withdrawn}


def tick(now=None, shape_every=1800):
    """What the app runs on its own: record presses and publish every time; reshape at most every half hour."""
    first = sync(now)  # presses are recorded before any slow shaping
    stamp = _boards() / ".decide-shaped"
    shaped = None
    try:
        age = time.time() - stamp.stat().st_mtime
    except OSError:
        age = shape_every
    if age >= shape_every and _mind():
        stamp.parent.mkdir(parents=True, exist_ok=True)
        stamp.touch()
        shaped = shape_all()
    out = sync(now) if shaped else first
    out["recorded"] = first["recorded"] + [r for r in out["recorded"] if r not in first["recorded"]]
    out["shaped"] = shaped
    return out


class DecideAgent(BasicAgent):
    def __init__(self):
        self.name = "decide"
        self.metadata = {"name": self.name, "description": "One decision at a time, in plain words: shapes open asks into cards, "
                         "offers ready ones in the tray, and records the person's press.",
                         "parameters": {"type": "object", "properties": {"action": {"type": "string", "enum": ["tick", "sync", "shape", "frames"]}}, "required": []}}

    def perform(self, action="tick", **kw):
        if action == "sync":
            return sync()
        if action == "shape":
            return shape_all()
        if action == "frames":
            fr = frames()
            return {"ok": True, "frames": len(fr), "top_gaps": list(gap_report(fr).items())[:5]}
        return tick()


if __name__ == "__main__":
    print(json.dumps(DecideAgent().perform(*(sys.argv[1:2] or ["tick"]))))
