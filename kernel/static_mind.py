"""The creature before sign-in: no model, only saved chats (working sets, RAPP paper part 4).
A saved chat records which agent ran on each turn and with what; replaying it runs the same agent files again on the
person's own file, with no model choosing anything. Signing in lights up the real mind; this stays as the floor.

    python3 static_mind.py <apps folder> "<the person's words>"   -> one JSON line: {"text", "app", "ran", "of"}
"""
import importlib.util, json, os, re, sys, types
from pathlib import Path

SIGN_IN = "Sign in once and I can understand anything you say, not just these."


class BasicAgent:
    def __init__(self, name=None, metadata=None):
        self.name, self.metadata = name, metadata or {}


def shims():
    """Agent files import their base by one of a few names; answer to all of them, as a Brainstem does."""
    for n in ("basic_agent", "agents", "agents.basic_agent", "openrappter", "openrappter.agents", "openrappter.agents.basic_agent"):
        if n not in sys.modules:
            m = types.ModuleType(n); m.BasicAgent = BasicAgent; m.__path__ = []; sys.modules[n] = m


def load_agent(d):
    shims()
    spec = importlib.util.spec_from_file_location(f"app_{d.name}", d / "agent.py")
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    found = [v for v in vars(m).values() if isinstance(v, type) and v.__module__ == m.__name__ and hasattr(v, "perform")
             and v.__name__.endswith("Agent") and v.__name__ != "BasicAgent"]
    return found[-1]()


def apps(root):
    root = Path(root)
    for d in sorted(root.iterdir()) if root.is_dir() else []:
        if all((d / f).exists() for f in ("working_set.json", "agent.py", "manifest.json")):
            yield d, json.loads((d / "manifest.json").read_text()), json.loads((d / "working_set.json").read_text())


def words(s):
    return set(re.findall(r"[a-z]{3,}", s.lower()))


# Everyday words a person uses, mapped to the words store apps use about themselves.
SAME = {"spreadsheet": "csv", "sheet": "csv", "excel": "csv", "rows": "csv", "journal": "thought", "diary": "thought",
        "private": "secrets", "secret": "secrets", "password": "secrets", "passwords": "secrets"}


def score(said, m, ws, path):
    w = words(said); w |= {SAME[x] for x in w if x in SAME}
    about = words(" ".join([m.get("name", ""), m.get("summary", ""), m.get("description", "")]
                           + [t["content"] for t in ws["turns"] if t.get("role") == "user"]))
    s = len(w & about)
    if path and Path(path).suffix.lstrip(".").lower() in about: s += 3
    return s


def dig(o, path):
    for part in path.split("."):
        if part.endswith("[]"): o = list(o.get(part[:-2], []))
        elif isinstance(o, list): o = [x.get(part) for x in o]
        else: o = o.get(part)
    return o


def plain(ans):
    if not isinstance(ans, dict): return str(ans)
    if ans.get("status") == "error": return "couldn't: " + str(ans.get("error") or ans.get("message") or "it failed")
    out = []
    for k, v in ans.items():
        if k in ("status", "note", "delimiter", "matched_on", "profile", "issues") or k.endswith("_count"): continue
        if isinstance(v, (int, float)) and not isinstance(v, bool): out.append(f"{v} {k.replace('_', ' ')}")
        elif isinstance(v, list) and v and all(isinstance(x, dict) and isinstance(x.get("key"), dict) for x in v):
            names = sorted({", ".join(map(str, x["key"].values())) for x in v})
            out.append(f"{len(v)} {k.replace('_', ' ')} ({'; '.join(names[:5])})")
        elif isinstance(v, list): out.append(f"{len(v)} {k.replace('_', ' ')}")
    if "clean" in ans: out.append("no broken rows" if ans["clean"] else "some broken rows")
    return ", ".join(out[:5]) or "done"


def replay(d, ws, path):
    """Run every recorded step again. Files come from the person (else the shipped sample), wired values from earlier
    steps, the rest as recorded. Returns the lines, whether the sample was used, and how many steps ran."""
    agent = load_agent(d)
    steps = [t for t in ws["turns"] if t.get("agent_calls")]
    asks = [t["content"] for t in ws["turns"] if t.get("role") == "user"]
    done, lines, used_sample = [], [], False
    for i, turn in enumerate(steps):
        call = turn["agent_calls"][0]; kw = {}
        for k, v in call["args"].items():
            if isinstance(v, dict) and "from" in v:
                kw[k] = done[v["from"]].get(v["arg"], "")
            elif isinstance(v, dict):
                ex = str(v.get("example", ""))
                if ex.startswith("samples/") or os.path.isfile(ex):
                    if path: kw[k] = path
                    else: kw[k] = str(d / ex) if ex.startswith("samples/") else ex; used_sample = True
                elif "pick" in v:
                    choices = [str(x) for x in (dig(done[v["pick"]]["_ans"], v["at"]) or [])] if v["pick"] < len(done) else []
                    kw[k] = ex if ex in choices else ""
                else:
                    kw[k] = ex
            else:
                kw[k] = v
        kw = {k: x for k, x in kw.items() if x != ""}
        out = agent.perform(**kw)
        try: ans = json.loads(out) if isinstance(out, str) else out
        except Exception: ans = out
        done.append(dict(kw, _ans=ans, _agent=agent.__class__.__name__, _ok=not (isinstance(ans, dict) and ans.get("status") == "error")))
        lines.append(f"- {asks[i] if i < len(asks) else call['name']}: {plain(ans)}")
    # The check (paper part 4): the same agents ran, in the same order, as in the saved chat, and none failed.
    want = [t["agent_calls"][0]["name"] for t in steps]; ran = [x["_agent"] for x in done]
    same = ran == want and all(x["_ok"] for x in done)
    lines.append(f"The same {len(steps)} steps ran as in the saved chat." if same else "A step did not run as saved, so look again before trusting this.")
    return lines, used_sample, sum(1 for x, w in zip(done, want) if x["_agent"] == w and x["_ok"])


def main(root, said):
    m = re.search(r"(/[^\s'\"]+\.[A-Za-z0-9]+)", said)
    path = m.group(1) if m and os.path.isfile(m.group(1)) else None
    found = sorted(((score(said, mf, ws, path), d, mf, ws) for d, mf, ws in apps(root)), key=lambda x: -x[0])
    if not found or found[0][0] < 1:
        can = ", ".join(f"{mf['name']} ({mf.get('summary', '')[:70].rstrip('.')})" for _, _, mf, _ in found[:3]) or "nothing yet"
        return {"text": f"Before you sign in I can already do this on your computer: {can}. Say which, and give me a file if it needs one.\n\n{SIGN_IN}",
                "app": None, "ran": 0, "of": 0}
    _, d, mf, ws = found[0]
    lines, sample, n = replay(d, ws, path)
    head = f"{mf['name']} on " + ("its sample file (give me yours to use your own)" if sample else Path(path).name) + ":"
    return {"text": "\n".join([head] + lines + ["", SIGN_IN]), "app": mf["name"], "ran": n, "of": len([t for t in ws["turns"] if t.get("agent_calls")])}


if __name__ == "__main__":
    try:
        print(json.dumps(main(sys.argv[1], sys.argv[2])))
    except Exception as e:
        print(json.dumps({"text": f"I couldn't do that one before sign-in ({type(e).__name__}). {SIGN_IN}", "app": None, "ran": 0, "of": 0}))
