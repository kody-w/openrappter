"""Teach: turn a miss into a saved chat, while a model is available. The model only WRITES the saved chat (which
agent, which steps, which details to ask the person for); it never runs anything. The saved chat is kept only if
(1) the offline path now picks it for that ask and (2) a real replay runs every step as saved.

    python3 teach.py <apps folder> <mind url> <ask> <model answer> [more agent folders...]  -> one JSON line
"""
import json, os, re, shutil, sys, urllib.request
from pathlib import Path
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import engine


def agents(roots):
    out = {}
    for root in roots:
        for d, mf, ws in engine.apps(root):
            if d.name.startswith("taught-"): continue
            for t in ws["turns"]:
                for c in t.get("agent_calls", [])[:1]:
                    a = engine.load_agent(d, c)
                    out[a.__class__.__name__] = (engine.agent_file(d, c), mf, a.metadata or {})
    return out


def ask_mind(url, prompt):
    req = urllib.request.Request(url.rstrip("/") + "/chat", json.dumps({"user_input": prompt}).encode(), {"content-type": "application/json"})
    return json.loads(urllib.request.urlopen(req, timeout=240).read()).get("response", "")


def prompt_for(ask, answer, catalog):
    lines = [f"- {name}: {meta.get('description', '')} parameters: {json.dumps(meta.get('parameters', {}).get('properties', {}))}" for name, (_, _, meta) in catalog.items()]
    return ("You are writing a saved chat for an assistant that has NO model at run time. It can only run these agents:\n"
            + "\n".join(lines) + f"\n\nThe person asked: {ask!r}\nA model answered: {answer[:800]!r}\n\n"
            "If one of these agents can do this job, reply with ONLY a JSON object, no other words:\n"
            '{"name": "short plain name", "summary": "one plain sentence", "turns": [{"role": "user", "content": "<the ask, general, no file paths>"}, '
            '{"role": "assistant", "content": "", "agent_calls": [{"name": "<AgentClassName>", "args": {"<param>": <fixed value> or {"ask": "<plain question for the person>", "example": "<example answer>"}}}]}]}\n'
            "Use a fixed value only when every person would want the same; ask for anything that depends on the person (files, folders, choices). "
            "For a file, the example is a path that exists. Up to 3 user/assistant pairs. If no agent fits, reply NONE.")


def main(apps_root, url, ask, answer, *more):
    catalog = agents([apps_root, *more])
    if not catalog: return {"kept": False, "why": "no agents"}
    raw = ask_mind(url, prompt_for(ask, answer, catalog))
    m = re.search(r"\{.*\}", raw, re.S)
    if not m or raw.strip().upper().startswith("NONE"): return {"kept": False, "why": "no agent fits"}
    try: ws = json.loads(m.group(0))
    except Exception: return {"kept": False, "why": "not a saved chat"}
    calls = [t["agent_calls"][0] for t in ws.get("turns", []) if t.get("agent_calls")]
    if not calls or any(c.get("name") not in catalog for c in calls) or len({c["name"] for c in calls}) != 1:
        return {"kept": False, "why": "names an agent that isn't here"}
    src, _, meta = catalog[calls[0]["name"]]
    allowed = set(meta.get("parameters", {}).get("properties", {}))
    if any(set(c.get("args", {})) - allowed for c in calls): return {"kept": False, "why": "uses a detail the agent doesn't have"}
    # Merge: a taught chat already doing the same job (same agent, same steps, same details) just learns this
    # new way of asking, instead of a near-copy being added beside it.
    shape = lambda turns: [(c["name"], sorted(c.get("args", {}))) for t in turns if t.get("agent_calls") for c in t["agent_calls"][:1]]
    for dd, mf, w in engine.apps(apps_root):
        if dd.name.startswith("taught-") and shape(w["turns"]) == shape(ws["turns"]):
            mf["description"] = (mf.get("description", "") + " | " + ask)[-2000:]
            if isinstance(dd, engine.Saved): w["manifest"] = mf; dd.path.write_text(json.dumps(w, indent=1))
            else: (dd / "manifest.json").write_text(json.dumps(mf))
            return {"kept": True, "app": dd.name, "merged": True, "steps": len(calls)}
    slug = "taught-" + (re.sub(r"[^a-z0-9]+", "-", ws.get("name", "chat").lower()).strip("-")[:40] or "chat")
    h = engine.sha(src)
    st = engine.store(apps_root); st.mkdir(parents=True, exist_ok=True)
    (st / f"{h[:16]}.py").write_bytes(Path(src).read_bytes())
    for t in ws["turns"]:
        for c in t.get("agent_calls", []): c["agent_sha256"] = h
    out = Path(apps_root) / f"{slug}.brainstem.json"
    out.write_text(json.dumps({"brainstem_version": "openrappter", "session_id": slug, "manifest": {"name": ws.get("name", "Saved chat"),
        "summary": ws.get("summary", ""), "description": ask, "taught": True}, "turns": ws["turns"]}, indent=1))
    d = engine.Saved(out)
    # Check 1: the offline path now picks it for this ask.
    path = engine._path_in(ask)
    best = max(((engine.score(ask, mf, w, path), dd.name) for dd, mf, w in engine.apps(apps_root)), default=(0, ""))
    # Check 2: a real replay runs every step as saved (examples stand in for the person's answers).
    try: lines, _, ran = engine.replay(d, json.loads(out.read_text()), path)
    except Exception as e: lines, ran = [str(e)], -1
    if best[1] != slug or ran != len(calls):
        out.unlink(); return {"kept": False, "why": f"failed its check (picked: {best[1] == slug}, steps ran: {ran} of {len(calls)})"}
    return {"kept": True, "app": slug, "steps": len(calls)}


if __name__ == "__main__":
    try: print(json.dumps(main(*sys.argv[1:])))
    except Exception as e: print(json.dumps({"kept": False, "why": f"{type(e).__name__}: {e}"}))
