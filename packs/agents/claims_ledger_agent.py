"""claims_ledger_agent.py: the run's claims ledger. Every check, and every refusal, is written down and shipped.

A refusal is a first-class entry ("REJECTED: link 404", "REJECTED: number unsupported"), not a silent drop.
The summary is always "n checked / m rejected" for this run; it never says "0 lies". The ledger lives in
<home>/memory/runs/<run_id>.json; action=close also writes LEDGER.md and ledger.json next to the run's outputs.
Standard library only.
"""
import datetime
import json
import os

try:
    from agents.basic_agent import BasicAgent
except Exception:  # comes up alone, with nothing around it
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            pass

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/claims_ledger_agent",
    "version": "1.0.0",
    "display_name": "Claims Ledger",
    "description": "Keeps the run's claims ledger: every claim checked, every refusal shown, n checked / m rejected.",
    "tags": ["verify", "ledger", "company"],
    "requires_env": [],
    "example_call": "Close the ledger for this run.",
}


def now_iso():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def path(home, run_id):
    return os.path.join(home or os.getcwd(), "memory", "runs", f"{run_id}.json")


def load(home, run_id):
    try:
        with open(path(home, run_id), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {"run_id": run_id, "opened": now_iso(), "entries": [], "status": "open"}


def save(home, ledger):
    p = path(home, ledger["run_id"])
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8") as f:
        json.dump(ledger, f, indent=1, ensure_ascii=False)


def entry(kind, claim, ok, why="", evidence=""):
    e = {"kind": kind, "claim": claim, "status": "verified" if ok else "rejected"}
    if evidence:
        e["evidence"] = evidence
    if not ok:
        e["why"] = why or "no evidence"
        e["shown"] = f"REJECTED: {e['why']}"
    return e


def tally(ledger):
    es = ledger["entries"]
    return {"checked": len(es), "verified": sum(e["status"] == "verified" for e in es),
            "rejected": sum(e["status"] == "rejected" for e in es)}


def summary(ledger):
    t = tally(ledger)
    return f"{t['checked']} checked / {t['rejected']} rejected"


def markdown(ledger):
    t = tally(ledger)
    out = [f"# Claims ledger: run {ledger['run_id']}", "",
           f"**{summary(ledger)}** ({t['verified']} verified). Status: {ledger['status']}."]
    if ledger.get("spend"):
        s = ledger["spend"]
        out.append(f"Spend: ${s['usd']:.2f} of ${s['cap_usd']:.2f} cap, {s['seconds']:.0f}s of {s['cap_seconds']:.0f}s.")
    out += ["", "| # | Kind | Claim | Result |", "|---|---|---|---|"]
    for i, e in enumerate(ledger["entries"], 1):
        res = "verified" + (f" ({e['evidence']})" if e.get("evidence") else "") if e["status"] == "verified" else e["shown"]
        out.append(f"| {i} | {e['kind']} | {e['claim'].replace('|', '/')} | {res.replace('|', '/')} |")
    out += ["", "A rejection means the pack refused to ship that claim. Nothing here was sent anywhere."]
    return "\n".join(out) + "\n"


def footer(ledger):
    return f"Claims ledger (run {ledger['run_id']}): {summary(ledger)}. See LEDGER.md."


class ClaimsLedgerAgent(BasicAgent):
    def __init__(self):
        self.name = "ClaimsLedger"
        self.metadata = {
            "name": self.name,
            "description": ("The run's claims ledger. action=add with run_id and entries [{kind, claim, ok, why, "
                            "evidence}]; action=close with run_id, status, spend and out_dir writes LEDGER.md and "
                            "ledger.json; action=show returns the ledger. Refusals show as 'REJECTED: <why>'."),
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["add", "close", "show"]},
                "run_id": {"type": "string"}, "entries": {"type": "array", "items": {"type": "object"}},
                "pitch": {"type": "string"}, "status": {"type": "string"}, "spend": {"type": "object"},
                "out_dir": {"type": "string"},
                "next": {"type": "array", "items": {"type": "string"}, "description": "close: what's next."}},
                "required": ["action", "run_id"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="show", run_id="", entries=None, pitch="", status="", spend=None, out_dir="", next=None, home=None, **kwargs):
        try:
            if not run_id:
                raise ValueError("run_id is required")
            led = load(home, run_id)
            if pitch:
                led["pitch"] = pitch
            if action == "add":
                new = [entry(e.get("kind", "claim"), e["claim"], bool(e.get("ok")), e.get("why", ""), e.get("evidence", ""))
                       for e in (entries or [])]
                led["entries"] += new
                save(home, led)
                result = {"added": len(new), "rejected": [e["shown"] for e in new if e["status"] == "rejected"],
                          "summary": summary(led)}
            elif action == "close":
                led.update(status=status or "done", closed=now_iso())
                if spend:
                    led["spend"] = spend
                if next:
                    led["next"] = list(next)
                save(home, led)
                files = []
                if out_dir:
                    os.makedirs(out_dir, exist_ok=True)
                    for name, text in (("LEDGER.md", markdown(led)), ("ledger.json", json.dumps(led, indent=1, ensure_ascii=False))):
                        with open(os.path.join(out_dir, name), "w", encoding="utf-8") as f:
                            f.write(text)
                        files.append(os.path.join(out_dir, name))
                result = {"summary": summary(led), "tally": tally(led), "status": led["status"], "files": files}
            else:
                result = dict(led, summary=summary(led))
        except Exception as e:
            result = {"error": f"{type(e).__name__}: {e}"}
        return json.dumps(result, ensure_ascii=False)
