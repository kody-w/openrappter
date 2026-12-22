#!/usr/bin/env python3
"""Write one lineage of OpenRappter as a static RAPP/1 frame that can be loaded into context whole.

  RAPP1=<checkout of kody-w/rapp-1> scripts/lineage.py write <name> <commit> [<commit it began at>]
  RAPP1=<checkout of kody-w/rapp-1> scripts/lineage.py catch <decisions.json>
  RAPP1=<checkout of kody-w/rapp-1> scripts/lineage.py meaning <meaning.json>
  RAPP1=<checkout of kody-w/rapp-1> scripts/lineage.py verify

A frame lists every part the lineage grew since the two parted: where it is, what it says it is for, what it offers and
why it was added. The bytes stay in git, and each part names its blob, so a lineage can be
resumed from its frame: `git fetch origin <tip> && git switch -c <name> FETCH_HEAD`. Nothing here is run, and nothing is chosen: the
document says what a lineage is, and what goes back into the genus is decided by reading both. `catch` adds that decision to the genus's own stream, bound to the frames it was made from.
"""
import datetime
import json
import os
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, os.environ.get("RAPP1", ""))
import rapp  # noqa: E402  (the reference of kody-w/rapp-1; not copied here)

ANCESTOR = "f1b45cb6bfbfce15f47e9e1a5edfab31d9d54163"
OUT = Path(__file__).resolve().parent.parent / "docs" / "lineages"
CODE = re.compile(r"\.(rs|ts|mjs|py|swift|sh|ps1)$")
TEST = re.compile(r"(^|/)(tests?|__tests__|fixtures)/|\.test\.|(^|/)test_|_test\.")
SKIP = re.compile(r"(^|/)(dist|vendor|node_modules|assets)/")
OFFERS = re.compile(r"^\s*(?:pub (?:async )?(?:fn|struct|enum)|export (?:default )?(?:async )?(?:function|class|const|interface|type)"
                    r"|def|class|(?:public |final )*(?:class|struct|func)) +([A-Za-z][A-Za-z0-9_]*)", re.M)


def git(*args):
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True, encoding="utf-8", errors="replace",
                          cwd=OUT.parent.parent).stdout


def says(text):
    """What a file says about itself: its opening comment or docstring, up to the first blank line of it."""
    body = re.sub(r"^#!.*\n", "", text).lstrip()
    if found := re.match(r'(?:[rf]?"""|/\*\*?)(.*?)(?:"""|\*/)', body, re.S):
        lines = [re.sub(r"^\s*\* ?", "", line) for line in found[1].strip().splitlines()]
    else:
        lines = []
        for line in body.splitlines():
            found = re.match(r"\s*(?://[/!]?|#)(?!\[)\s?(.*)", line)
            if not found:
                break
            lines.append(found[1])
    lines = [line.strip() for line in lines]
    return " ".join(lines[:lines.index("")] if "" in lines else lines).strip()


def parts(tip, began):
    why = {}
    for block in git("log", "--reverse", "--format=%x01%s", "--name-only", f"{began}..{tip}").split("\x01")[1:]:
        subject, *names = block.strip().splitlines()
        for name in filter(None, names):
            why.setdefault(name, subject)
    blobs = {line.split("\t")[1]: line.split()[2] for line in git("ls-tree", "-r", tip).splitlines()}
    code, docs, tests = [], [], []
    for line in git("diff", "--no-renames", "--diff-filter=AM", "--name-status", ANCESTOR, tip).splitlines():
        how, path = line.split("\t")
        if SKIP.search(path):
            continue
        if TEST.search(path):
            tests.append(path)
        elif path.endswith(".md"):
            docs.append({"path": path, "blob": blobs[path], "title": next(
                (x.lstrip("# ") for x in git("show", f"{tip}:{path}").splitlines() if x.startswith("#")), "")})
        elif CODE.search(path):
            text = git("show", f"{tip}:{path}")
            code.append({"path": path, "blob": blobs[path], "lines": text.count("\n"), "grew": how == "A",
                         "says": says(text), "offers": list(dict.fromkeys(OFFERS.findall(text)))[:12],
                         "why": why.get(path, "")})
    return {"code": code, "docs": docs, "tests": tests}


def frames(name):
    return [json.loads(p.read_text(encoding="utf-8")) for p in sorted((OUT / name).glob("*.json"), key=lambda p: int(p.stem))]


def add(name, kind, payload):
    old = frames(name)
    stream = old[0]["stream_id"] if old else rapp.mint_rappid("kody-w", f"openrappter-{name}")
    utc = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    frame = rapp.build_frame(kind, stream, len(old), utc, payload, old[-1]["payload_hash"] if old else None)
    (OUT / name).mkdir(parents=True, exist_ok=True)
    (OUT / name / f"{len(old)}.json").write_text(json.dumps(frame, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{name}: frame {len(old)}")


def write(name, commit, start=ANCESTOR):
    tip = git("rev-parse", f"{commit}^{{commit}}").strip()
    began = git("rev-parse", f"{start}^{{commit}}").strip()
    old = frames(name)
    if old and old[-1]["payload"]["tip"] == tip:
        return print(f"{name}: nothing new since frame {old[-1]['seq']}")
    add(name, "body.lineage", {
        "schema": "openrappter-lineage/1", "lineage": name, "ancestor": ANCESTOR, "began": began, "tip": tip,
        "commits": int(git("rev-list", "--count", f"{began}..{tip}")), **parts(tip, began)})


def unknown(payload):
    """Parts a decision names that its lineage does not have."""
    has = {name: {c["path"] for f in frames(name) if f["frame_hash"] == wave for c in f["payload"]["code"]}
           for name, wave in payload["from"].items()}
    named = [(name, path) for row in payload["shared"] for name in has for path in row[name]]
    for row in payload["caught"]:
        other = next(name for name in has if name != row["from"])
        named += [(row["from"], p) for p in row["parts"]] + [(other, p) for p in row["joins"]]
    return [f"{name}: {path}" for name, path in named if path not in has[name]]


def catch(source):
    lineages = sorted(p.name for p in OUT.iterdir() if p.is_dir() and p.name != "genus")
    payload = {"schema": "openrappter-catch/1", "from": {n: frames(n)[-1]["frame_hash"] for n in lineages},
               **json.loads(Path(source).read_text(encoding="utf-8"))}
    if missing := unknown(payload):
        raise SystemExit("not in its lineage: " + ", ".join(missing))
    add("genus", "body.catch", payload)


def verify():
    for folder in sorted(p for p in OUT.iterdir() if p.is_dir()):
        head = None
        for path in sorted(folder.glob("*.json"), key=lambda p: int(p.stem)):
            frame = json.loads(path.read_text(encoding="utf-8"))
            ok, step, reason = rapp.verify_frame(frame, head, head["stream_id"] if head else frame["stream_id"])
            if not ok:
                raise SystemExit(f"{path}: step {step}: {reason}")
            body = frame["payload"]
            if folder.name == "genus":
                if missing := frame["kind"] == "body.catch" and unknown(body):
                    raise SystemExit(f"{path}: not in its lineage: {', '.join(missing)}")
            elif any(body[k] != v for k, v in parts(body["tip"], body["began"]).items()):
                raise SystemExit(f"{path}: does not match git")
            head = frame
        print(f"{folder.name}: every frame verifies")


if __name__ == "__main__":
    if sys.argv[1:2] == ["write"] and len(sys.argv) in (4, 5) and re.fullmatch(r"[a-z][a-z-]*", sys.argv[2]):
        write(*sys.argv[2:])
    elif sys.argv[1:2] == ["catch"] and len(sys.argv) == 3:
        catch(sys.argv[2])
    elif sys.argv[1:2] == ["meaning"] and len(sys.argv) == 3:
        add("genus", "body.meaning", json.loads(Path(sys.argv[2]).read_text(encoding="utf-8")))
    elif sys.argv[1:] == ["verify"]:
        verify()
    else:
        raise SystemExit(__doc__)
