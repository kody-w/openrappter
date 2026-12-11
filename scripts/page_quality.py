"""Score the pages a real model makes for the card (scripts/page-quality.sh).

    page_quality.py ask <port> <out-dir> <asks.json>   ask each one through /chat, keep each page
    page_quality.py score <out-dir>                    the static checks, with the live ones from the card's logs

A page is taken from a reply the way OpenRappter takes it (src/ui_page.rs): the reply's |||UI||| part first, else an
agent's output in agent_logs.
"""
import json
import re
import sys
import urllib.request
from pathlib import Path

WORDS = "\n\nAnswer in under 60 words, then end with |||VOICE||| and a one or two sentence spoken version."
MAX = 60 * 1024


def clean(text):
    t = text.strip()
    if t.startswith("```"):
        t = re.sub(r"^```[A-Za-z0-9]*", "", t).strip()
        if "```" in t:
            t = t[: t.rfind("```")].strip()
    i = t.lower().rfind("</html>")
    if i >= 0:
        t = t[: i + 7]
    t = t.strip()
    return t if t.startswith("<") and ">" in t else None


def page_of(reply):
    response, logs = reply.get("response", ""), reply.get("agent_logs", "") or ""
    m = re.search(r"\|\|\|UI\|\|\|(.*?)(?=\|\|\|[A-Z][A-Z0-9_]{0,15}\|\|\||\Z)", response, re.S)
    if m and clean(m.group(1)):
        return clean(m.group(1)), "reply"
    at = logs.rfind("|||UI|||")
    if at >= 0:
        rest = logs[at + 8:]
        end = rest.find("|||")
        p = clean(rest if end < 0 else rest[:end])
        if p:
            return p, "agent"
    return None, None


def ask(port, out, asks):
    out.mkdir(parents=True, exist_ok=True)
    for i, item in enumerate(asks):
        q = item["ask"] if isinstance(item, dict) else item
        expect = item.get("expect", "page") if isinstance(item, dict) else "page"
        body = json.dumps({"schema": "rapp-chat/1.0", "message": q + WORDS, "user_input": q + WORDS, "conversation_history": []}).encode()
        req = urllib.request.Request(f"http://127.0.0.1:{port}/chat", body, {"Content-Type": "application/json"})
        try:
            reply = json.load(urllib.request.urlopen(req, timeout=240))
        except Exception as e:  # one failed ask is scored as no page, never a stop
            reply = {"response": f"(no answer: {e})"}
        page, came = page_of(reply)
        words = re.split(r"\|\|\|[A-Z]", reply.get("response", ""))[0].strip()
        (out / f"{i}.json").write_text(json.dumps({"ask": q, "expect": expect, "words": words, "came": came, "bytes": len(page.encode()) if page else 0}))
        if page:
            (out / f"{i}.html").write_text(page)
        print(f"{i}: {'page from ' + came if page else 'NO PAGE'} ({len(page.encode()) if page else 0} bytes) - {q}")


OUTSIDE = re.compile(r"""<(?:script|img|iframe|audio|video|source)[^>]*\ssrc\s*=\s*["']?(?:https?:)?//|<link[^>]*href\s*=\s*["']?(?:https?:)?//|url\(\s*["']?(?:https?:)?//|@import""", re.I)


def score(out):
    rows, total, got = [], 0, 0
    asks = json.loads((out.parent / "asks.json").read_text()) if (out.parent / "asks.json").exists() else []
    for meta in sorted(out.glob("[0-9]*.json"), key=lambda p: int(p.stem)):
        m = json.loads(meta.read_text())
        a = asks[int(meta.stem)] if int(meta.stem) < len(asks) else None
        if isinstance(a, dict) and "expect" not in m: m["expect"] = a.get("expect", "page")
        page = (out / f"{meta.stem}.html").read_text() if (out / f"{meta.stem}.html").exists() else None
        log = (out / f"{meta.stem}.log").read_text() if (out / f"{meta.stem}.log").exists() else ""
        if m.get("expect") == "no page":
            # A page here would be fake or would break the rules: the right answer is words, saying why.
            checks = {"declined in words": page is None and len(m.get("words", "")) > 40}
            n = sum(checks.values()); total += 6; got += 6 * n
            rows.append((meta.stem, m["ask"], 6 * n, 6, [k for k, v in checks.items() if not v]))
            continue
        checks = {
            "made a page": page is not None,
            "self-contained": bool(page) and not OUTSIDE.search(page),
            "under 60 KB": bool(page) and len(page.encode()) <= MAX,
            "light and dark": bool(page) and ("prefers-color-scheme" in page or re.search(r"color-scheme\s*:\s*light\s+dark|name=[\"']?color-scheme", page) is not None),
            "no script errors": bool(page) and "page said: page error" not in log and "page: showing" in log,
            "fits the card": bool(page) and "wider than the card" not in log and "page: showing" in log,
        }
        n = sum(checks.values()); total += len(checks); got += n
        rows.append((meta.stem, m["ask"], n, len(checks), [k for k, v in checks.items() if not v]))
    for i, q, n, of, missed in rows:
        print(f"{i}. {n}/{of} {q[:60]}" + (f"  (missed: {', '.join(missed)})" if missed else ""))
    print(f"SCORE {got}/{total}")
    return got, total


if __name__ == "__main__":
    if sys.argv[1] == "ask":
        ask(int(sys.argv[2]), Path(sys.argv[3]), json.loads(Path(sys.argv[4]).read_text()))
    elif sys.argv[1] == "score":
        score(Path(sys.argv[2]))
