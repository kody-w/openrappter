"""UsageLeft: how many chats are left this month, when they may run out, and what still works after.
Drop into any Brainstem agents/ folder. Reads the sign-in GitHub gave this Brainstem; never shows or saves it."""
import datetime as dt
import json
import os
import urllib.request

try:
    from agents.basic_agent import BasicAgent
except Exception:
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            self.name, self.metadata = name, metadata

FREE_CHATS = 50  # GitHub's published Free plan figure; used only when GitHub does not answer (estimate)
# Observed 2026-12-09 on a Brainstem with no model signed in: these answered.
STILL_WORKS = ["tell the time", "remember things for you", "check your free space"]
STILL = "I can still tell the time, remember things for you, and check your free space"


def _day(d):
    n = d.day
    suf = "th" if 11 <= n % 100 <= 13 else {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")
    return d.strftime("%b ") + str(n) + suf


# The owner's own wording (2026-12-09), used verbatim. "on device model of your choice" is the one owner-approved use of "model".
OWNER_PHRASE = "on device model of your choice"
# The "Set one up" offer is real: the switch controller sets up a helper on this computer (Ollama).
SET_ONE_UP = "switch"


def out_line(until):
    return ("You've used all your free AI for this month. I'll keep working with limited intelligence until %s "
            "unless you have me set up an %s. I can still tell the time, remember things for you, and check your free space."
            % (until, OWNER_PHRASE))


HERE = os.path.dirname(os.path.abspath(__file__))
STORE = os.path.join(HERE, "usage_left.json")
# Measured cost of one ask per helper, in percent of the month (MPG writes this). Details only.
COST_FILE = os.path.join(HERE, "usage_left_costs.json")


def _d(s):
    return dt.date.fromisoformat(s[:10])


def _nice(d):
    return d.strftime("%b ") + str(d.day)


def line(s, hist, today, local_asks=0):
    """Plain line from a simple count (used when GitHub gives no percent, or as my own estimate)."""
    if not s:
        if not local_asks:
            # Nothing counted and GitHub silent: say so, never a made-up "0%" (climb 2026-12-13).
            return ("I can't see how much free AI you've used right now: GitHub didn't answer. "
                    "I keep working, and I tell you if it runs out.")
        used = min(100, round(100.0 * local_asks / FREE_CHATS))
        return ("By my own count you've used about %d%% of your free AI for this month. "
                "After that I keep working with limited intelligence until next month." % used)
    c = s["chat"]
    if c.get("unlimited") or c.get("entitlementRequests") == -1:
        return "You have no limit on your AI this month."
    rem, ent = int(c["remaining"]), int(c["entitlement"])
    reset = _d(s["reset"]) if s.get("reset") else None
    used = 100.0 * (ent - rem) / ent if ent else 100.0
    return plain(used, [(d, 100.0 * (ent - r) / ent) for d, r in hist] if ent else [], today, reset)


def plain(used, hist, today, reset):
    until = _day(reset) if reset else "next month"
    if used >= 100:
        return out_line(until)
    pace = " At this pace it lasts until it resets."
    pts = sorted((_d(d), u) for d, u in hist if u <= used)
    if pts and (today - pts[0][0]).days >= 1:
        per_day = (used - pts[0][1]) / (today - pts[0][0]).days
        if per_day > 0:
            out = today + dt.timedelta(days=int((100 - used) / per_day))
            if not reset or out < reset:
                pace = " At this pace it runs out in about %d days, around %s." % (max(1, (out - today).days), _nice(out))
    warn = "Almost out: y" if used > 90 else "Y"
    return "%sou've used %s%% of your free AI for this month.%s After that I keep working with limited intelligence until %s." % (warn, _pct(used), pace, until)

def _pct(x):
    return ("%.1f" % x).rstrip("0").rstrip(".")


def model_line(s, models, current, hist, today, costs):
    c = s.get("chat") or {}
    if c.get("unlimited") or c.get("entitlementRequests") == -1:
        return "You have no limit on your AI this month."
    reset = _d(s["reset"]) if s.get("reset") else None
    return plain(float((s.get("chat") or {}).get("percent_used") or 0), hist, today, reset)


def details(s, models, current, costs):
    """For people who open Details: which helper is used, and what one ask costs. Never shown by default."""
    prem = s.get("premium_interactions") or {}
    m = next((x for x in models if x["id"] == current), None)
    in_plan = not (m and (m.get("policy") == "disabled" or (m.get("is_premium") and int(prem.get("entitlement") or 0) <= 0)))
    return {"current": current, "in_plan": in_plan, "use": current if in_plan else "gpt-4o",
            "per_ask_percent": costs.get(current if in_plan else "gpt-4o"),
            "inline_percent_used": (s.get("completions") or {}).get("percent_used")}

def _days(now):
    d = now.get("days_left")
    return (" At this pace it runs out in about %d days." % d) if d else ""

def moments(st, now, current, cheap, until):
    """The quiet habit: returns the lines worth saying now (each moment once per month) and the new state."""
    st = dict(st or {}); said = set(st.get("said", [])); lines = []
    if st.get("month") and st["month"] != now["month"]:
        if "out" in said or "90" in said or "75" in said or "50" in said:
            lines.append("You're back to full: your free AI for this month has reset.")
        said = set()
    used = now["used"]
    if used >= 100:
        if "out" not in said:
            lines.append(out_line(until))
        said |= {"out", "90", "75", "50"}
    elif used >= 90:
        if "90" not in said:
            lines.append("Heads up: you've used 90% of your free AI for this month." + _days(now))
        said |= {"90", "75", "50"}
    elif used >= 75:
        if "75" not in said:
            lines.append("You've used 75% of your free AI for this month." + _days(now))
        said |= {"75", "50"}
    elif used >= 50:
        if "50" not in said:
            lines.append("You've used half of your free AI for this month." + _days(now))
        said.add("50")
    if not now.get("model_ok", True) and used < 100 and ("switch:" + current) not in said:
        lines.append("I switched to a lighter helper so your free AI lasts longer.")
        said.add("switch:" + current)
    st.update(month=now["month"], said=sorted(said))
    return lines, st


def _github_sign_in():
    t = os.getenv("GITHUB_TOKEN", "").strip()
    if not t:
        raw = open(os.path.join(os.path.expanduser("~"), ".openrappter", "kernel", "src", "rapp_brainstem", ".copilot_token")).read().strip()
        try:
            t = json.loads(raw).get("access_token")
        except Exception:
            t = raw
    return t


def _get(url, auth):
    req = urllib.request.Request(url, headers={"Authorization": auth, "Editor-Version": "vscode/1.95.0",
                                               "Copilot-Integration-Id": "vscode-chat"})
    return json.load(urllib.request.urlopen(req, timeout=15))


def fetch_github():
    """Allowance per pool, plus each model's billing fields. Keeps only non-secret fields.
    OPENRAPPTER_USAGE_FIXTURE names a file that stands in for GitHub's answer (proofs and tests only)."""
    fx = os.getenv("OPENRAPPTER_USAGE_FIXTURE", "").strip()
    if fx: return json.load(open(fx, encoding="utf-8"))
    t = _github_sign_in()
    d = _get("https://api.github.com/copilot_internal/user", "token " + t)
    out = {"reset": d.get("quota_reset_date"), "plan": d.get("access_type_sku")}
    # Unofficial source (copilot_internal/user). Mapped to the names the official Copilot SDK uses
    # (account.getQuota quotaSnapshots: entitlementRequests, usedRequests, remainingPercentage, resetDate).
    # The supported path (github-copilot-sdk) needs the Copilot CLI installed, which a plain Brainstem does not have.
    for k, q in (d.get("quota_snapshots") or {}).items():
        ent = -1 if q.get("unlimited") else q.get("entitlement")
        pr = q.get("percent_remaining")
        out[k] = {"entitlementRequests": ent, "usedRequests": (None if ent in (None, -1) or q.get("remaining") is None else ent - q["remaining"]),
                  "remainingPercentage": pr, "resetDate": d.get("quota_reset_date"),
                  "remaining": q.get("remaining"), "entitlement": q.get("entitlement"), "unlimited": bool(q.get("unlimited")),
                  "percent_used": round(100 - pr, 1) if pr is not None else None}
    out["source"] = "unofficial: copilot_internal/user"
    models = []
    try:
        sess = _get("https://api.github.com/copilot_internal/v2/token", "token " + t)
        api = (sess.get("endpoints") or {}).get("api", "https://api.githubcopilot.com")
        for m in _get(api + "/models", "Bearer " + sess["token"]).get("data", []):
            if (m.get("capabilities") or {}).get("type") != "chat":
                continue
            b = m.get("billing") or {}
            models.append({"id": m.get("id"), "name": m.get("name"), "is_premium": b.get("is_premium"),
                           "multiplier": b.get("multiplier"), "policy": (m.get("policy") or {}).get("state")})
    except Exception:
        pass
    out["models"] = models
    return out


def is_free(s):
    return "free" in str((s or {}).get("plan") or "").lower()


def current_model():
    try:
        port = os.getenv("PORT", "7071")
        return json.load(urllib.request.urlopen("http://127.0.0.1:%s/health" % port, timeout=3)).get("model")
    except Exception:
        m = os.getenv("GITHUB_MODEL", "").strip()
        return m if m and m != "auto" else "gpt-4o"


class UsageLeftAgent(BasicAgent):
    def __init__(self, fetch=fetch_github, today=dt.date.today, store=STORE):
        self.name = "UsageLeft"
        self.metadata = {
            "name": self.name,
            "description": "Tells the person how many chats they have left this month, when they may run out, "
                           "and what still works after. Call it when they ask how much they have left, about limits, "
                           "or why answers stopped.",
            "parameters": {"type": "object", "properties": {"action": {"type": "string", "enum": ["left", "watch"]}}, "required": []},
        }
        self.fetch, self.today, self.store = fetch, today, store
        super().__init__(name=self.name, metadata=self.metadata)

    def _load(self):
        try:
            return json.load(open(self.store))
        except Exception:
            return {"hist": [], "local_asks": 0}

    def perform(self, action="left", **kw):
        if action == "watch":
            return self._watch(kw.get("model"))
        st = self._load() if self.store else {"hist": [], "local_asks": 0}
        try:
            s = self.fetch()
        except Exception:
            s = None
        today = self.today()
        if s and s.get("history"):
            st["hist"] = [list(h) for h in s["history"]]
        if s:
            month = today.isoformat()[:7]
            st["hist"] = [h for h in st["hist"] if h[0][:7] == month][-60:] + [[today.isoformat(), s["chat"].get("percent_used") or 0]]
        if self.store:
            try:
                os.makedirs(os.path.dirname(self.store), exist_ok=True)
                json.dump(st, open(self.store, "w"))
            except Exception:
                pass
        hist = [tuple(h) for h in st["hist"]]
        if s and s.get("models"):
            try:
                costs = json.load(open(COST_FILE))
            except Exception:
                costs = {}
            msg = model_line(s, s["models"], kw.get("model") or current_model(), hist, today, costs)
        else:
            msg = line(s, hist, today, st.get("local_asks", 0))
        return json.dumps({"line": msg, "remaining": s["chat"].get("remaining") if s else None,
                           "of": s["chat"].get("entitlement") if s else None,
                           "resets": s.get("reset") if s else None, "estimate": not s,
                           "pools": {k: v for k, v in (s or {}).items() if isinstance(v, dict)},
                           "models": (s or {}).get("models", []),
                           "details": details(s, s.get("models") or [], kw.get("model") or current_model(), self._costs()) if s else None})

    def _costs(self):
        try:
            return json.load(open(COST_FILE))
        except Exception:
            return {}

    def _watch(self, model=None):
        # Free and Student plans pick the helper automatically, so switching to save is only for paid plans.
        """Run between turns (at most hourly). Returns lines to say; an empty list means stay quiet."""
        st = self._load() if self.store else {}
        try:
            s = self.fetch()
        except Exception:
            return json.dumps({"say": []})
        today = self.today()
        models = s.get("models") or []
        cur = model or current_model()
        m = next((x for x in models if x["id"] == cur), None)
        ok = not (m and (m.get("policy") == "disabled" or (m.get("is_premium") and int((s.get("premium_interactions") or {}).get("entitlement") or 0) <= 0)))
        if is_free(s):
            ok = True
        cheap = "gpt-4o"
        reset = _d(s["reset"]) if s.get("reset") else None
        used = float((s.get("chat") or {}).get("percent_used") or 0); days_left = None
        pts = sorted((_d(h[0]), h[1]) for h in (s.get("history") or st.get("hist") or []) if h[1] <= used)
        if pts and (today - pts[0][0]).days >= 1 and used > pts[0][1]:
            days_left = max(1, int((100 - used) / ((used - pts[0][1]) / (today - pts[0][0]).days)))
        now = {"used": used, "month": today.isoformat()[:7], "model_ok": ok, "days_left": days_left}
        lines, st["watch"] = moments(st.get("watch"), now, cur, cheap, _day(reset) if reset else "next month")
        if self.store:
            try:
                os.makedirs(os.path.dirname(self.store), exist_ok=True)
                json.dump(st, open(self.store, "w"))
            except Exception:
                pass
        return json.dumps({"say": lines, "use_model": cheap if not ok else cur})
