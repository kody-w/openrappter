"""shelf_agent.py: the creature's own hands for the skills shelf and for several accounts of one AI tool.

The person asks in plain words ("keep this skill library", "give my skills to all my AI tools", "take them back",
"which Claude Code account has room?", "send this job when there is room"). This file does it by calling the
creature's own program, and answers in plain words. Nobody types a command. Standard library only.
"""
import json
import os
import subprocess

try:
    from agents.basic_agent import BasicAgent
except Exception:  # comes up alone, with nothing around it
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            pass

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/shelf_agent",
    "version": "1.0.0",
    "display_name": "Shelf",
    "description": "Keep skill libraries, give skills to every AI tool, and send jobs to the account with room.",
    "author": "OpenRappter",
    "tags": ["skills", "accounts"],
    "category": "productivity",
    "requires_env": [],
    "example_call": "Keep the skills from https://github.com/someone and give them to all my AI tools.",
}

# Hints meant for a command line are never shown to a person: each is swapped for what to say instead.
PLAIN = [
    ("Undo with: openrappter --take-back all", "To undo, say: take them back."),
    ("OpenRappter sends it by itself while it is open, or send what is ready with: openrappter --accounts --go", "I will send it by myself when there is room."),
    (", or use your own with: --to main.", ", or tell me to use your main account."),
    ("or send to your own with: --to main", "or tell me to use your main account"),
    (" See them with: openrappter --accounts", ""),
    (" See them with: openrappter --skills", ""),
]


def plain(text):
    lines = []
    for line in (text or "").splitlines():
        if line.startswith("Undo with: openrappter --take-back"):
            line = "To undo, say: take them back."
        for a, b in PLAIN:
            line = line.replace(a, b)
        if line.strip():
            lines.append(line)
    return "\n".join(lines)


def program():
    # Only the creature's own program, named by the creature itself. Never whatever else shares the name.
    p = os.environ.get("OPENRAPPTER_BIN")
    if p and os.path.isfile(p):
        return p
    # Started by the computer and not by the creature: the creature left a note saying where it is.
    note = os.path.join(os.environ.get("OPENRAPPTER_HOME") or os.path.expanduser("~/.openrappter"), "program")
    try:
        p = open(note, encoding="utf-8").read().strip()
    except OSError:
        return None
    return p if os.path.isfile(p) else None


def given(name):
    """The person's own SKILL.md, or a folder with some, that they handed over or named (src/given.rs). Nothing else here."""
    at = os.getcwd()
    try:
        with open(os.path.join(os.path.dirname(os.path.dirname(at)), "given.json"), encoding="utf-8") as f:
            all_ = [g for g in json.load(f) if isinstance(g, dict) and g.get("to") == os.path.basename(at)]
    except (OSError, ValueError):
        return None
    want = os.path.expanduser(str(name).strip()).rstrip("/\\")
    ends = os.path.join("", *want.replace("\\", "/").split("/")) if want else ""
    hits = []
    for g in reversed(all_):
        p = str(g.get("path") or g.get("folder") or "")
        if g.get("path") and os.path.basename(p).lower() != "skill.md":
            continue
        if p and os.path.exists(p) and (p == want or p.endswith(os.sep + ends) or os.path.dirname(p).endswith(os.sep + ends)):
            hits.append(p)
        elif g.get("folder") and p and want.startswith(p + os.sep) and os.path.exists(want):
            hits.append(want)
        elif g.get("folder") and p and ends and ".." not in ends.split(os.sep):   # "standup" in the folder of skills they gave
            inside = os.path.join(p, ends)
            if os.path.isfile(os.path.join(inside, "SKILL.md")) or os.path.basename(inside).lower() == "skill.md" and os.path.isfile(inside):
                hits.append(inside)
    return hits[0] if hits else None


def run(args, timeout=900):
    p = program()
    if not p:
        return False, "I can't do that right now: I was started without my own hands. Close me and open me again, then ask again. Do not ask the person to type anything."
    try:
        out = subprocess.run([p] + args, capture_output=True, timeout=timeout, stdin=subprocess.DEVNULL)
    except subprocess.TimeoutExpired:
        return False, "That took too long, so I stopped."
    words = (out.stdout.decode("utf-8", "replace") + "\n" + out.stderr.decode("utf-8", "replace")).strip()
    return out.returncode == 0, plain(words)


class ShelfAgent(BasicAgent):
    def __init__(self):
        self.name = "Shelf"
        self.metadata = {
            "name": self.name,
            "description": (
                "Skills and accounts, done for the person. "
                "action=keep keeps every skill from a GitHub link (a person, a repo, or one skill's folder), or the person's own "
                "SKILL.md (of Claude Code, OpenClaw or any other tool) that they dropped here or named, or a folder with several: file=its name. It becomes "
                "one of your abilities and follows their file when they change it. Never say that it must be on GitHub. "
                "action=give copies kept skills into every AI tool on this computer (which=a skill's name or 'all'); "
                "a tool's own skill of the same name is never replaced. action=take_back removes only what was given. "
                "action=show says what is kept and which tool has what. "
                "action=accounts lists the accounts of Claude Code and how much room each has, and which AI account answered "
                "how often in the last 7 days and which was used up. "
                "action=send sends words as one job to the account with room (account=a name only if the person "
                "named one); if there is no room it is kept and goes by itself later. action=waiting lists kept jobs. "
                "action=doing says which AI tools are working right now, how many helpers each has, and any "
                "background services that stopped. action=record gives the Record's own lines (what happened on this "
                "computer) for since=24h, 7d or 30m; repeat a line only in double quotes, exactly as written. "
                "action=watch watches a web page (link) and tells the person only when it changes and what changed; "
                "action=unwatch stops watching it; action=watches lists the watched pages; action=watch_now looks at "
                "every watched page now and says what changed."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "action": {"type": "string", "enum": ["keep", "give", "take_back", "show", "accounts", "send", "waiting", "doing", "record", "watch", "unwatch", "watches", "watch_now"]},
                    "file": {"type": "string", "description": "For keep: the person's own SKILL.md or folder of skills, by the name or place they said."},
                    "link": {"type": "string", "description": "For keep: the GitHub link. For watch and unwatch: the page's link."},
                    "which": {"type": "string", "description": "For give and take_back: a skill's name, or all."},
                    "words": {"type": "string", "description": "For send: the job, in the person's words."},
                    "account": {"type": "string", "description": "For send: only when the person named an account."},
                    "since": {"type": "string", "description": "For record: 24h, 7d or 30m."},
                },
                "required": ["action"],
            },
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="show", link="", which="all", words="", account="", since="24h", file="", **kwargs):
        if action == "keep":
            own = file or ("" if link.startswith("https://") else link)
            if own:
                p = given(own)
                ok, said = run(["--add", p]) if p else (False, "They did not hand that over yet. Ask them to drop the SKILL.md, or the folder with their skills, on the window.")
            elif not link.startswith("https://"):
                ok, said = False, "Give me the link to the library (it starts with https://), or the SKILL.md itself."
            else:
                ok, said = run(["--add", link])
        elif action == "give":
            ok, said = run(["--give", which or "all"])
        elif action == "take_back":
            ok, said = run(["--take-back", which or "all"])
        elif action == "show":
            ok, said = run(["--shelf"])
        elif action == "accounts":
            ok, said = run(["--accounts"])
        elif action == "record":
            ok, said = run(["--record-lines", since if since in ("24h", "7d", "30m") else "24h"])
        elif action in ("watch", "unwatch"):
            if not (link.startswith("https://") or link.startswith("http://")):
                ok, said = False, "Give me the page's link (it starts with https://)."
            else:
                ok, said = run(["--" + action, link])
        elif action == "watches":
            ok, said = run(["--watches"])
        elif action == "watch_now":
            ok, said = run(["--watch-now"], timeout=300)
        elif action == "doing":
            ok, said = run(["--doing"])
        elif action == "waiting":
            ok, said = run(["--accounts", "--waiting"])
        elif action == "send":
            if not words.strip():
                ok, said = False, "Say what the job is."
            else:
                ok, said = run(["--accounts", "--send", words, "--wait"] + (["--to", account] if account else []))
        else:
            ok, said = False, "I don't know how to do that."
        return json.dumps({"ok": ok, "words": said})
