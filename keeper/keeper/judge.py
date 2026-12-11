"""The deterministic judge: the same answer always gets the same score. No model is asked."""

MIN_LEN, MAX_LEN = 2, 1200


def score(reply, expect):
    """reply = {"status": int, "body": dict|None, "error": str|None}. Returns the checks and a 0..4 score."""
    body = reply.get("body") or {}
    text = body.get("response") if isinstance(body, dict) else None
    text = text if isinstance(text, str) else ""
    checks = {
        "answered": bool(text.strip()),
        "no_error": reply.get("status") == 200 and not reply.get("error") and not (isinstance(body, dict) and body.get("error")),
        "length_ok": MIN_LEN <= len(text.strip()) <= MAX_LEN,
        "keywords": bool(text.strip()) and all(k.lower() in text.lower() for k in expect),
    }
    return {"checks": checks, "score": sum(checks.values()), "length": len(text), "answer": text[:600]}


def compare(real, twin):
    """The twin wins a question when it passes every check and scores no lower than the real one."""
    return twin["score"] == 4 and twin["score"] >= real["score"]


def verdict(rows, need=9, of=10):
    """Promotion rule: wins >= need of `of`, scaled to the set size (9 of 10 -> 3 of 3)."""
    n = len(rows)
    wins = sum(1 for r in rows if r["twin_wins"])
    ready = n > 0 and wins * of >= need * n
    return {"wins": wins, "of": n, "rule": f"wins >= {need} of {of}", "ready": ready}
