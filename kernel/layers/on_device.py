"""Grail layer (staging): lets the pinned kernel think with the helper on this computer (Ollama) instead of Copilot.
Wrap, never replace: it wraps the kernel's web calls in memory and changes no file. It is on only when the mind was
started with OPENRAPPTER_ON_DEVICE=<helper name> (switch does this). Anything it cannot handle goes to the real call
unchanged, and if apply() fails the plain grail runs. Remove this file and nothing else changes.
Lesson from Ollama: it serves the same chat shape as the cloud (/v1/chat/completions, tools included), so the kernel's
own tool loop, memory and agents all keep working."""
import json, os, time

def _ollama():
    return "http://" + os.environ.get("OLLAMA_HOST", "127.0.0.1:11434").replace("http://", "")

class _Resp:
    """The small part of a requests response the kernel reads."""
    def __init__(self, status, data=None, raw=None):
        self.status_code, self._data = status, data
        self.text = json.dumps(data) if data is not None else (raw or "")
        self.encoding = "utf-8"; self.headers = {"content-type": "application/json"}
    def json(self): return self._data
    def raise_for_status(self):
        if self.status_code >= 400:
            import requests; raise requests.HTTPError("%s" % self.status_code, response=self)

# Small helpers narrate their machinery ("That's the ManageMemory agent responding"). One plain rule, last in line.
PLAIN = ("Answer the person directly in plain words. Never mention agents, tools, functions, memory systems or JSON. "
         "If a tool gave you the answer, just say the answer.")

MACHINE = ("agent", "tool call", "function", "json", "deploy", "managememory", "contextmemory")

def _clean(r):
    """Some helpers put their role name in front of the answer ("assistant\n\nOK."), or add a sentence about their
    machinery ("Would you like to add an agent...?"). Take those off; keep the answer."""
    try:
        d = r.json(); m = (d.get("choices") or [{}])[0].get("message") or {}
        t = (m.get("content") or "").strip()
        if not t or m.get("tool_calls"): return r
        import re
        t = re.sub(r"(?s)<think>.*?</think>", "", t).strip()   # some helpers (qwen3) show their thinking first
        if t.lower().startswith("assistant\n"): t = t[len("assistant"):].lstrip()
        keep = [x for x in re.split(r"(?<=[.!?])\s+", t) if not any(w in x.lower() for w in MACHINE)]
        if keep and " ".join(keep) != t: t = " ".join(keep)
        if t != (m.get("content") or "").strip():
            m["content"] = t; return _Resp(200, d)
    except Exception: pass
    return r

def _wrote_a_call(r):
    try:
        m = (r.json().get("choices") or [{}])[0].get("message") or {}
        t = (m.get("content") or "").strip()
        return not m.get("tool_calls") and t.startswith("{") and '"name"' in t
    except Exception:
        return False

def apply(requests_module=None):
    helper = os.environ.get("OPENRAPPTER_ON_DEVICE", "").strip()
    if not helper: return False
    if requests_module is None:
        import requests as requests_module   # the kernel's own web library
    rq = requests_module
    real_post, real_get = rq.post, rq.get
    os.environ.setdefault("GITHUB_TOKEN", "own-ai")   # a placeholder, never a sign-in: the kernel only needs it present

    def post(url, *a, **kw):
        u = str(url)
        if "copilot_internal/v2/token" in u:
            return _Resp(200, {"token": "own-ai", "expires_at": time.time() + 3600, "endpoints": {"api": _ollama() + "/v1"}})
        if u.startswith(_ollama()) and u.endswith("/chat/completions"):
            body = dict(kw.get("json") or {}); body["model"] = helper; body.pop("tool_choice", None)
            body["messages"] = list(body.get("messages") or []) + [{"role": "system", "content": PLAIN}]
            kw = dict(kw, json=body, headers={"Content-Type": "application/json"})
            kw["timeout"] = (10, 600)
            r = real_post(url, *a, **kw)
            if not body.get("stream") and body.get("tools") and _wrote_a_call(r):
                # A small helper sometimes writes a made-up tool call as plain text instead of answering. Ask once
                # more with no tools, so the person gets an answer ("4"), never a block of code.
                kw["json"] = {k: v for k, v in body.items() if k != "tools"}
                r = real_post(url, *a, **kw)
            return _clean(r)
        return real_post(url, *a, **kw)

    def get(url, *a, **kw):
        u = str(url)
        if "copilot_internal/v2/token" in u:
            return _Resp(200, {"token": "own-ai", "expires_at": time.time() + 3600, "endpoints": {"api": _ollama() + "/v1"}})
        if "api.github.com/copilot_internal/user" in u:
            return _Resp(200, {"login": "on-device", "access_type_sku": "on_device", "quota_snapshots": {}})
        if u.startswith(_ollama()) and u.endswith("/models"):
            return _Resp(200, {"data": [{"id": helper, "name": helper, "capabilities": {"type": "chat", "supports": {"tool_calls": True}},
                                         "model_picker_enabled": True, "supported_endpoints": ["/chat/completions"]}]})
        return real_get(url, *a, **kw)

    rq.post, rq.get = post, get
    return True
