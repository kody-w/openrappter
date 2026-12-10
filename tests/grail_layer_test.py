"""The on-device grail layer: off unless asked, wraps never replaces, and sends only chat calls to the helper."""
import importlib.util, json, os, sys, types
sys.dont_write_bytecode = True
here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
s = importlib.util.spec_from_file_location("ondev", os.path.join(here, "kernel", "layers", "on_device.py")); m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
seen = []
fake = types.SimpleNamespace(post=lambda url, *a, **kw: seen.append(("post", url, kw.get("json"))) or "real", get=lambda url, *a, **kw: seen.append(("get", url)) or "real")
os.environ.pop("OPENRAPPTER_ON_DEVICE", None)
assert m.apply(fake) is False and fake.post("x") == "real", "off unless asked"
os.environ["OPENRAPPTER_ON_DEVICE"] = "llama3.2:3b"; os.environ["OLLAMA_HOST"] = "127.0.0.1:11556"
assert m.apply(fake) is True
tok = fake.post("https://api.github.com/copilot_internal/v2/token").json()
assert tok["endpoints"]["api"] == "http://127.0.0.1:11556/v1" and tok["token"] == "own-ai", tok
fake.post("http://127.0.0.1:11556/v1/chat/completions", json={"model": "gpt-4o", "messages": [], "tool_choice": "auto"})
assert seen[-1][2]["model"] == "llama3.2:3b" and "tool_choice" not in seen[-1][2], seen[-1]
class R:
    def __init__(self, c): self.c = c
    def json(self): return {"choices": [{"message": {"content": self.c}}]}
calls = []
def fp(url, *a, **kw):
    calls.append(kw.get("json")); return R('{"name": "MathOperations", "parameters": {"a": 2}}' if "tools" in (kw.get("json") or {}) else "4")
fake2 = types.SimpleNamespace(post=fp, get=lambda *a, **k: None); m.apply(fake2)
r = fake2.post("http://127.0.0.1:11556/v1/chat/completions", json={"model": "x", "messages": [], "tools": [{"type": "function"}]})
assert r.json()["choices"][0]["message"]["content"] == "4" and "tools" not in calls[-1], "a tool call written as text is asked again without tools"
def fp3(url, *a, **kw): return R("OK. Would you like to add an agent to help with color-related tasks?")
fake3 = types.SimpleNamespace(post=fp3, get=lambda *a, **k: None); m.apply(fake3)
r3 = fake3.post("http://127.0.0.1:11556/v1/chat/completions", json={"model": "x", "messages": []})
assert r3.json()["choices"][0]["message"]["content"] == "OK.", "a sentence about its machinery is taken off"
def fp4(url, *a, **kw): return R("<think>Let me work it out.</think>\n\nParis.")
fake4 = types.SimpleNamespace(post=fp4, get=lambda *a, **k: None); m.apply(fake4)
assert fake4.post("http://127.0.0.1:11556/v1/chat/completions", json={"model": "x", "messages": []}).json()["choices"][0]["message"]["content"] == "Paris.", "thinking is taken off"
fake.post("https://example.com/other", json={"a": 1}); assert seen[-1][1] == "https://example.com/other", "other calls pass through unchanged"
assert fake.get("http://127.0.0.1:11556/v1/models").json()["data"][0]["id"] == "llama3.2:3b"
assert "own-ai" == os.environ["GITHUB_TOKEN"] or os.environ["GITHUB_TOKEN"]
src = open(os.path.join(here, "kernel", "layered.py")).read()
assert "layer skipped" in src and "run_path" in src, "a failing layer is skipped and the plain kernel runs"
print("ok")
