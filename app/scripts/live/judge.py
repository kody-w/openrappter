#!/usr/bin/env python3
"""Live-chat judge: what unit tests can't see. Real phrases go to the creature's live mind on this computer (the
same way a person asks, through `openrappter --say`); each answer must come within its time and say what it must.
Catches a wrong answer, a slow answer, or a mind that ignores an ability.

  python3 scripts/live/judge.py [--program PATH] [--chats scripts/live/chats.json] [--out live.json]
  python3 scripts/live/judge.py --install-nightly     every night at 07:30, against the installed app (macOS)
  python3 scripts/live/judge.py --uninstall-nightly

Prints one line per chat and `SCORE passed/total`; exits 1 when any chat fails. Some chats leave a card or a
report behind (feed me, something's wrong); those are taken away again afterwards.
"""
import argparse, json, os, re, shutil, subprocess, sys, time
from pathlib import Path

HERE = Path(__file__).resolve().parent


def default_program():
    for p in [os.environ.get("OPENRAPPTER"), "/Applications/OpenRappter.app/Contents/MacOS/openrappter", shutil.which("openrappter")]:
        if p and Path(p).is_file():
            return p
    sys.exit("No openrappter program found: pass --program")


def judge(chat, reply, seconds):
    low = reply.lower()
    why = []
    if seconds > chat.get("max_seconds", 60):
        why.append(f"took {seconds:.0f}s, more than {chat['max_seconds']}s")
    missing = [w for w in chat.get("has", []) if w.lower() not in low]
    if missing:
        why.append(f"never said {missing}")
    if chat.get("any") and not any(w.lower() in low for w in chat["any"]):
        why.append(f"said none of {chat['any']}")
    if chat.get("regex") and not re.search(chat["regex"], reply):
        why.append(f"no match for {chat['regex']}")
    return why


LABEL = "com.openrappter.live-judge"


def nightly(install):
    """A per-person LaunchAgent that runs this judge every night against the installed app; results go to
    ~/.openrappter/logs/live-<date>.json. Removing it takes nothing else away."""
    plist = Path.home() / "Library" / "LaunchAgents" / f"{LABEL}.plist"
    subprocess.run(["launchctl", "bootout", f"gui/{os.getuid()}/{LABEL}"], capture_output=True)
    if not install:
        plist.unlink(missing_ok=True)
        print("The nightly live-chat judge is off.")
        return 0
    logs = Path.home() / ".openrappter" / "logs"; logs.mkdir(parents=True, exist_ok=True)
    # Its own copy, so the nightly run never depends on where this repository is checked out.
    keep = Path.home() / ".openrappter" / "live-judge"; keep.mkdir(parents=True, exist_ok=True)
    shutil.copy2(Path(__file__).resolve(), keep / "judge.py"); shutil.copy2(Path(__file__).resolve().parent / "chats.json", keep / "chats.json")
    me = keep / "judge.py"
    script = f'cd "{logs}" && /usr/bin/python3 "{me}" --chats "{keep / "chats.json"}" --out "live-$(date +%F).json" > "live-$(date +%F).txt" 2>&1'
    plist.parent.mkdir(parents=True, exist_ok=True)
    plist.write_text(f"""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>{LABEL}</string>
  <key>ProgramArguments</key><array><string>/bin/sh</string><string>-c</string><string>{script.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;').replace('"', '&quot;')}</string></array>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>7</integer><key>Minute</key><integer>30</integer></dict>
</dict></plist>
""")
    r = subprocess.run(["launchctl", "bootstrap", f"gui/{os.getuid()}", str(plist)], capture_output=True, text=True)
    print(f"The live-chat judge runs every night at 07:30; results in {logs}/live-<date>.json." if r.returncode == 0 else f"Couldn't start it: {r.stderr.strip()}")
    return r.returncode


def main(argv=None):
    if argv is None: argv = sys.argv[1:]
    if "--install-nightly" in argv or "--uninstall-nightly" in argv:
        return nightly("--install-nightly" in argv)
    ap = argparse.ArgumentParser()
    ap.add_argument("--program", default=None)
    ap.add_argument("--chats", default=str(HERE / "chats.json"))
    ap.add_argument("--out", default="live.json")
    a = ap.parse_args(argv)
    program = a.program or default_program()
    chats = json.loads(Path(a.chats).read_text())["chats"]
    home = Path.home() / ".openrappter"
    before_needs = set(os.listdir(home / "needs")) if (home / "needs").is_dir() else set()
    before_reports = set(os.listdir(home / "reports")) if (home / "reports").is_dir() else set()
    rows, passed = [], 0
    for chat in chats:
        t = time.time()
        try:
            p = subprocess.run([program, "--say", chat["say"]], capture_output=True, text=True, timeout=chat.get("max_seconds", 60) + 60)
            reply = (p.stdout or "").strip() or (p.stderr or "").strip()
        except subprocess.TimeoutExpired:
            reply = ""
        seconds = time.time() - t
        why = judge(chat, reply, seconds)
        passed += not why
        rows.append({"say": chat["say"], "result": "PASS" if not why else "FAIL", "seconds": round(seconds, 1), "why": why, "reply": reply[:300]})
        print(f"{'PASS' if not why else 'FAIL'} {chat['say']!r} ({seconds:.0f}s){' :: ' + '; '.join(why) if why else ''}")
    # What the judge itself left behind (cards, reports) goes away again; the person's own stay.
    for d, before in ((home / "needs", before_needs), (home / "reports", before_reports)):
        if d.is_dir():
            for name in set(os.listdir(d)) - before:
                try:
                    (d / name).unlink()
                except OSError:
                    pass
    Path(a.out).write_text(json.dumps({"judge": "live-chat", "program": program, "at": time.strftime("%Y-%m-%dT%H:%M:%S"), "chats": rows}, indent=1))
    print(f"SCORE {passed}/{len(chats)}")
    return 0 if passed == len(chats) else 1


if __name__ == "__main__":
    sys.exit(main())
