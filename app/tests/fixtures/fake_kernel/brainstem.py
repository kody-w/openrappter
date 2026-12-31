"""A stand-in kernel with the names the Synapse worker uses. No AI, no network, no packages."""
import glob, json, os, time
import local_storage as LS
MODEL = "fake-model"; SOUL_PATH = AGENTS_PATH = None
_flight_log = []; _flight_log_file = None
_here = os.path.dirname(os.path.abspath(__file__))
def _register_shims(): pass
def _tlog_load(): pass
def _tlog_save(): open(_flight_log_file, "w").write("[]")
def run_tool_calls(tool_calls, agents, session_id=None):
    logs = []
    for tc in tool_calls:
        f = tc.get("function", {}); one = agents.get(f.get("name"))
        if not hasattr(one, "perform"): continue
        try: logs.append("[%s] %s" % (f["name"], one.perform(**json.loads(f.get("arguments") or "{}"))))
        except Exception as e: logs.append("[%s] ERROR: %s" % (f["name"], e))
    return [], logs
def _load_agent_from_file(p):
    if "def perform" not in open(p).read(): return {os.path.basename(p)[:-len("_agent.py")]: p}
    import importlib.util
    try:
        spec = importlib.util.spec_from_file_location("an_ability", p); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
        return {c.name: c for c in [m.Ability()]}
    except Exception: return {}
def load_agents(): return {}
def _signed_in():
    try: return json.load(open(os.path.join(_here, ".copilot_token")))["access_token"]
    except Exception: return ""
class R:
    def __init__(self, code, body): self.status_code, self.body, self.headers = code, body, {"Content-Type": "application/json"}
    def get_json(self): return self.body
    def get_data(self): return json.dumps(self.body).encode()
class StreamingUnsupported(Exception): pass
def get_github_token(): return _signed_in()
_copilot_token_cache = {"token": None, "endpoint": None, "expires_at": 0}
def get_copilot_token():
    tok = get_github_token()
    if tok.startswith("dead"): raise RuntimeError("Copilot auth failed (401): Bad credentials. Sign in with GitHub to retry.")
    return tok, "x"
def call_copilot(messages, tools=None):
    """As the real one: the sign-in answers, or an error with a status says why not."""
    tok, _ = get_copilot_token()
    if tok == "used-up": raise RuntimeError("429 usage limit")
    if not tok: raise RuntimeError("Not authenticated. Visit /login")
    return {"choices": [{"message": {"role": "assistant", "content": "the sign-in says " + _seen(messages[-1]["content"])}}]}, MODEL
def _seen(c): return c if isinstance(c, str) else "%d picture(s) after %s" % (sum(p["type"] == "image_url" and p["image_url"]["url"].startswith("data:image/jpeg;base64,") for p in c), c[0]["text"])
def _chat(d):
    said = d.get("user_input", "")
    if AGENTS_PATH and os.path.exists(os.path.join(AGENTS_PATH, "breaks_agent.py")): return R(500, {"error": "an ability broke this chat"})
    if not said: return R(400, {"error": "user_input is required"})
    for i, m in enumerate(d.get("conversation_history") or []):   # the real one's words
        if m.get("role") not in ("user", "assistant", "tool"): return R(400, {"error": "conversation_history[%d].role is invalid" % i})
    notes = os.path.join(LS._DATA_DIR, "notes.txt")
    word, _, rest = said.partition(" ")
    # A scripted AI: the first unused line of says.json whose words are in the question. Which account answers is real.
    script = os.path.join(_here, "says.json")
    if os.path.exists(script):
        lines = json.load(open(script))
        hit = next((l for l in lines if not l.get("used") and l["if"] in said), None)
        if hit:
            hit["used"] = said[-3000:]; json.dump(lines, open(script, "w"))
            try: call_copilot([{"role": "user", "content": "x"}])
            except Exception as e: return R(502, {"error": str(e)})
            return R(200, {"response": hit["say"] + ("" if not load_agents() else " (with abilities)"), "session_id": "s", "agent_logs": "", "model": MODEL, "voice_mode": False})
    before = d.get("conversation_history") or []
    if said.startswith("A long job is about to begin"):
        return R(200, {"response": "tides_agent.py\n- not_there_agent.py" if "tides" in said else "NONE", "session_id": "s", "agent_logs": "", "model": MODEL, "voice_mode": False})
    if "THE JOB: " in said or (before and "THE JOB: " in before[0]["content"]):   # a long job (src/play.rs): `count <n>` or `ask`
        job = (before[0]["content"] if before else said).split("THE JOB: ")[1].split("\n")[0]; turn = sum(m["role"] == "user" for m in before) + 1
        time.sleep(0.3)
        if job.startswith("count"): last = "DONE " + ",".join(sorted(load_agents())) if turn >= int(job.split()[1]) else "CONTINUE"
        elif job.startswith("watch"): last = "DONE NOTHING NEW: still 40 euros"
        elif job.startswith("leave a note"): last = "DONE 3 errands are open.\n**FOR NEXT TIME:**\nlook at the dentist"
        elif job.startswith("claim"): last = "DONE it is so" if "did not happen" in said else "DONE I read the tides"
        elif job.startswith("may I"): last = "NEEDS Shall I paint it green?" if "answered" not in said else "DONE it is green"
        elif job.startswith("ask"): last = "NEEDS the red key" if "answered" not in said else "DONE " + said.split("answered: ")[1].split(".")[0]
        else: last = "CONTINUE"; time.sleep(20)
        return R(200, {"response": "Step %d.\n%sJOB: %s" % (turn, "|||UI|||<!doctype html><html><head><title>P</title></head><body><p>%d pages</p></body></html>\n" % turn if "pages" in job else "", last), "session_id": d.get("session_id"), "agent_logs": "" if job.startswith("claim") else '[Web] {"status": "success", "url": "https://page.example/%d", "title": "Page", "text": "words"}' % min(turn, 2) if "pages" in job else "[Tides] x", "model": MODEL, "voice_mode": False})
    elif word == "sleep": time.sleep(float(rest)); out = "slept"
    elif word == "remember": open(notes, "a").write(rest + "\n"); out = "ok"
    elif word == "recall": out = open(notes).read().strip() if os.path.exists(notes) else "nothing"
    elif word == "learn":
        name, _, code = rest.partition(" ")
        open(os.path.join(AGENTS_PATH, name + "_agent.py"), "w").write(code or "# new"); out = "learned"
    elif word == "soul": out = open(SOUL_PATH).read().strip()
    elif word == "agents": out = ",".join(sorted(load_agents()))
    elif word == "use":
        name, _, args = rest.partition(" ")
        out = "\n".join(run_tool_calls([{"id": "1", "function": {"name": name, "arguments": args}}], load_agents())[1])
    elif word == "history": out = json.dumps(d.get("conversation_history", []))
    elif word == "look":   # an ability, and what it brought goes to the model
        f = {"id": "1", "function": {"name": rest.split(" ")[0], "arguments": "{}"}}
        back = run_tool_calls([f], load_agents())[1][0]
        out = call_copilot([{"role": "user", "content": said}, {"role": "assistant", "content": None, "tool_calls": [f]}, {"role": "tool", "tool_call_id": "1", "content": back}])[0]["choices"][0]["message"]["content"]
    elif word == "think":   # through the one model call, twice with an agent in between when asked for `think twice`
        msgs = [{"role": "user", "content": rest}]
        try:
            r, m = call_copilot(msgs, tools=[{"function": {"name": "Note"}}, {"function": {"name": "ManageMemory"}}, {"function": {"name": "WorkItOut"}}])
            if r["choices"][0]["message"].get("tool_calls"):
                run_tool_calls(r["choices"][0]["message"]["tool_calls"], {}); open(notes, "a").write("ran\n")
                r, m = call_copilot(msgs + [{"role": "tool", "content": "done"}])
        except Exception as e: return R(502, {"error": str(e)})
        return R(200, {"response": r["choices"][0]["message"]["content"], "session_id": d.get("session_id") or "made-up", "agent_logs": "", "model": m, "voice_mode": False})
    elif word == "given":   # a file came along: what the AI asks to read is brought to it, and then it answers
        msgs = [{"role": "user", "content": rest}]
        say = call_copilot(msgs, tools=[{"function": {"name": "ReadFile"}}])[0]["choices"][0]["message"]
        if say.get("tool_calls"):
            msgs += [say] + [{"role": "tool", "tool_call_id": c["id"], "content": json.dumps({"status": "success", "text": "inside " + json.loads(c["function"]["arguments"])["file"]})} for c in say["tool_calls"]]
            say = call_copilot(msgs, tools=[{"function": {"name": "ReadFile"}}])[0]["choices"][0]["message"]
        out = say["content"]
    elif word == "when":   # with the words that stand before every talk
        out = call_copilot([{"role": "system", "content": "Soul."}, {"role": "user", "content": rest}])[0]["choices"][0]["message"]["content"]
    elif word == "mention":   # the same, with the memory at hand
        out = call_copilot([{"role": "system", "content": "Soul."}, {"role": "user", "content": rest}], tools=[{"type": "function", "function": {"name": "ManageMemory"}}])[0]["choices"][0]["message"]["content"]
    elif word == "then":   # the talk so far, and then this
        out = call_copilot(before + [{"role": "user", "content": rest}])[0]["choices"][0]["message"]["content"]
    elif word == "break": return R(502, {"error": "Copilot usage limit reached"})
    else: out = "you said " + said
    return R(200, {"response": out, "session_id": d.get("session_id") or "made-up", "agent_logs": out if word == "use" else "[%s] %s" % (f["function"]["name"], back) if word == "look" else "", "model": MODEL, "voice_mode": False})
class C:
    def __enter__(self): return self
    def __exit__(self, *a): return False
    def post(self, path, json=None, environ_base=None): return _chat(json)
    def open(self, path, method="GET", **k):
        if path == "/health": return R(200, {"status": "ok" if _signed_in() and not _signed_in().startswith("dead") else "unauthenticated", "version": "0.0.1", "model": MODEL, "agents": sorted(load_agents()), "copilot": "pending"})
        if path == "/agents": return R(200, {"files": [{"filename": os.path.basename(p)} for p in sorted(glob.glob(os.path.join(AGENTS_PATH, "*_agent.py")))]})
        return R(404, {"error": "not found"})
class app:
    @staticmethod
    def test_client(): return C()
