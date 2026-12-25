#!/usr/bin/env python3
"""How long does an answer take? (deck card "Under Two Seconds")

    python3 scripts/how-quick.py target/release/openrappter [seconds of rest, default 600]

Opens a copy with an empty home that thinks with the sign-in of this computer's Brainstem (read only), lets it rest, asks one
short question, and then 20 more, one after another, each in a chat of its own. It prints what goes into docs/claims.md: the
first after the rest, the middle one of the 20, the slowest, and who answered. The copy and its home are gone afterwards."""
import os, platform, statistics, subprocess, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from a_fresh_copy import ask, fresh_copy

ASKS = """What is the capital of Peru?|Name three trees that lose their leaves.|What is 15 percent of 80?|How do I say thank you in Italian?
What is a haiku?|Is a tomato a fruit?|How many minutes are in a day?|Give me a word for very tired.|What do bees eat in winter?|Who wrote Emma?
What is the opposite of brave?|How long do I boil an egg?|What does RSVP mean?|Name a river in Egypt.|What color do blue and yellow make?|How far is the moon?
What is a good name for a cat?|How do I spell necessary?|What day comes after Sunday?|What is the plural of goose?""".replace("\n", "|").split("|")


def main(program, rest):
    def one(at, words, n):
        v, took = ask(at, words, session_id="quick-%d" % n)
        return took, v.get("model") or "?"

    with fresh_copy(program, 18990) as (at, _):
        time.sleep(rest)
        first = one(at, "What is the capital of Norway?", 0)
        all_ = [one(at, w, i + 1) for i, w in enumerate(ASKS)]
    took = sorted(t for t, _ in all_)
    who = sorted({m for _, m in all_ + [first]})
    chip = subprocess.run(["sysctl", "-n", "machdep.cpu.brand_string"], capture_output=True, text=True).stdout.strip() if sys.platform == "darwin" else platform.processor()
    print("first after %d s of rest: %.1f s" % (rest, first[0]))
    print("middle of %d: %.1f s (quickest %.1f, slowest %.1f)" % (len(took), statistics.median(took), took[0], took[-1]))
    print("under two seconds: %d of %d" % (sum(t < 2 for t in took), len(took)))
    print("answered by: %s" % ", ".join(who))
    print("on: %s, %s %s" % (chip, platform.system(), platform.mac_ver()[0] or platform.release()))
    return 0 if statistics.median(took) < 2 and first[0] < 4 else 1


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    sys.exit(main(sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 600))
