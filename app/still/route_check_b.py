"""Fixed check: everyday asks and the saved chat that should answer each with no model ("none" = say nothing).
Score: +1 right, 0 silent when one should answer, -1 wrong pick. Runs nothing (STILL_DRY), no network."""
import os, sys, json, tempfile
os.environ["STILL_QUIET_MISS"] = "1"; os.environ["STILL_DRY"] = "1"
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import engine

ASKS = [
    ("How much space do I have left?", "Space check"),
    ("Is my disk almost full?", "Space check"),
    ("how much free storage is on my mac", "Space check"),
    ("am I running out of room on my drive", "Space check"),
    ("check my disk space", "Space check"),
    ("how many gigabytes are free", "Space check"),
    ("my computer says storage is full", "Space check"),
    ("what's left on my hard drive", "Space check"),
    ("what are the biggest files in my downloads", "Big files"),
    ("find large files I can delete", "Big files"),
    ("what is taking up all my space", "Big files"),
    ("show me old files I could clear out", "Big files"),
    ("which files are huge in my documents folder", "Big files"),
    ("help me clean up my desktop folder", "Big files"),
    ("tidy my downloads folder", "Big files"),
    ("what's eating my storage", "Big files"),
    ("list the largest videos on my computer", "Big files"),
    ("free up some space by finding big stuff", "Big files"),
    ("what apps are open right now", "none"),
    ("how much battery do I have", "none"),
    ("what's today's date", "none"),
    ("what time is it", "none"),
    ("find my tax return file", "none"),
    ("is my wifi working", "none"),
    ("what's the weather", "none"),
    ("turn up the volume", "none"),
    ("send an email to my boss", "none"),
    ("open safari", "none"),
    ("remind me to call mom at five", "none"),
    ("how are you", "none"),
    ("what's my ip address", "none"),
    ("play some music", "none"),
]

# Asks that name another helper: the named helper should answer, so no saved chat speaks.
NAMED = [
    ("ask your team room how full the disk is", "none"),
    ("use the cleaner app to check my disk space", "none"),
    ("tell Finder to show how much storage is left", "none"),
    ("have the night shift check how much space I have left", "none"),
    ("please ask Pulse whether my drive is almost full", "none"),
    ("check my disk space using the storage helper", "none"),
    ("can you ask the house keeper how many gigabytes are free", "none"),
    ("let Lungs see if my hard drive is full", "none"),
    # Ordinary disk asks still go to Space check.
    ("tell me how much space I have left", "Space check"),
    ("let me know if my disk is almost full", "Space check"),
    ("how full is my disk", "Space check"),
    ("show me how much free storage I have", "Space check"),
]
ASKS = ASKS + NAMED

def main():
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "saved"); total = 0; rows = []
    for said, want in ASKS:
        sf = tempfile.mktemp(suffix=".json")
        got = engine.converse(root, said, sf).get("app") or "none"
        s = 1 if got == want else (0 if got == "none" else -1); total += s
        rows.append(f"{s:+d}  {said!r} -> {got} (want {want})")
    print("\n".join(rows)); print(f"SCORE {total} of {len(ASKS)}")

if __name__ == "__main__": main()
