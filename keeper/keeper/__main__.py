"""keeper: python3 -m keeper <command>  (run with PYTHONPATH=keeper)

  scan <chats folder or file> [--card <brainstem>]   counts and words only, never chat content
  split <brainstem> <out folder>                      two specialist copies; Undo file written first
  idle <brainstem> [--days N] [--card]                propose merging a quiet specialist back
  merge <brainstem>                                   fold a specialist back into its parent
  undo <undo file>                                    undo a split or a merge
  snap <tool>                                         keep today's harness set (tool = claude-code, codex-cli, ...)
  rewind <tool> <YYYY-MM-DD>                          put back that day's set (test HOME only unless KEEPER_REAL=1)
  unrewind <tool>                                     exact Undo of the last rewind
  log                                                 the reflog
  carry|overnight|gate --home <temp HOME> --change c.json [--set set.json] [...]   carry a good change (real trial with --set); overnight runner
  collect                                                  keep new safe questions in the pool (run nightly)
  freeze [--pool] --n 3 [--chats DIR] [--record DIR] --out set.json        layer 1: your own past questions
  twin --set set.json --src DIR (--agent FILE | --soul TEXT) --out DIR   layer 3: shadow twin
  claims <run.json> [--rules] [--out rejudged.json]       second judge: action claims need a seen side effect
  veil <session> "<prompt>" [--names "A B,C D"] [--model] [--strict] [--cloud "copilot -p"]
                                                      strip on device, send to a cloud CLI, fill the answer back in
"""
import argparse, json, os, sys


def carry_main(argv):
    from .carry import Change, carry
    from .overnight import IdleGate, run_overnight
    from .trial import StubTrial, TwinTrial
    from . import settings
    p = argparse.ArgumentParser(prog="keeper")
    p.add_argument("cmd", choices=["carry", "overnight", "gate"])
    p.add_argument("--home", required=False)
    p.add_argument("--change", action="append", default=[])
    p.add_argument("--name", default="AIs")
    p.add_argument("--idle-min", type=float, default=10)
    p.add_argument("--max-cpu", type=float, default=0.30)
    p.add_argument("--poll", type=float, default=60)
    p.add_argument("--give-up", type=float, default=8 * 3600)
    p.add_argument("--set", help="replay set from `keeper freeze`: use the real trial (shadow twin)")
    p.add_argument("--src", default=None, help="Brainstem folder the throwaway copies come from (default: settings brainstem_src)")
    p.add_argument("--out", default="keeper-trials", help="where the trial evidence goes")
    p.add_argument("--ai", default="claude -p --model haiku")
    p.add_argument("--python", default=None, help="python that runs the throwaway Brainstem copies")
    p.add_argument("--stub", action="store_true", help="use the deterministic stand-in trial")
    a = p.parse_args(argv)
    import os
    if a.set and not a.stub:
        trial = TwinTrial(json.load(open(a.set)), os.path.expanduser(a.src or settings.brainstem_src()), os.path.abspath(a.out), ai=a.ai, python=a.python)
    else:
        trial = StubTrial()
    gate = IdleGate(max_cpu=a.max_cpu, idle_minutes=a.idle_min)
    if a.cmd == "gate":
        ok, why = gate.check(); print(json.dumps({"idle": ok, "why": why})); return 0
    changes = [Change.load(c) for c in a.change]
    if a.cmd == "carry":
        for c in changes:
            print(carry(c, a.home, trial).summary())
    else:
        print(json.dumps(run_overnight(a.home, changes, trial, a.name, gate, a.poll, a.give_up), indent=1))
    return 0


def main(a):
    if not a: print(__doc__); return 0
    c, rest = a[0], a[1:]
    if c in ("carry", "overnight", "gate"): return carry_main(a)
    if c in ("freeze", "twin", "collect"):
        from .twin_cli import main as twin_main
        return twin_main(a)
    if c == "claims":
        from . import claims as C
        ev = C.rejudge(json.load(open(rest[0])), "rules" if "--rules" in rest else "auto")
        if "--out" in rest: json.dump(ev, open(rest[rest.index("--out") + 1], "w"), indent=2)
        print(json.dumps({"claims_found": ev["claims_found"], "claims_flagged": ev["claims_flagged"],
                          "rules_only": ev["verdict_rules_only"], "with_claim_judge": ev["verdict"],
                          "finder": sorted({r["claims"][k]["finder"] for r in ev["questions"] for k in ("real", "twin")})}))
        return 0
    if c == "veil":
        from . import veil as V
        def opt(k, d=None): return rest[rest.index(k) + 1] if k in rest else d
        names = [n.strip() for n in (opt("--names") or "").split(",") if n.strip()]
        finder = V.local_finder() if "--model" in rest else None  # plug: KEEPER_MODEL or ~/.openrappter/keeper/model.json
        v = V.Veil(rest[0], names, finder, strict="--strict" in rest)
        try:
            ans, sent = v.ask(rest[1], V.cli_cloud(opt("--cloud")))
        except V.Leak as e:
            print(e); return 3
        print(json.dumps({"sent": sent, "answer": ans, "flags": [k for _, _, k in v.flags], "model": v.model_note}, ensure_ascii=False, indent=1))
        return 0
    from . import split as S, rewind as R
    if c == "scan":
        r = S.analyse([t for t, _ in S.read_chats(rest[0])])
        r.pop("labels")
        print(json.dumps(r))
        if "--card" in rest and r["split"]: S.split_card(rest[rest.index("--card") + 1], r)
    elif c == "split":
        r = S.split(rest[0], rest[1]); print(json.dumps(r) if r else "No clear second job; nothing to split.")
    elif c == "idle":
        n = int(rest[rest.index("--days") + 1]) if "--days" in rest else 30
        d = S.idle_days(rest[0]); print(json.dumps({"idle_days": None if d == float("inf") else round(d, 1), "propose_merge": d >= n}))
        if "--card" in rest and d >= n:
            S.merge_card(rest[0], json.loads(open(f"{rest[0]}/.keeper-split.json").read())["parent"], n)
    elif c == "merge": print(json.dumps(S.merge(rest[0])))
    elif c == "undo": S.undo(rest[0]); print("Undone.")
    elif c == "snap": print(R.snap(rest[0]))
    elif c == "rewind": print(json.dumps(R.rewind(rest[0], rest[1])))
    elif c == "unrewind": print(R.undo_last(rest[0]))
    elif c == "log":
        for e in R.log(): print(json.dumps(e))
    else: print(__doc__); return 2
    return 0

sys.exit(main(sys.argv[1:]))
