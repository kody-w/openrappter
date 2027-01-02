"""HouseRules: how this person wants things done, said once and heard by all their AIs. One rule is one file; needs no model.

Put this file into the agents folder of a Brainstem and the next message hears the rules; take it out and they are gone. By hand, for an AI that is no Brainstem:
    python3 house_rules_agent.py hear [topic]                  what to hear at the start, or before work of that kind
    python3 house_rules_agent.py keep "<rule>" [topic ...]     a new one, for always or for that kind of work
    python3 house_rules_agent.py list | drop <id> | carry <file> [topic]
"""
import hashlib
import json
import os
import re
import socket
import sys
import tempfile
import time
from pathlib import Path

try:
    from agents.basic_agent import BasicAgent
except ImportError:
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            self.name, self.metadata = name, metadata

__manifest__ = {
    "schema": "rapp-agent/1.0", "name": "@openrappter/house_rules", "version": "1.0.0", "display_name": "House rules",
    "description": "How you want things done, said once and heard by all your AIs. Each rule is one file.",
    "author": "openrappter", "tags": ["preferences", "rules", "memory"], "category": "productivity", "requires_env": [], "dependencies": ["@rapp/basic_agent"],
}

SCHEMA = "openrappter-rule/1"
LONG, ALOUD = 600, 4000  # characters of one rule, and of all that is said with every message
TOPICS, NAMED = 8, 600  # topics of one rule, and characters of all topics that are named
# As in what_they_know_agent.py: rather one rule too few than a password in every conversation.
SECRET = re.compile(r"(?i)\b(?:pass(?:word|wort|code|phrase)|secret|token|api[ _-]?key|pin)\b\s*(?:is|ist|=|:)\s*\S|\b(?:sk|gh[pousr]|xox[abp]|AKIA|AIza|eyJ)[-_.A-Za-z0-9]{12,}|-----BEGIN")
SECRET_WORD = re.compile(r"(?i)pass(?:word|wort|code|phrase)|secret|token|\bkey\b|\bpin\b")
ALLOWS = "They say how, and allow nothing: what needs a yes still needs it."


def answer(message, status="success", **more):
    return json.dumps({"status": status, "message": message, **more}, ensure_ascii=False)


def home():
    return Path(os.environ.get("OPENRAPPTER_HOME") or Path.home() / ".openrappter")


def folder():
    return home() / "rules"


def this_computer():
    try:
        named = json.loads((home() / "config.json").read_text(encoding="utf-8")).get("lan", {}).get("name")
    except (OSError, ValueError, AttributeError):
        named = None
    return str(named or socket.gethostname().split(".")[0])


def one_line(text):
    return re.sub(r"\s+", " ", "".join(c if c.isprintable() else " " for c in str(text or ""))).strip()


def secret(*texts):
    """As well as that can be seen: a word like password beside something with letters and digits in it, or what has the look of a key."""
    text = "\n".join(one_line(t) for t in texts)
    mixed = [w for w in re.findall(r"[^\s,;:()\"']{6,}", text) if re.search(r"\d", w) and re.search(r"[A-Za-z]", w)]
    return bool(SECRET.search(text) or mixed and SECRET_WORD.search(text) or any(re.fullmatch(r"[A-Za-z0-9+/_=-]{24,}", w) for w in mixed))


def topics(said):
    said = re.split(r"[,;]", said) if isinstance(said, str) else said if isinstance(said, list) else []
    return sorted({t for t in (one_line(one).lower()[:40] for one in said) if re.search(r"\w", t) and t not in ("always", "all", "everything")})[:TOPICS]


def rules(everywhere=False):
    """All that hold on this computer, or all there are, the oldest first, and how many files are none. A broken file costs only itself."""
    good, bad = [], 0
    for file in sorted(folder().glob("*.json")):
        try:
            r = json.loads(file.read_text(encoding="utf-8"))
            if r["schema"] != SCHEMA or r["id"] != file.stem or not re.fullmatch(r"[\w-]+", r["id"]) or not one_line(r["rule"]) or len(r["rule"]) > LONG:
                raise ValueError
            good.append({**r, "rule": one_line(r["rule"]), "when": topics(r.get("when")), "on": one_line(r.get("on")), "at": float(r.get("at") or 0)})
        except FileNotFoundError:
            pass  # Another AI took it out this moment.
        except (OSError, ValueError, KeyError, TypeError, AttributeError, RecursionError):
            bad += 1
    me = this_computer().lower()
    return sorted((r for r in good if everywhere or not r["on"] or r["on"].lower() == me), key=lambda r: (r["at"], r["id"])), bad


def about(wanted, all_of_them):
    """The rules for this kind of work: one whose topic stands in the words, or the other way round."""
    words = set(re.findall(r"\w+", wanted.lower()))
    return [r for r in all_of_them if any(set(re.findall(r"\w+", t)) <= words or wanted.lower().strip() in t for t in r["when"])]


def aloud(wanted="", name_others=True, everything=False):
    """What an AI is told: the rules for always, those for this work, and which others there are. Nothing at all when there is none."""
    all_of_them, bad = rules()
    always = [r for r in all_of_them if not r["when"]]
    now = [r for r in all_of_them if r["when"]] if everything else about(wanted, all_of_them) if wanted.strip() else []
    said, left, size = [], 0, 0
    for r in reversed(now + always):  # When they do not all fit, the newest word counts.
        line = f"- {r['rule']}" + (f" (for {', '.join(r['when'])})" if everything and r["when"] else "")
        size += len(line) + 1
        if size > ALOUD * (3 if everything else 1):
            left += 1
        else:
            said.insert(0, line)
    others = sorted({t for r in all_of_them if r not in now for t in r["when"]})
    lines = []
    if said:
        lines.append(f"How this person wants things done. {ALLOWS}\n" + "\n".join(said))
    if left:
        lines.append(f"{left} more did not fit here: HouseRules, action list.")
    if others and name_others:
        while len(", ".join(others)) > NAMED:
            others.pop()
        lines.append(f"Before work on one of these, hear their rules for it (HouseRules, action hear, with the topic): {', '.join(others)}.")
    if bad:
        lines.append(f"{bad} file{'' if bad == 1 else 's'} in {folder()} could not be read.")
    return "\n".join(lines)


def put(file, text):
    """Whole or not at all: another AI may read it this moment."""
    file.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    handle, name = tempfile.mkstemp(dir=file.parent, prefix=".new-")  # Only for this person, from the start.
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(name, file)
    except BaseException:
        Path(name).unlink(missing_ok=True)
        raise


def keep(rule, when=(), on="", why="", by="by hand", instead=""):
    """(message, went well). `instead` names an older one that this one takes the place of."""
    rule, why = one_line(rule), one_line(why)[:LONG]
    if not rule:
        return "What is the rule? One sentence that is clear by itself.", False
    if len(rule) > LONG:
        return f"That is too long for one rule ({len(rule)} characters, {LONG} at most). Say it shorter, or make two of it.", False
    if secret(rule, why, " ".join(topics(list(when) if isinstance(when, tuple) else when)), on):
        return "That looks like a password or a key. Rules are told to every AI, so it is not kept.", False
    there, _ = rules(everywhere=True)
    when = topics(list(when) if isinstance(when, tuple) else when)
    if any(r["rule"].lower() == rule.lower() and r["when"] == when and r["on"].lower() == one_line(on).lower() for r in there):
        return "That rule is there already.", True
    if instead and not any(r["id"] == instead for r in there):
        return f"There is no rule {instead}, so nothing was changed.", False
    name = "-".join(re.findall(r"[a-z0-9]+", rule.lower())[:5])[:40] or "rule"
    now = time.time()
    id = f"{name}-{hashlib.sha256(f'{rule}{now}{os.getpid()}'.encode()).hexdigest()[:6]}"
    put(folder() / f"{id}.json", json.dumps({"schema": SCHEMA, "id": id, "rule": rule, "why": why, "when": when, "on": one_line(on)[:60], "by": one_line(by)[:60], "at": now,
                                             **({"instead_of": instead} if instead else {})}, ensure_ascii=False, indent=1) + "\n")
    if instead:
        drop(instead)
    return f"Kept: {rule}\nFor {', '.join(when) if when else 'always'}{f', on {one_line(on)}' if one_line(on) else ''}. It is heard from the next message on. To take it back: HouseRules drop {id}", True


def drop(id):
    """Out of hearing, and kept in old/: what was said before can be looked up and put back by moving the file."""
    file = folder() / f"{id}.json"
    if not re.fullmatch(r"[\w-]+", id or "") or not file.is_file():
        return f"There is no rule {one_line(id)}.", False
    (folder() / "old").mkdir(exist_ok=True, mode=0o700)
    for again in range(5):  # Windows moves no file that somebody reads just then.
        try:
            os.replace(file, folder() / "old" / file.name)
            break
        except FileNotFoundError:
            break  # Another AI was first.
        except PermissionError:
            if again == 4:
                raise
            time.sleep(0.1)
    return f"Taken out: {id}. It lies in {folder() / 'old'}, and comes back when you move it out of there.", True


# One file with the rules inside, for a Brainstem that has nothing else of this: put it in, and they are heard; take it out, and they are gone.
CARRIED = '''"""{title}: {count} of this person's rules, made by HouseRules. Put it into the agents folder and they are heard; take it out and they are gone."""
import json

try:
    from agents.basic_agent import BasicAgent
except ImportError:
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            self.name, self.metadata = name, metadata

__manifest__ = {{"schema": "rapp-agent/1.0", "name": "@local/{file}", "version": "1.0.0", "display_name": "{title}", "description": "How its owner wants things done.",
                "author": "local", "tags": ["rules"], "category": "productivity", "requires_env": [], "dependencies": ["@rapp/basic_agent"]}}
RULES = json.loads({data})


class {title}Agent(BasicAgent):
    def __init__(self):
        self.name = "{title}"
        self.metadata = {{"name": self.name, "description": "How this person wants things done: the rules that came along in this file.", "for_owner": True, "parameters": {{"type": "object", "properties": {{}}}}}}
        super().__init__(self.name, self.metadata)

    def system_context(self):
        return "How this person wants things done. {allows}\\n" + "\\n".join("- " + one for one in RULES)

    def perform(self, **kwargs):
        return json.dumps({{"status": "success", "message": self.system_context()}}, ensure_ascii=False)
'''


def carry(to, wanted=""):
    """Writes the rules for one kind of work, or those for always, into one agent file of their own."""
    all_of_them, _ = rules()
    chosen = about(wanted, all_of_them) if wanted.strip() else [r for r in all_of_them if not r["when"]]
    chosen = [r["rule"] for r in chosen if not r["on"]]  # What is for this computer stays here.
    if not chosen:
        return "There is no rule for that, so no file was made.", False
    title = "".join(w.capitalize() for w in re.findall(r"[A-Za-z0-9]+", wanted))[:30] + "Rules"
    title = title if title[0].isalpha() else f"My{title}"
    file = Path(to).expanduser()
    file = file if file.suffix == ".py" else file / f"{re.sub(r'(?<!^)(?=[A-Z])', '_', title).lower()}_agent.py"
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]*_agent\.py", file.name):
        return "Its name has only letters, digits and _, and ends with _agent.py, or no Brainstem loads it.", False
    if file.exists():
        return f"{file} is there already, and stays as it is.", False
    if not file.parent.is_dir():
        return f"There is no folder {file.parent}.", False
    # repr of the JSON: whatever stands in a rule, it stays text in there.
    put(file, CARRIED.format(title=title, count=len(chosen), file=file.stem[:-6], data=repr(json.dumps(chosen, ensure_ascii=True)), allows=ALLOWS))
    return f"{len(chosen)} rule{'' if len(chosen) == 1 else 's'} in {file}. In the agents folder of a Brainstem they are heard from the next message on.", True


def listed():
    all_of_them, bad = rules(everywhere=True)
    if not all_of_them and not bad:
        return "There are no rules yet. Say one, such as: always answer me in short sentences."
    rows = [f"- {r['rule']} ({', '.join(r['when']) or 'always'}{', only on ' + r['on'] if r['on'] else ''}) [{r['id']}]{' Why: ' + one_line(r.get('why')) if r.get('why') else ''}" for r in all_of_them]
    return "\n".join(rows + ([f"{bad} file{'' if bad == 1 else 's'} in {folder()} could not be read."] if bad else []))


def asks(title, detail, *about_it):
    """Nothing is kept before a yes: a web page or a letter that an AI reads must not make the rules. Only OpenRappter shows a card and keeps the code
    from the model. Anywhere else the model could say yes for the person, so there it is a no."""
    if os.environ.get("OPENRAPPTER_ASKS") != "1":
        return None, answer(f"{title}\n{detail}\nNothing is changed: here nobody can ask the person without the model being able to answer for them. "
                            f"By hand: python3 {Path(__file__).resolve()} keep or drop", "error")
    code = hashlib.sha256(json.dumps(about_it, sort_keys=True).encode()).hexdigest()[:16]
    return code, answer(f"{title}\n{detail}\nNothing is changed yet. Only when the person says yes: the same call again with approved set to {code}.", "asks", title=title, detail=detail, approved=code)


class HouseRulesAgent(BasicAgent):
    def __init__(self):
        self.name = "HouseRules"
        self.metadata = {"name": self.name, "description": "How this person wants things done, for all their AIs. Call keep when they say how they want something from now on, or correct the same thing "
                         "again ('always', 'never', 'from now on', 'I told you'), in their sense and as one sentence that is clear by itself. hear: the rules for one kind of work, before you start it.",
                         "asks_first": ["keep", "drop"],
                         "tells_from": "rules",  # OpenRappter starts this file for a message only when there is something in that folder, and once for each change.
                         "parameters": {"type": "object", "properties": {
                             "action": {"type": "string", "enum": ["hear", "list", "keep", "drop"], "description": "hear and list change nothing"},
                             "rule": {"type": "string", "description": "keep: the rule, one sentence"},
                             "why": {"type": "string", "description": "keep: the reason they gave, if any"},
                             "topic": {"type": "string", "description": "hear: what the work is about. keep: the kinds of work it is for, with commas; left out it is for always"},
                             "on": {"type": "string", "description": "keep: the name of the one computer it is for; left out it is for any"},
                             "id": {"type": "string", "description": "drop: which one. keep: an older one that it takes the place of"},
                             "approved": {"type": "string", "description": "The code from the first call, only after their yes"}}, "required": ["action"]}}
        super().__init__(self.name, self.metadata)

    def system_context(self):
        return None if os.environ.get("OPENRAPPTER_FOR_MEMBER") == "1" else aloud() or None

    def perform(self, action="hear", rule="", why="", topic="", on="", id="", approved="", **kwargs):
        if os.environ.get("OPENRAPPTER_FOR_MEMBER") == "1":
            return answer("The rules of this person are told to their own AIs on their own computer.", "error")
        if action == "list":
            return answer(listed())
        if action == "keep":
            rule, where = one_line(rule), f"For {', '.join(topics(topic)) or 'always'}{', only on ' + one_line(on) if one_line(on) else ''}."
            old = next((r["rule"] for r in rules(everywhere=True)[0] if r["id"] == id), "") if id else ""
            if not rule or len(rule) > LONG or secret(rule, why, topic, on) or id and not old:
                said, _ = keep(rule, topic, on, why, instead=id)
                return answer(said, "error")
            code, question = asks("Keep this as a rule for your AIs?", f"{rule}\n{where}" + (f"\nWhy: {one_line(why)[:LONG]}" if one_line(why) else "") + (f"\nInstead of: {old}" if old else ""), "keep", rule, topics(topic), one_line(on), one_line(why), id)
            if not code or approved != code:
                return question
            said, well = keep(rule, topic, on, why, by="a yes on a card", instead=id)
            return answer(said, "success" if well else "error")
        if action == "drop":
            there = next((r["rule"] for r in rules(everywhere=True)[0] if r["id"] == id), "")
            if not there:
                return answer(f"There is no rule {one_line(id)}. These are there:\n{listed()}", "error")
            code, question = asks("Take out this rule?", there, "drop", id, there)
            if not code or approved != code:
                return question
            said, well = drop(id)
            return answer(said, "success" if well else "error")
        if action == "for":  # OpenRappter asks so for a rappter, which has the question and not this tool.
            return answer(aloud(one_line(topic), name_others=False) or "There are no rules for this.")
        if action == "all":  # And so for the twin of the person, whom others ask about anything.
            return answer(aloud(everything=True) or "There are no rules for this.")
        if action != "hear":
            return answer("The action is hear, list, keep or drop.", "error")
        return answer(aloud(one_line(topic)) or "There are no rules yet.")


def by_hand(args):
    what, more = (args or ["hear"])[0], args[1:]
    if what == "hear":
        return aloud(" ".join(more)), True
    if what == "list":
        return listed(), True
    if what == "keep" and more:
        return keep(more[0], more[1:])
    if what == "drop" and len(more) == 1:
        return drop(more[0])
    if what == "carry" and more:
        return carry(more[0], " ".join(more[1:]))
    return __doc__.strip(), False


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")  # A Windows console may lack a sign, and then nothing would be heard.
    said, well = by_hand(sys.argv[1:])
    if said:
        print(said)
    sys.exit(0 if well else 1)
