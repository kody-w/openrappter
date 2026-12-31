"""The lab: how anything OpenRappter does with a model learns to work without one.

The loop is autoresearch's (github.com/karpathy/autoresearch: try one change, a fixed judge scores it, keep it or
throw it away). The record is the papers' (kody-w.github.io/papers):
  - the skill's no-model version is a living hologram: its identity is an append-only chain of tiles;
  - each try is a lens pass: the researcher (the model, while we still pay for one) proposes, it never decides;
  - the fixed judge with sealed cases is the only gate: a tile is kept only if the sealed score rises, or holds
    with a shorter file;
  - the best version is a projection of the chain: replaying the tiles (re-running the judge, re-checking every
    hash and every gate) rebuilds it byte for byte, so nobody has to be trusted.

    lab.py run <lab folder> <mind url> <tries> <openrappter> [run folder]   one JSON line per try, then a summary
    lab.py replay <run folder> <lab folder> <openrappter>                   {"same": true|false, ...}
    lab.py promote <run folder> <lab folder> <openrappter> <stack folder>   append only the tiles that beat the head to the master chain
    lab.py stream <stack address> <lab folder> <openrappter> [bets file]     fetch the master chain tile by tile (nothing kept on disk),
                                                                             re-judge every generation, pick the output and bet on it
The master chain (on RAR) holds only winners: tiles/<seq>.json, each linked to the one before, and head.json naming
the newest. Each tile is plain data (no model is called to check it), so any device can stream the whole chain from
the web and reach the same output, generation by generation. The bet (kodyw.com/my-ai-has-to-bet-on-done): how sure
it is = how many generations reproduced here; under half sure it refuses and says unverified; the bet is settled by
the judge re-run on this device, never by the chain's own word.
"""
import hashlib, json, os, shutil, subprocess, sys, tempfile, time, urllib.request
from pathlib import Path


def sha(b): return hashlib.sha256(b if isinstance(b, bytes) else b.encode()).hexdigest()
def canon(o): return json.dumps(o, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def judge(cfg, lab, text, exe, work):
    p = Path(work) / ("judge-" + Path(cfg["edit"]).name); p.write_text(text)
    cmd = [x.replace("{edit}", str(p)).replace("{openrappter}", exe).replace("{lab}", str(lab)) for x in cfg["judge"]]
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, timeout=cfg.get("budget_s", 60)).stdout
        return json.loads(out.strip().splitlines()[-1])
    except Exception as e:
        return {"error": f"{type(e).__name__}: {e}"}


def gate(new, best, new_text, best_text, cfg):
    """The only thing that decides. Sealed score up, or the same with a shorter file. Nothing else counts."""
    k = cfg.get("score", "sealed")
    if "error" in new or k not in new: return False
    if new[k] != best.get(k, -1): return new[k] > best.get(k, -1)
    return len(new_text) < len(best_text)


def public(r): return {k: v for k, v in r.items() if k != "shown_missed"}


def append(chain, tile):
    tile["seq"] = len(chain); tile["prev"] = chain[-1]["hash"] if chain else ""
    tile["hash"] = sha(canon({k: v for k, v in tile.items() if k != "hash"}))
    chain.append(tile); return tile


def save(run, chain):
    (Path(run) / "chain.jsonl").write_text("".join(canon(t) + "\n" for t in chain))


def ask(url, prompt):
    req = urllib.request.Request(url.rstrip("/") + "/chat", json.dumps({"user_input": prompt}).encode(), {"content-type": "application/json"})
    return json.loads(urllib.request.urlopen(req, timeout=300).read()).get("response", "")


def run(lab, url, tries, exe, run_dir=None):
    lab = Path(lab).resolve(); cfg = json.loads((lab / "lab.json").read_text())
    run_dir = Path(run_dir or lab / "runs" / time.strftime("%Y%m%d-%H%M%S")); run_dir.mkdir(parents=True, exist_ok=True)
    program = (lab / "program.md").read_text()
    best_text = (lab / cfg["edit"]).read_text(); best = judge(cfg, lab, best_text, exe, run_dir)
    chain = []
    append(chain, {"kind": "genesis", "lab": lab.name, "program_sha": sha(program), "judge": cfg["judge"], "score": cfg.get("score", "sealed"),
                   "body": best_text, "result": public(best), "kept": True})
    print(json.dumps({"try": 0, "baseline": public(best)}), flush=True)
    for i in range(1, int(tries) + 1):
        prompt = (f"{program}\n\nThe file ({cfg['edit']}) now:\n{best_text}\n\nEarlier tries (kept or not):\n"
                  + "\n".join(f"- {t.get('why', '')[:120]} -> kept {t['kept']}" for t in chain[1:][-8:])
                  + f"\n\nWhat the judge says about the shown cases now: {json.dumps({k: v for k, v in best.items() if 'sealed' not in k})[:2000]}\n\n"
                  "Make ONE small change that should help on cases you have NOT seen, not only these. Reply with a one-line reason, "
                  "then the whole new file between a line <<<FILE and a line FILE>>>. Nothing after it.")
        try: reply = ask(url, prompt)
        except Exception as e: reply = f"(no answer: {type(e).__name__})"
        why = (reply.split("<<<FILE")[0].strip().splitlines() or ["(no reason)"])[-1][:200]
        body = reply.split("<<<FILE", 1)[1].split("FILE>>>", 1)[0].strip("\n") + "\n" if "<<<FILE" in reply and "FILE>>>" in reply else None
        if body is not None and cfg["edit"].endswith(".json"):
            try: json.loads(body)
            except Exception: body = None
        r = judge(cfg, lab, body, exe, run_dir) if body is not None else {"error": "no usable file in the reply"}
        kept = body is not None and gate(r, best, body, best_text, cfg)
        append(chain, {"kind": "try", "lens": {"mind": url, "program_sha": sha(program)}, "input_sha": sha(best_text),
                       "body": body, "why": why, "result": public(r), "kept": kept})
        if kept: best, best_text = r, body
        save(run_dir, chain)
        print(json.dumps({"try": i, "kept": kept, "score": r.get(cfg.get("score", "sealed")), "why": why[:160]}), flush=True)
    save(run_dir, chain)
    (run_dir / Path(cfg["edit"]).name).write_text(best_text)
    print(json.dumps({"done": True, "best": public(best), "best_sha": sha(best_text), "chain": str(run_dir / "chain.jsonl"), "tiles": len(chain)}))


def replay(run_dir, lab, exe):
    """Rebuild the best version from the chain alone: every hash, every link, every judge result and every gate is
    checked again here. Nothing written in a tile is trusted."""
    lab = Path(lab).resolve(); cfg = json.loads((lab / "lab.json").read_text())
    chain = [json.loads(l) for l in (Path(run_dir) / "chain.jsonl").read_text().splitlines() if l.strip()]
    work = Path(run_dir) / "replay"; work.mkdir(exist_ok=True)
    prev, best, best_text, problems = "", None, None, []
    for t in chain:
        if t.get("prev") != prev: problems.append(f"tile {t.get('seq')} is not linked to the one before")
        if sha(canon({k: v for k, v in t.items() if k != "hash"})) != t.get("hash"): problems.append(f"tile {t.get('seq')} was changed")
        prev = t.get("hash")
        if t["kind"] == "genesis":
            best_text = t["body"]; best = judge(cfg, lab, best_text, exe, work)
            if public(best) != t["result"]: problems.append("the starting score does not match")
            continue
        r = judge(cfg, lab, t["body"], exe, work) if t.get("body") is not None else {"error": "no usable file in the reply"}
        if t.get("body") is not None and public(r) != t["result"]: problems.append(f"tile {t['seq']}: the judge says something else now")
        kept = t.get("body") is not None and gate(r, best, t["body"], best_text, cfg)
        if kept != t["kept"]: problems.append(f"tile {t['seq']}: the gate would decide differently")
        if kept: best, best_text = r, t["body"]
    on_disk = (Path(run_dir) / Path(cfg["edit"]).name)
    same = on_disk.exists() and on_disk.read_text() == best_text and not problems
    return {"same": same, "tiles": len(chain), "best_sha": sha(best_text or ""), "problems": problems[:10]}


def _fetch(base, rel):
    if base.startswith("file://"):   # file:///a, file://localhost/a, file:///C:/a all become a real path on this computer
        from urllib.parse import urlparse
        from urllib.request import url2pathname
        return Path(url2pathname(urlparse(base).path), rel).read_bytes()
    return urllib.request.urlopen(base.rstrip("/") + "/" + rel + "?t=%d" % time.time(), timeout=60).read()


def promote(run_dir, lab, exe, stack):
    """Append to the master chain only the kept tiles that beat its current head (re-judged here). Only a run whose
    own chain replays cleanly may promote. The stack folder is a RAR stack: pack.json, head.json, tiles/."""
    rep = replay(run_dir, lab, exe)
    if not rep["same"]: return {"promoted": 0, "why": "the run does not replay to the same version", **rep}
    lab = Path(lab).resolve(); cfg = json.loads((lab / "lab.json").read_text())
    st = Path(stack); (st / "tiles").mkdir(parents=True, exist_ok=True)
    head = json.loads((st / "head.json").read_text()) if (st / "head.json").exists() else None
    work = Path(tempfile.mkdtemp())
    tiles = [json.loads((st / "tiles" / f"{i:05d}.json").read_text()) for i in range(head["tiles"])] if head else []
    best_text = tiles[-1]["body"] if tiles else None
    best = judge(cfg, lab, best_text, exe, work) if tiles else None
    added = 0
    for t in [json.loads(l) for l in (Path(run_dir) / "chain.jsonl").read_text().splitlines() if l.strip()]:
        if not t["kept"] or t.get("body") is None: continue
        r = judge(cfg, lab, t["body"], exe, work)
        if tiles and not gate(r, best, t["body"], best_text, cfg): continue
        tile = {"seq": len(tiles), "prev": tiles[-1]["hash"] if tiles else "", "lab": lab.name, "judge": cfg["judge"],
                "score": cfg.get("score", "sealed"), "body": t["body"], "result": public(r), "why": t.get("why", "the starting version")}
        tile["hash"] = sha(canon(tile))
        (st / "tiles" / f"{tile['seq']:05d}.json").write_text(canon(tile) + "\n")
        tiles.append(tile); best, best_text = r, t["body"]; added += 1
    if not tiles: return {"promoted": 0, "why": "nothing to promote"}
    (st / "head.json").write_text(canon({"lab": lab.name, "tiles": len(tiles), "head": tiles[-1]["hash"], "best_sha": sha(best_text)}) + "\n")
    return {"promoted": added, "tiles": len(tiles), "head": tiles[-1]["hash"][:16], "best_sha": sha(best_text)}


def stream(base, lab, exe, bets=None):
    """Stream the master chain, re-judge every generation here, pick the output, and bet on it."""
    lab = Path(lab).resolve(); cfg = json.loads((lab / "lab.json").read_text())
    head = json.loads(_fetch(base, "head.json"))
    work = Path(tempfile.mkdtemp())
    prev, best, best_text, passed, notes = "", None, None, 0, []
    for i in range(head["tiles"]):
        t = json.loads(_fetch(base, f"tiles/{i:05d}.json"))          # one tile in memory at a time; nothing kept
        ok = t.get("prev") == prev and sha(canon({k: v for k, v in t.items() if k != "hash"})) == t.get("hash")
        r = judge(cfg, lab, t["body"], exe, work)
        ok = ok and public(r) == t["result"] and (best is None or gate(r, best, t["body"], best_text, cfg))
        if ok: passed += 1; best, best_text = r, t["body"]
        else: notes.append(f"generation {i} did not hold here")
        prev = t.get("hash")
    shutil.rmtree(work, ignore_errors=True)
    sure = passed / head["tiles"] if head["tiles"] else 0
    picked = sha(best_text or "")
    out = {"generations": head["tiles"], "held": passed, "picked_sha": picked, "matches_head": picked == head.get("best_sha"),
           "result": public(best or {}), "notes": notes[:5]}
    if sure < 0.5:
        out["bet"] = {"placed": False, "why": "less than half the generations held here, so this is unverified"}
    else:
        stake = max(1, round(50 * sure))
        won = picked == head.get("best_sha") and passed == head["tiles"]
        out["bet"] = {"placed": True, "sure": round(sure, 3), "stake": stake, "won": won, "pays": round(stake / 10) if won else -stake,
                      "settled_by": "the judge re-run on this device, generation by generation"}
        if bets:
            Path(bets).parent.mkdir(parents=True, exist_ok=True)
            with open(bets, "a") as f: f.write(canon({"at": time.strftime("%Y-%m-%dT%H:%M:%S"), "lab": lab.name, "claim": f"{lab.name} output {picked[:16]} is the best", **out["bet"]}) + "\n")
    return out


if __name__ == "__main__":
    a = sys.argv[1:]
    if a and a[0] == "run": run(*a[1:])
    elif a and a[0] == "replay": print(json.dumps(replay(*a[1:])))
    elif a and a[0] == "promote": print(json.dumps(promote(*a[1:])))
    elif a and a[0] == "stream": print(json.dumps(stream(*a[1:])))
    else: print(__doc__)
