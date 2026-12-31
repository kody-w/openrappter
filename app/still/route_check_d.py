"""Fixed check: one shared word ('left', 'old', 'files') must not replay a saved chat, neither through the near-match
on its first ask nor through the last-used bonus. Each row: ask, the last chat used (or None), the right answer.
Runs nothing (STILL_DRY), no network. Exits 1 unless every row is right."""
import os, sys, json, tempfile
os.environ["STILL_QUIET_MISS"] = "1"; os.environ["STILL_DRY"] = "1"
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import engine

ASKS = [
    ("how much battery do I have left", None, "none"),
    ("how much memory do I have left", None, "none"),
    ("what's left on my calendar today", "space_check", "none"),
    ("find my old tax files", "big_files", "none"),
    # still answered: real follow-ups to the last chat
    ("How much space do I have left?", "space_check", "Space check"),
    ("show me old files I could clear out", "big_files", "Big files"),
]

def main():
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "saved"); ok = 0; rows = []
    for said, last, want in ASKS:
        sf = tempfile.mktemp(suffix=".json")
        if last: open(sf, "w").write(json.dumps({"last_app": last}))
        got = engine.converse(root, said, sf).get("app") or "none"
        ok += got == want; rows.append(f"{'ok ' if got == want else 'BAD'} {said!r} (last {last}) -> {got} (want {want})")
    print("\n".join(rows)); print(f"SCORE {ok} of {len(ASKS)}")
    sys.exit(0 if ok == len(ASKS) else 1)

if __name__ == "__main__": main()
