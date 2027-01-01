"""The AI the person chose goes on answering (synapse/worker.py): one clock for one question, its own thinking left out once
the talk before it is another one, and a moment for an account that is asked too fast."""
import datetime, json, os, sys, time, types
src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "synapse", "worker.py"), encoding="utf-8").read()
ns = {"SINCE": [], "TOLD": [""], "json": json}
exec(src[src.index("TOLD_ONCE = [False]"):src.index("def _with_the_date():")] + src[src.index("def _same_ai():"):src.index("# Commands that only show something")], ns)


class Opus:
    """Its thinking holds only for the very talk it was thought in."""
    def __init__(self, busy=0, after=None): self.busy, self.after, self.asked = busy, after, []
    def answer(self, code, text="", **more): return types.SimpleNamespace(status_code=code, text=text, headers={"Retry-After": self.after} if self.after else {}, **more)
    def post(self, url, json=None, **_):
        self.asked.append(json)
        if json["model"] != "opus": return self.answer(200, by="an older one")
        if self.busy: self.busy -= 1; return self.answer(429, "too many requests")
        for i, m in enumerate(json["messages"]):
            if m.get("reasoning_opaque") and m["reasoning_opaque"] != self.sign(json["messages"][:i], json.get("tools")): return self.answer(400, "messages.1.content.0: Invalid `signature` in `thinking` block.")
        return self.answer(200, by="opus")
    @staticmethod
    def sign(before, tools): return "s%x" % hash(str((before, tools)))


def asks(opus):
    """The kernel's own way: the chosen AI, and for a refusal the older one."""
    ns["K"] = types.SimpleNamespace(MODEL="opus", requests=types.SimpleNamespace(post=opus.post)); ns["_same_ai"](); ns["_same_ai"]()
    def ask(messages, tools=None):
        for model in ("opus", "older"):
            got = ns["K"].requests.post("x/chat/completions", json={"model": model, "messages": messages, "tools": tools})
            if got.status_code == 200: return got.by
    return ask


slept = []; time.sleep = slept.append
T = ["an ability"]; talk = [{"role": "system", "content": "You are one."}, {"role": "user", "content": "Do it."}]
at = lambda h, m: ns["_dated"](talk, now=datetime.datetime(2026, 12, 26, h, m))
def after(first, tools=T): return first + [{"role": "assistant", "content": None, "tool_calls": [1], "reasoning_opaque": Opus.sign(first, tools), "reasoning_text": "hm"}, {"role": "tool", "content": "done"}]

# One question has one clock, however long an ability takes; the next one has its own.
ns["ASKED_AT"][0] = datetime.datetime(2026, 12, 26, 14, 59, 58)
assert ns["_dated"](talk) == ns["_dated"](talk) and "14:59 on this" in ns["_dated"](talk)[0]["content"], ns["_dated"](talk)
ns["ASKED_AT"][0] = None; assert "%02d:" % datetime.datetime.now().hour in ns["_dated"](talk)[0]["content"]

# The same talk: nothing is left out, and it is asked once.
o = Opus(); assert asks(o)(after(at(14, 59)), T) == "opus" and len(o.asked) == 1 and "reasoning_opaque" in o.asked[0]["messages"][2]
# Another minute, a second note before it, no abilities any more: the same AI answers, without its earlier thinking and with everything else.
for name, now, tools in (("another minute", at(15, 0), T), ("a note about hidden words", [at(14, 59)[0], {"role": "system", "content": "Hidden."}, talk[1]], T), ("no abilities", at(14, 59), None)):
    o = Opus(); m = now + after(at(14, 59))[2:]; assert asks(o)(m, tools) == "opus", name
    sent = o.asked[-1]["messages"]; assert len(o.asked) == 2 and len(sent) == len(m) and not any(k.startswith("reasoning") for x in sent for k in x) and sent[-2]["tool_calls"] == [1], (name, sent)
    assert m[-2]["reasoning_text"] == "hm", "the talk itself stays as it is"
# Asked too fast: it waits, twice at most, and not when that takes long.
for busy, wants, by, waited in ((1, None, "opus", [2]), (2, None, "opus", [2, 5]), (3, None, "an older one", [2, 5]), (1, "4", "opus", [4]), (1, "600", "an older one", []), (1, "Sat, 26 Dec 2026 15:00:00 GMT", "an older one", [])):
    slept.clear(); o = Opus(busy, wants); assert asks(o)(at(15, 0), T) == by and slept == waited, (busy, wants, slept)
# Another refusal is what it was before.
o = Opus(); o.post = lambda url, json=None, **_: types.SimpleNamespace(status_code=400 if json["model"] == "opus" else 200, text="the picture is too large", headers={}, by="an older one")
assert asks(o)(after(at(15, 0)), T) == "an older one"
# And when another one did write it, that stands under the answer.
ns["K"].AVAILABLE_MODELS = [{"id": "opus", "name": "Claude Opus"}, {"id": "older", "name": "An Older One"}]; who = lambda **k: ns["_who_wrote"](k) or k["response"]
assert who(response="Yes.", model="opus", requested_model="opus") == who(response="Yes.", model="this computer") == "Yes."
assert who(response="Yes.\n|||VOICE|||\nYes", model="older", requested_model="opus") == "Yes.\n\n*(An Older One wrote this one. Claude Opus didn't answer just now.)*\n|||VOICE|||\nYes"
print("the same AI goes on: all right")
