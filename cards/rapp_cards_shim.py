"""RarKeeper's bridge to RAPP's own card code (rapp_sdk.py from the RAR repo, pinned and run unmodified).

Usage: python3 rapp_cards_shim.py <rapp_sdk.py> <command>, with a JSON request on stdin and a JSON answer on stdout.
  words  {"seed": "<int>"}                    -> {"words": "SEVEN WORDS ..."}
  seed   {"words": "SEVEN WORDS ..."}          -> {"seed": "<int>"}
  cards  {"paths": [...]}                     -> {"cards": [{"path", "card" | null, "had_card", "problem"}]}
  shell  {"source": "<text>", "card": {...}}  -> {"text": "<.py.card text>"}
Everything card-shaped comes from the SDK (extract_card, mint_card, seed_to_words, words_to_seed). This file only
adds the seven words to a minted card and writes the `__card__` shell, as RAR's CONSTITUTION describes re-shelling.
"""
import importlib.util
import json
import pprint
import sys


def load(path):
    spec = importlib.util.spec_from_file_location("rapp_sdk", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def main():
    sdk = load(sys.argv[1])
    cmd = sys.argv[2]
    req = json.loads(sys.stdin.read() or "{}")
    if cmd == "words":
        out = {"words": sdk.seed_to_words(int(req["seed"]))}
    elif cmd == "seed":
        out = {"seed": str(sdk.words_to_seed(req["words"]))}
    elif cmd == "cards":
        cards = []
        for p in req["paths"]:
            had = sdk.extract_card(p)
            if had is not None:
                cards.append({"path": p, "card": had, "had_card": True})
                continue
            try:
                card = sdk.mint_card(p)
                card["incantation"] = sdk.seed_to_words(int(card["seed"]))
                card["seed"] = str(card["seed"])
                cards.append({"path": p, "card": card, "had_card": False})
            except Exception as e:  # no manifest, unreadable: the agent is filed without a card
                cards.append({"path": p, "card": None, "had_card": False, "problem": str(e)[:200]})
        out = {"cards": cards}
    elif cmd == "shell":
        src = req["source"].rstrip("\n")
        out = {"text": src + "\n\n\n__card__ = " + pprint.pformat(req["card"], sort_dicts=False, width=110) + "\n"}
    else:
        raise SystemExit(f"unknown command {cmd}")
    print(json.dumps(out))


if __name__ == "__main__":
    main()
