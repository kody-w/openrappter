"""Proof: the local model plug's second look catches names the patterns miss. Same 10 synthetic prompts as the veil proof.

Run: PYTHONPATH=keeper python3 proofs/veil_second_look.py [out.json]
Both passes run with NO names dictionary, so names can only be found by the patterns or the model.
A leak = an original value still in what would be sent. With the model, nothing may be sent while a leak is found.
"""
import json, os, sys, tempfile, time
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tests"))
os.environ["HOME"] = tempfile.mkdtemp()  # the veil map for this proof lives in a throwaway home
from keeper import veil as V, local_model as LM
from test_veil import PROMPTS, ORIGINALS


def run(finder):
    v = V.Veil(f"proof-{time.time()}", (), finder)
    sent, refused, notes = [], 0, set()
    for p in PROMPTS:
        try:
            _, s = v.ask(p, lambda x: "ok", None)
            sent.append(s)
        except V.Leak:
            refused += 1
        notes.add(v.model_note)
    text = "\n".join(sent).casefold()
    left = [o for o in ORIGINALS if o.casefold() in text]
    return {"sent": len(sent), "refused": refused, "left": left, "covered": len(ORIGINALS) - len(left), "notes": sorted(map(str, notes))}


plug = LM.setting()
a, b = run(None), run(V.local_finder(plug))
out = {"plug": plug, "of": len(ORIGINALS), "patterns_only": a, "with_second_look": b,
       "extra_catches": len(a["left"]) - len(b["left"]), "leaks_with_second_look": len(b["left"])}
print(json.dumps(out, indent=1))
if len(sys.argv) > 1: json.dump(out, open(sys.argv[1], "w"), indent=1)
