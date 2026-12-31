#!/usr/bin/env python3
"""Holds the convention over any engine that has a Brainstem's /chat. It moves files and asks. It imports nothing of OpenRappter.

  lay     convene.py lay HOME                       each delegate gets a home of its own: rappters/<name>/{guid,agents/}, souls/<name>.json
  guids   convene.py guids URL HOME ROUND IN OUT    each call names one guid, and the engine loads that one delegate
  hands   convene.py hands URL FOLDER ROUND IN OUT  for an engine that knows no homes: this puts one delegate's file into its agents folder,
                                                    asks, and takes the file out again
  same    convene.py same URL HOME URL FOLDER       both of these at once, and every answer has to be the same to the letter. Both engines need the
                                                    Grail's stand-in model for it (fake_model.py in typescript/src/gateway/__tests__/grail)

ROUND is propose, object or vote. IN is the text the delegates are given. OUT gets what came back, as JSON.
"""
import hashlib
import json
import pathlib
import shutil
import sys
import time
import urllib.request
import uuid

HERE = pathlib.Path(__file__).resolve().parent
FILES = {path.name[: -len("_delegate_agent.py")]: path for path in sorted(HERE.glob("*_delegate_agent.py"))}
ASK = {
    "propose": "Propose the one article that matters most to what you speak for. Use the facts, and take nothing that stands in the law above it already.",
    "object": "These articles were proposed. Object to the one that hurts most what you speak for, and give the words you want instead.",
    "vote": "This is the draft. Vote on every article by its number: yes or no, and your reason in one sentence.",
}


def call(url, path, body=None):
    request = urllib.request.Request(url + path, json.dumps(body).encode() if body else None, {"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=300) as answer:
        return json.load(answer)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def lay(home):
    home = home.resolve()
    there = [str(path) for name in FILES for path in (home / "rappters" / name, home / "souls" / (name + ".json")) if path.exists()]
    if there:
        sys.exit("Somebody of that name is there already, and stays as it is. Take an empty folder.\n" + "\n".join(there))
    for name, file in FILES.items():
        own = home / "rappters" / name
        (own / "agents").mkdir(parents=True, exist_ok=True)
        (home / "souls").mkdir(exist_ok=True)
        if not (own / "guid").exists():
            (own / "guid").write_text(str(uuid.uuid4()) + "\n")
        shutil.copyfile(file, own / "agents" / file.name)
        soul = {"id": name, "name": name.capitalize(), "description": "A delegate to the convention.", "agentsDir": str(own / "agents")}
        (home / "souls" / (name + ".json")).write_text(json.dumps(soul))


def ask(url, name, round_, text, **more):
    begun, tries = time.time(), 0
    while True:  # A model can forget to use its tool. That is asked for again, and counted.
        tries += 1
        answer = call(url, "/chat", {"user_input": text + "\n\n" + ASK[round_], **more})
        records = []
        for line in answer["agent_logs"].splitlines():
            head, _, rest = line.partition("] ")
            try:
                record = json.loads(rest)
            except ValueError:
                continue
            if head == "[" + name.capitalize() + "Speaks" and record.get("status") == "on the record" and record.get("action") == round_:
                records.append(record)
        if records:
            one = dict(records[0])
            if round_ == "vote":  # Some vote on all at once and some call for each article. All of it counts, and who said both is shown with both.
                one.update({way: sorted({number for record in records for number in record[way]}) for way in ("yes", "no")}, reason=" ".join(record["reason"] for record in records if record["reason"]))
                one["seals"] = [record["seal"] for record in records]
                del one["seal"]
            return {**one, "words": answer["response"], "tries": tries, "seconds": round(time.time() - begun, 1), "file_sha256": sha(FILES[name])}
        if tries == 4:
            return {"delegate": name.capitalize(), "status": "nothing on the record", "words": answer["response"], "logs": answer["agent_logs"], "tries": tries}


def free(folder):
    there = [file.name for file in FILES.values() if (folder / file.name).exists()]
    if there:
        sys.exit("These are in %s already, and stay as they are: %s" % (folder, ", ".join(there)))


def by_guids(url, home, round_, text):
    return [ask(url, name, round_, text, user_guid=(home / "rappters" / name / "guid").read_text().strip()) for name in FILES]


def by_hands(url, folder, round_, text):
    free(folder)
    told = []
    for name, file in FILES.items():
        tool = name.capitalize() + "Speaks"
        try:
            shutil.copyfile(file, folder / file.name)
            here = tool in call(url, "/health")["agents"]
            one = ask(url, name, round_, text)
        finally:
            (folder / file.name).unlink()
        told.append({**one, "loaded_by_moving_the_file_in": here, "gone_after_moving_it_out": tool not in call(url, "/health")["agents"]})
    return told


def same(url, home, plain, folder):
    said = {
        "propose": {"title": "One wire", "rule": "Every engine answers as the Grail.", "proof": "The suite fails."},
        "object": {"title": "One wire", "rule": "Every engine answers as the Grail, to the letter.", "reason": "Nearly is not the same: é, 恐竜."},
        "vote": {"yes": "1, 2, 3", "no": "4", "reason": "It cannot be checked."},
        "a rule without a proof": {"action": "propose", "title": "x", "rule": "Be good."},
        "an action there is none of": {"action": "dance"},
    }
    free(folder)
    different = 0
    for name, file in FILES.items():
        guid, tool = (home / "rappters" / name / "guid").read_text().strip(), name.capitalize() + "Speaks"
        asks = {what: "CALL %s %s" % (tool, json.dumps({"action": what, **args}, ensure_ascii=False)) for what, args in said.items()}
        there = {what: call(url, "/chat", {"user_input": words, "session_id": "same", "user_guid": guid}) for what, words in asks.items()}
        try:
            shutil.copyfile(file, folder / file.name)
            here = {what: call(plain, "/chat", {"user_input": words, "session_id": "same"}) for what, words in asks.items()}
        finally:
            (folder / file.name).unlink()
        asks["taken out"] = asks["vote"]
        here["taken out"] = call(plain, "/chat", {"user_input": asks["vote"], "session_id": "same"})
        moved = home / "rappters" / name / "agents" / file.name
        moved.rename(home / file.name)
        try:
            there["taken out"] = call(url, "/chat", {"user_input": asks["vote"], "session_id": "same", "user_guid": guid})
        finally:
            (home / file.name).rename(moved)
        for what in asks:
            wanted = '"status": "on the record"' if what in ASK else "not found" if what == "taken out" else '"status": "refused"'
            equal = there[what] == here[what] and wanted in here[what]["agent_logs"]  # Two that both do nothing are not the same thing done.
            different += not equal
            print(name.ljust(8), what.ljust(27), "same" if equal else "DIFFERENT\n  %s\n  %s" % (there[what], here[what]), "|", here[what]["agent_logs"][:70] if equal else "")
    print("%d answers compared, %d different" % (len(FILES) * (len(said) + 1), different))
    return different


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "lay":
        lay(pathlib.Path(sys.argv[2]))
    elif len(sys.argv) == 7 and sys.argv[1] in ("guids", "hands") and sys.argv[4] in ASK:
        way, url, place, round_, given, out = sys.argv[1:]
        told = (by_guids if way == "guids" else by_hands)(url.rstrip("/"), pathlib.Path(place), round_, pathlib.Path(given).read_text(encoding="utf-8"))
        pathlib.Path(out).write_text(json.dumps(told, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
        for one in told:
            print(one["delegate"], "|", one["status"], "|", one.get("title") or "yes %s no %s" % (one.get("yes"), one.get("no")), "|", one.get("seconds"), "s, tries", one["tries"])
        sys.exit(any(one["status"] != "on the record" for one in told))
    elif len(sys.argv) == 6 and sys.argv[1] == "same":
        sys.exit(bool(same(sys.argv[2].rstrip("/"), pathlib.Path(sys.argv[3]), sys.argv[4].rstrip("/"), pathlib.Path(sys.argv[5]))))
    else:
        sys.exit(__doc__)
