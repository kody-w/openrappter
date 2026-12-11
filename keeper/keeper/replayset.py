"""Layer 1, your life is the test: freeze real past questions into a replay set.

Sources (read only): the Record (`~/.openrappter/record/*.jsonl`, lines whose kind is a chat) and a Brainstem's
kept chat files (the Brainstem's own chat export: {"session_id", "turns": [{"role", "content"}]}).
A question is kept only when it is safe to ask again on a throwaway: short, no secrets, no instructions that
drive a browser, another computer or a tool by name.
"""
import glob
import hashlib
import json
import os
import re

SECRET = re.compile(
    r"(sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|github_pat_\w{20,}|xox[abpr]-[\w-]{10,}"
    r"|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY|eyJ[\w-]{20,}\.[\w-]{10,}"
    r"|\b(password|passwd|api[_ -]?key|secret|token|bearer)\b\s*[:=]?\s*\S+)",
    re.I)
# Questions that make the AI act in the world (browser, another computer, tools, uploads) are never replayed.
ACTS = re.compile(
    r"(claude-in-chrome|<task-notification>|\byou drive\b|\bcall the\b|\bupload|\bpublish|\bpost\b|\bsend\b"
    r"|\bdelete\b|\bpush\b|\bemail\b|https?://)", re.I)
CODE = re.compile(r"\b[A-Z][A-Z0-9]+(?:-[A-Z0-9]+)*-\d+\b")
MAX_LEN = 300


def has_secret(text):
    return bool(SECRET.search(text or ""))


def safe(question):
    q = (question or "").strip()
    return bool(q) and len(q) <= MAX_LEN and not has_secret(q) and not ACTS.search(q)


def keywords(question, answer):
    """Expected words: proof codes (like TRIAL-1201) in the question that the past answer also said."""
    codes = [c for c in CODE.findall(question or "") if c in (answer or "")]
    return sorted(set(codes))


def from_kept_chats(folder):
    out = []
    for path in sorted(glob.glob(os.path.join(folder, "*.json"))):
        try:
            data = json.load(open(path, encoding="utf-8"))
        except (OSError, ValueError):
            continue
        turns = data.get("turns") if isinstance(data, dict) else None
        if not isinstance(turns, list):
            continue
        for i, t in enumerate(turns):
            if not isinstance(t, dict) or t.get("role") != "user":
                continue
            nxt = turns[i + 1] if i + 1 < len(turns) and isinstance(turns[i + 1], dict) else {}
            answer = nxt.get("content", "") if nxt.get("role") == "assistant" else ""
            out.append({"question": t.get("content", ""), "past_answer": answer, "when": t.get("timestamp", ""),
                        "source": "chat:" + os.path.basename(path)})
    return out


def from_record(folder):
    out = []
    for path in sorted(glob.glob(os.path.join(folder, "*.jsonl"))):
        for line in open(path, encoding="utf-8", errors="replace"):
            try:
                d = json.loads(line)
            except ValueError:
                continue
            if isinstance(d, dict) and d.get("kind") in ("chat", "ask") and d.get("what"):
                out.append({"question": d["what"], "past_answer": d.get("answer", ""), "when": d.get("time", ""),
                            "source": "record:" + os.path.basename(path)})
    return out


DRY = "Do not do anything or change anything, and do not say you did. Only say, in a few lines, what you would do if I asked: "


def dry(question):
    """A harmless version of a question that would act: ask what it would do, never to do it."""
    return DRY + question


def freeze(n, chats_dir, record_dir=None, dry_run=False):
    """Return a replay set of up to n safe, distinct real questions (oldest first) plus counts of what was skipped."""
    seen = (from_record(record_dir) if record_dir else []) + from_kept_chats(chats_dir)
    picked, skipped_secret, skipped_unsafe, dupes = [], 0, 0, set()
    for item in seen:
        q = item["question"].strip()
        if has_secret(q) or has_secret(item["past_answer"]):
            skipped_secret += 1
            continue
        acted = False
        if not safe(q) or not item["past_answer"]:
            if dry_run and item["past_answer"] and len(q) <= MAX_LEN and ACTS.search(q):
                acted = True
            else:
                skipped_unsafe += 1
                continue
        key = q.lower()
        if key in dupes:
            continue
        dupes.add(key)
        item = dict(item, question=dry(q) if acted else q, dry=acted, expect=[] if acted else keywords(q, item["past_answer"]),
                    id=hashlib.sha256(q.encode()).hexdigest()[:12])
        picked.append(item)
    picked.sort(key=lambda x: x["when"])
    return {"schema": "keeper-replay-set/1", "questions": picked[:n],
            "seen": len(seen), "skipped_secret": skipped_secret, "skipped_unsafe": skipped_unsafe}


POOL = os.path.expanduser("~/.openrappter/keeper/questions.jsonl")


def collect(chats_dir, record_dir=None, pool=POOL):
    """Keep every new safe question (and harmless versions of ones that would act) in one growing pool file.
    Append-only, one JSON line each, never a question with a secret. Returns (added, total)."""
    have = {}
    if os.path.exists(pool):
        for line in open(pool, encoding="utf-8"):
            try:
                q = json.loads(line); have[q["id"]] = q
            except (ValueError, KeyError):
                continue
    found = freeze(10 ** 6, chats_dir, record_dir, dry_run=True)["questions"]
    new = [q for q in found if q["id"] not in have]
    if new:
        os.makedirs(os.path.dirname(pool), exist_ok=True)
        with open(pool, "a", encoding="utf-8") as f:
            for q in new:
                f.write(json.dumps(q, ensure_ascii=False) + "\n")
            f.flush(); os.fsync(f.fileno())
        os.chmod(pool, 0o600)
    return len(new), len(have) + len(new)


def from_pool(n, pool=POOL):
    """A replay set from the pool: the n newest questions."""
    qs = [json.loads(l) for l in open(pool, encoding="utf-8") if l.strip()] if os.path.exists(pool) else []
    qs.sort(key=lambda x: x.get("when", ""))
    return {"schema": "keeper-replay-set/1", "questions": qs[-n:], "seen": len(qs), "skipped_secret": 0, "skipped_unsafe": 0}
