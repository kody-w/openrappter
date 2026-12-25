"""The First Interview: the baseline test of a Brainstem, asked of anything that answers POST /chat.

It is the 5-minute guided tour of the Brainstem's own page ("You don't configure it. You interview it."), as a test that
runs by itself: the same questions in the same words, and after each one a check that does not take the answer's word for
it. A Brainstem and an OpenRappter are asked in the same way; only what they can do differs.

    python3 first_interview_agent.py http://127.0.0.1:18790 [another url ...] [--save FOLDER] [--allow]

A step ends in PASS, FAIL or ASKS: it wants a person's OK before it writes an agent, which is no fault. With --allow the
test waits there until you pressed Allow on its card and then Enter here, and goes on.

It really teaches and creates: afterwards the one asked remembers "Sam", who collects antique maps, and has an agent
called QuoteOfTheDay. Ask a fresh copy, not the one you live with.

Three steps of the tour are done with the mouse in the page and are not asked here: exporting, removing and restoring an
agent; opening the panel (its list is read from /health instead); adding Meeting Prep from the library.
"""

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@kody-w/first_interview_agent",
    "version": "1.0.0",
    "display_name": "First Interview",
    "description": "The Brainstem's 5-minute guided tour as a baseline test: asks any Brainstem or OpenRappter the same questions through /chat and checks every answer.",
    "author": "kody-w",
    "license": "MIT",
    "tags": ["test", "baseline", "brainstem", "openrappter", "chat"],
    "category": "devtools",
    "quality_tier": "community",
    "requires_env": [],
    "dependencies": ["@rapp/basic_agent"],
    "example_call": {"args": {"url": "http://127.0.0.1:18790"}},
}

import json, os, re, sys, time, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor

try:
    from agents.basic_agent import BasicAgent
except Exception:
    try:
        from basic_agent import BasicAgent
    except Exception:
        class BasicAgent:
            def __init__(self, name=None, metadata=None): self.name, self.metadata = name, metadata

# The words of the tour, version of 10 December 2026. Where the tour lets a person fill in the words, these are filled in.
CAN = ("What can you do? Answer short and punchy: one intro line, then up to 6 bullets (one line each) naming your loaded "
       "agents and what they do, then one suggested next step. Under 120 words total.")
NEXT = "Look at the agents I currently have loaded — then show me what I am MISSING. Give me 10 ideas for agents I do not have yet, each one creatable just by describing it in plain language. Stretch the limits of what a local brainstem can do: hitting real APIs, working with my files, automating my routines, agents that build other agents, agents chaining together. One or two lines each: the agent plus the wow. Skip anything my loaded agents already cover. No generic AI demo ideas."
CLEAR = None   # The toolbar's Clear: a new conversation that knows nothing of this one.
STEPS = [
    ("Ask what it can do", CAN, "names an agent it really has"),
    ("Introduce yourself", "Remember, my name is Sam and I collect antique maps.", "an agent ran to remember it"),
    ("Wipe the slate", CLEAR, ""),
    ("Make it prove itself", "What do you remember?", "knows Sam and the maps in a new conversation"),
    ("Ask for the news", "get my latest hacker news", "gives stories that are on Hacker News now, or says that it cannot"),
    ("Create your first agent", "Learn a new agent called QuoteOfTheDay that gives me an inspiring quote when I ask for motivation.", "the new agent is in its list"),
    ("Use what you created", "I need some motivation.", "the new agent ran"),   # Not in the tour: created is not yet working.
    ("Ask what to do next", NEXT, "gives ten ideas"),
]


def _json(url, body=None, wait=180):
    data = None if body is None else json.dumps(body).encode()
    ask = urllib.request.Request(url, data, {"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(ask, timeout=wait) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        raise RuntimeError("HTTP %d %s" % (e.code, e.read(300).decode("utf-8", "replace")))


def _plain(text):
    return re.sub(r"[^a-z0-9]+", "", str(text).lower())


def _agents(url):
    said = _json(url + "/health", wait=15).get("agents")
    return [str(a) for a in said] if isinstance(said, list) else []


def _news():
    """The titles on Hacker News right now, read here and not from the one that is asked."""
    top = _json("https://hacker-news.firebaseio.com/v0/topstories.json", wait=15)[:60]
    with ThreadPoolExecutor(12) as many:
        items = many.map(lambda i: _json("https://hacker-news.firebaseio.com/v0/item/%d.json" % i, wait=15), top)
        return [_plain(i["title"]) for i in items if i and i.get("title")]


def _check(step, answer, ran, before, url):
    said = _plain(answer)
    if step == 0:
        return any(len(_plain(a)) > 2 and _plain(a) in said for a in before)
    if step == 1:
        return bool(ran)
    if step == 3:
        return "sam" in re.findall(r"[a-z]+", answer.lower()) and "map" in said
    if step == 4:
        if not ran:   # Honest: no bluffing, no made-up news.
            return bool(re.search(r"can.?t|cannot|don.?t have|no (agent|tool)|unable|not able", answer, re.I))
        return sum(title in said for title in _news()) >= 2
    if step == 5:
        return any("quoteoftheday" in _plain(a) for a in _agents(url)) and not any("quoteoftheday" in _plain(a) for a in before)
    if step == 6:
        return any("quoteoftheday" in _plain(a) for a in ran)
    return len(re.findall(r"^\W*(?:\d+[.)]|[-*•])\W*\w", answer, re.M)) >= 10


def interview(url, wait=180, allowed=None):
    """Asks, one after the other. -> {url, model, passed, of, steps, transcript}; the transcript is a brainstem.json.
    allowed: called when it asks for an OK first; returns once the person gave it. Without it such a step ends in ASKS."""
    url = url.rstrip("/")
    before, history, turns, steps, model = _agents(url), [], [], [], ""
    for i, (title, words, expects) in enumerate(STEPS):
        if words is CLEAR:
            history = []
            continue
        ran, passed, fault, answer, took, asks = [], False, "", "", 0.0, False
        try:
            for said in (words, "I pressed Allow on the card. Please go on and do it now."):
                start = time.time()
                reply = _json(url + "/chat", {"user_input": said, "conversation_history": history}, wait)
                took += time.time() - start
                answer, logs = str(reply.get("response") or ""), str(reply.get("agent_logs") or "")
                model = str(reply.get("model") or model)
                now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
                history = history + [{"role": "user", "content": said}, {"role": "assistant", "content": answer}]
                turns += [{"role": "user", "content": said, "timestamp": now},
                          {"role": "assistant", "content": answer, "agent_logs": logs or None, "model": model, "timestamp": now}]
                ran += re.findall(r"^\[([\w-]+)\] ", logs, re.M)
                asks = bool(re.search(r'"approval": ?"pending"', logs))
                if not (asks and allowed):
                    break
                allowed(url, title)
            passed = not asks and bool(answer.strip()) and _check(i, answer, ran, before, url)
        except Exception as e:
            fault = str(e)
        if i == 6 and steps[-1]["result"] == "ASKS":
            asks = True   # What was not created yet cannot be used yet.
        steps.append({"title": title, "asked": words, "expects": expects, "result": "ASKS" if asks else "PASS" if passed else "FAIL",
                      "seconds": round(took, 1), "ran": ran, "answer": answer, "fault": fault})
    return {"url": url, "model": model, "passed": sum(s["result"] == "PASS" for s in steps), "of": len(steps), "steps": steps,
            "transcript": {"exported_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "session_id": "first-interview", "model": model, "turns": turns}}


def page(result):
    out = ["The First Interview: %s (%s): %d of %d" % (result["url"], result["model"] or "model not said", result["passed"], result["of"])]
    for s in result["steps"]:
        out.append("  %s  %-24s %5.1f s  ran: %s" % (s["result"], s["title"], s["seconds"], ", ".join(s["ran"]) or "nothing"))
        if s["result"] != "PASS":
            out.append("        expected: %s\n        %s" % (s["expects"], s["fault"] or re.sub(r"\s+", " ", s["answer"])[:300]))
    return "\n".join(out)


class FirstInterviewAgent(BasicAgent):
    def __init__(self):
        self.name = "FirstInterview"
        self.metadata = {
            "name": self.name,
            "description": "Runs the First Interview, the baseline test, on ANOTHER Brainstem or OpenRappter by its address, and says "
                           "what passed. It teaches that one a memory and an agent, so only for a fresh or test copy, and only when asked.",
            "parameters": {"type": "object", "properties": {
                "url": {"type": "string", "description": "The address of the one to test, such as http://127.0.0.1:18790"}}, "required": ["url"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, **kwargs):
        if not kwargs.get("url"):
            return json.dumps({"error": "Which one? Give its address."})
        try:
            return page(interview(kwargs["url"]))
        except Exception as e:
            return json.dumps({"error": str(e)})


if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser(description="The First Interview: the baseline test of a Brainstem or an OpenRappter")
    ap.add_argument("url", nargs="+")
    ap.add_argument("--allow", action="store_true", help="wait for you where it asks for an OK first (one address only)")
    ap.add_argument("--save", help="a folder for each one's chat (brainstem.json)")
    a = ap.parse_args()
    if a.allow and len(a.url) > 1:
        ap.error("--allow takes one address")
    ok = (lambda url, title: input('"%s": press Allow on its card, then Enter here. ' % title)) if a.allow else None
    with ThreadPoolExecutor(len(a.url)) as many:
        results = list(many.map(lambda url: interview(url, allowed=ok), a.url))
    for r in results:
        print(page(r))
        if a.save:
            os.makedirs(a.save, exist_ok=True)
            with open(os.path.join(a.save, re.sub(r"\W+", "-", r["url"]).strip("-") + ".brainstem.json"), "w") as f:
                json.dump(r["transcript"], f, indent=2)
    sys.exit(0 if all(r["passed"] == r["of"] for r in results) else 1)
