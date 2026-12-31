#!/usr/bin/env python3
"""A recorded fake of the `rar-keeper` program (contracts/rar-keeper.v1.json), for OpenRappter's consumer tests.

Read-only commands replay envelopes recorded from the real program (rar-keeper.v1/*.recorded.json, made by
scripts/record_keeper.sh). Commands with side effects (init, adopt, deck-list, deck-use, summon) keep state and answer
in the recorded shapes; tests/stack.rs checks the fake's shapes against the recordings. State lives in $FAKE_RK_DIR:
  down            the keeper isn't answering (exit 1, no envelope) until `service start` heals it
  calls.log       one line per call
  <cmd>.json      an envelope's data to answer with instead of the recording
$FAKE_RK_RECORDINGS points at the recordings when the fake is copied elsewhere (the stack e2e installs it).
`brainstem ensure` runs $FAKE_RK_HEAL (a shell command) to bring the fake Brainstem back.
`deck-use <Deck>` sheds that deck's cards (the agent without its __card__ shell) into $FAKE_BRAINSTEM_AGENTS.
"""
import hashlib, json, os, re, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
STATE = os.environ.get("FAKE_RK_DIR", ".")
os.makedirs(STATE, exist_ok=True)
args = [a for a in sys.argv[1:] if a != "--json"]
open(os.path.join(STATE, "calls.log"), "a").write(" ".join(args) + "\n")
if os.path.exists(os.path.join(STATE, "down")) and args[:2] != ["service", "start"]:
    sys.exit(1)


def recorded(name):
    p = os.path.join(os.environ.get("FAKE_RK_RECORDINGS") or os.path.join(HERE, "rar-keeper.v1"), f"{name}.recorded.json")
    return json.load(open(p))["data"] if os.path.exists(p) else None


def state(name, default):
    p = os.path.join(STATE, f"{name}.json")
    return json.load(open(p)) if os.path.exists(p) else default


def save(name, v):
    json.dump(v, open(os.path.join(STATE, f"{name}.json"), "w"))


def out(command, data, code=0):
    print(json.dumps({"schema": "rar-keeper/1", "command": command, "ok": code in (0, 4), "exit": code, "data": data}))
    sys.exit(code)


cmd = args[0] if args else "summary"
if cmd == "rars":
    out("rars", state("rars", {"muted": [], "rars": []}))  # no home RAR until init makes one
if cmd in ("doctor", "log", "needs", "summary"):
    out(cmd, state(cmd, recorded(cmd) or {}), 3 if cmd == "needs" and state(cmd, {}).get("open") else 0)
if cmd == "service" and args[1:2] == ["start"]:
    try: os.remove(os.path.join(STATE, "down"))
    except FileNotFoundError: pass
    out("service", {"service": "running"})
if cmd == "brainstem" and args[1:2] == ["ensure"]:
    if os.environ.get("FAKE_RK_HEAL"): subprocess.Popen(os.environ["FAKE_RK_HEAL"], shell=True, start_new_session=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    out("brainstem", {"installed": True, "healthy": True, "signed_in": True})
if cmd == "decide":
    n = state("needs", {"open": []})
    n["open"] = [x for x in n["open"] if x["id"] != args[1]]
    save("needs", n)
    out("decide", {"id": args[1], "choice": args[2], "then": None})
HOME_RAR = "local:~/.rar-keeper/home-rar"
if cmd == "init":
    # Like the real init: it ensures the Brainstem (a second fake on a taken port just exits) and makes a home RAR
    # that holds only the keeper's own agent and no cards (recorded: init, rars, deck-list.empty).
    if os.environ.get("FAKE_RK_HEAL"): subprocess.Popen(os.environ["FAKE_RK_HEAL"], shell=True, start_new_session=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    r = state("rars", {"rars": [], "muted": []})
    if not any(x.get("home") for x in r["rars"]):
        r["rars"].append(dict(recorded("rars")["rars"][0]))
        save("rars", r)
    out("init", recorded("init"))
if cmd == "adopt":
    # The real adopt files a card exactly as it is (rapp verdict included); deck-list then finds it by its name.
    path = args[1]
    name = os.path.basename(path)
    sha = hashlib.sha256(open(path, "rb").read()).hexdigest()
    cards = state("cards", [])
    m = re.match(r"(.+?)\.py\.card(?:\.(\w+))?$", name)
    if m and not any(c["file"] == name for c in cards):
        cards.append({"stem": m.group(1), "deck": m.group(2), "file": name, "source": path})
        save("cards", cards)
    sample = recorded("adopt.card")
    row = {"file": f"orphans/@me/openrappter-rappter/{name}", "name": name, "origin": path, "rapp": sample["filed"][0]["rapp"], "replaced": False, "sha256": sha, "shas": [sha]}
    out("adopt", {"branch": None, "commit": "0" * 40, "filed": [row], "held": [], "id": "f-fake", "pr": None, "rapp_nonconformant": sample["rapp_nonconformant"], "rar": HOME_RAR})
if cmd == "deck-list":
    cards = state("cards", [])
    decks = {}
    for c in cards:
        if c["deck"]: decks.setdefault(c["deck"], []).append(c["stem"])
    out("deck-list", {"active": state("deck", {}).get("active"), "cards": len(cards), "loose_cards": sum(1 for c in cards if not c["deck"]),
                      "decks": [{"deck": d, "cards": sorted(v)} for d, v in sorted(decks.items())]})
if cmd == "deck-use":
    want = args[1] if len(args) > 1 else ""
    mine = [c for c in state("cards", []) if c["deck"] == want]
    if not mine: out("deck-use", {"error": f"There's no deck called {want} in your RAR. rar-keeper deck list shows them."}, 2)
    to = os.environ.get("FAKE_BRAINSTEM_AGENTS")
    written = []
    for c in mine:
        bare = open(c["source"]).read().split("\n\n# RAR card shell")[0].rstrip("\n") + "\n"
        if to:
            dst = os.path.join(to, c["stem"] + ".py")
            open(dst, "w").write(bare)
            written.append({"path": dst, "sha256": hashlib.sha256(bare.encode()).hexdigest()})
    save("deck", {"active": want})
    out("deck-use", {"deck": want, "id": "d-fake", "loaded": len(written), "replaced": [], "unloaded": [], "skipped": [], "written": written})
if cmd == "summon":
    words = " ".join(args[1:])
    if not (words.isdigit() or len(words.split()) == 7):
        out("summon", recorded("summon.offline"), 2)
    sha = hashlib.sha256(words.encode()).hexdigest()
    out("summon", {"id": "s-fake", "seed": words, "name": "summoned_agent", "rar": "kody-w/RAR", "sha256": sha, "card": "~/.rar-keeper/home-rar/cards/@me/summoned_agent.py.card", "loaded": []})
if cmd in ("orphans", "version"):
    out(cmd, state(cmd, recorded(cmd)))
if cmd == "carry":
    out("carry", {"action": args[1], "from": args[2] if len(args) > 2 else None, "answers": True})
if cmd == "undo":
    out("undo", {"id": args[1] if len(args) > 1 else "last", "undone": True})
out("help", {"commands": []})
