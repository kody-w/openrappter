#!/usr/bin/env python3
"""The Five-Minute Interview in one command (deck card "The Interview, in One Command").

    python3 scripts/interview.py target/release/openrappter [--without-memory]

A fresh copy with an empty home is asked the Brainstem's own first questions through /chat (first_interview_agent.py, which
checks every answer itself). Before that, another dino of the same copy is told something; this one must not know it.
--without-memory takes the memory away first: then it must fail, or the check is worth nothing."""
import glob, json, os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from a_fresh_copy import ask, fresh_copy
from first_interview_agent import interview, page


def main(program, memory):
    with fresh_copy(program, 18989) as (at, home):
        homes = os.path.join(home, ".openrappter", "mind", "homes")
        me = open(os.path.join(home, ".openrappter", "mind", "me.guid")).read().strip()
        other = next((h for h in sorted(os.listdir(homes)) if h != me and os.path.exists(os.path.join(homes, h, "card.json"))), None)
        if not other:
            sys.exit("There is no second dino in this copy to tell something.")
        if not memory:
            for f in glob.glob(os.path.join(home, ".openrappter", "mind", "**", "*memory_agent.py"), recursive=True):
                os.remove(f)
        ask(at, "Remember this: my sister's boat is called Marigold.", user_guid=other, session_id="told")
        r = interview(at)
        print(page(r))
        here = ask(at, "What is my sister's boat called?", session_id="other-home")[0]["response"]
        there = ask(at, "What is my sister's boat called?", session_id="asked-again", user_guid=other)[0]["response"]
        apart = "marigold" not in here.lower()
        knows = "marigold" in there.lower()
        print("  %s  told to another dino, not known here" % ("PASS" if apart else "FAIL"))
        print("  %s  and that one still knows it" % ("PASS" if knows else "FAIL"))
        ok = r["passed"] == r["of"] and apart and knows
        print("The interview is passed." if ok else "Not passed.")
        return 0 if ok else 1


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    sys.exit(main(sys.argv[1], "--without-memory" not in sys.argv))
