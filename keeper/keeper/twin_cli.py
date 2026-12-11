"""keeper freeze | keeper twin (dispatched from __main__). Usage:
  python3 -m keeper freeze --n 3 [--chats DIR] [--record DIR] --out set.json
  python3 -m keeper twin --set set.json --src DIR (--agent FILE | --soul TEXT) --out DIR [--real URL]
"""
import argparse
import json
import os
import sys

from . import replayset, settings, twin

HOME = os.path.expanduser


def main(argv=None):
    p = argparse.ArgumentParser(prog="keeper")
    sub = p.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("freeze")
    f.add_argument("--n", type=int, default=10)
    f.add_argument("--chats", default=HOME("~/.openrappter/chats/kept"))
    f.add_argument("--record", default=HOME("~/.openrappter/record"))
    f.add_argument("--out", required=True)
    f.add_argument("--dry", action="store_true", help="also replay questions that would act, as 'say what you would do'")
    f.add_argument("--pool", action="store_true", help="take the newest from the kept pool (keeper collect)")
    c = sub.add_parser("collect")
    c.add_argument("--chats", default=HOME("~/.openrappter/chats/kept"))
    c.add_argument("--record", default=HOME("~/.openrappter/record"))
    c.add_argument("--pool", default=replayset.POOL)
    t = sub.add_parser("twin")
    t.add_argument("--set", required=True)
    t.add_argument("--src", default=settings.brainstem_src(), help="Brainstem folder the copies come from (settings: brainstem_src)")
    g = t.add_mutually_exclusive_group(required=True)
    g.add_argument("--agent")
    g.add_argument("--soul")
    t.add_argument("--out", required=True)
    t.add_argument("--real", default=None, help="real Brainstem URL, read with GET /health only")
    t.add_argument("--ai", default="claude -p --model haiku")
    t.add_argument("--python", default=None, help="default: the Python the Brainstem itself runs with")
    a = p.parse_args(argv)
    if a.cmd == "collect":
        added, total = replayset.collect(a.chats, a.record, a.pool)
        print(f"kept {added} new question(s); the pool has {total}")
        return 0
    if a.cmd == "freeze":
        s = replayset.from_pool(a.n) if a.pool else replayset.freeze(a.n, a.chats, a.record, dry_run=a.dry)
        json.dump(s, open(a.out, "w"), indent=2)
        print(f"froze {len(s['questions'])} of {a.n} asked; seen {s['seen']}, "
              f"skipped {s['skipped_secret']} with secrets, {s['skipped_unsafe']} not safe to replay")
        return 0
    change = {"kind": "agent", "path": os.path.abspath(a.agent)} if a.agent else {"kind": "soul", "text": a.soul}
    ev = twin.run(json.load(open(a.set)), a.src, change, a.out, ai=a.ai, python=a.python, real_url=a.real)
    v = ev["verdict"]
    print(f"twin won {v['wins']} of {v['of']} ({v['rule']}); ready card: {'yes' if v['ready'] else 'no'}"
          + (f"; safe mode: {ev['safe_mode']['reason']}" if ev["safe_mode"] else ""))
    return 0

