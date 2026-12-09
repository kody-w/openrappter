"""The lab: the autoresearch pattern (github.com/karpathy/autoresearch) for anything OpenRappter does with a model
that should one day work without one.

    lab.py <lab folder> <mind url> <tries> <openrappter binary> [run folder]  -> one JSON line per try, then a summary

A lab folder holds program.md (the instructions, written by a person), lab.json (which ONE file may change, the fixed
judge command and its time budget) and that file. Each try: the researcher (the model, while we still pay for one)
reads program.md, the file, the last results and the shown cases the judge missed, and writes the whole file again.
The judge scores it; the change is kept only if the score that counts (sealed cases the researcher never sees) goes
up, or stays the same with a better tie-break or a shorter file. Otherwise it is thrown away. Every try is a row in
results.tsv. The lab's own file is never changed: the best so far lives in the run folder.
"""
import json, os, shutil, subprocess, sys, time, urllib.request
from pathlib import Path


def judge(cfg, lab, path, exe):
    cmd = [x.replace("{edit}", str(path)).replace("{openrappter}", exe).replace("{lab}", str(lab)) for x in cfg["judge"]]
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, timeout=cfg.get("budget_s", 60)).stdout
        return json.loads(out.strip().splitlines()[-1])
    except Exception as e:
        return {"error": f"{type(e).__name__}: {e}"}


def ask(url, prompt):
    req = urllib.request.Request(url.rstrip("/") + "/chat", json.dumps({"user_input": prompt}).encode(), {"content-type": "application/json"})
    return json.loads(urllib.request.urlopen(req, timeout=300).read()).get("response", "")


def better(new, best, cfg, new_len, best_len):
    k, t = cfg.get("score", "score"), cfg.get("tiebreak")
    if "error" in new: return False
    if new.get(k, -1) != best.get(k, -1): return new.get(k, -1) > best.get(k, -1)
    if t and new.get(t, -1) != best.get(t, -1): return new.get(t, -1) > best.get(t, -1)
    return new_len < best_len


def main(lab, url, tries, exe, run=None):
    lab = Path(lab).resolve(); cfg = json.loads((lab / "lab.json").read_text())
    run = Path(run or lab / "runs" / time.strftime("%Y%m%d-%H%M%S")); run.mkdir(parents=True, exist_ok=True)
    best_file = run / cfg["edit"]; shutil.copy(lab / cfg["edit"], best_file)
    best = judge(cfg, lab, best_file, exe)
    tsv = run / "results.tsv"; tsv.write_text("try\tscore\ttiebreak\tkept\twhat\n")
    row = lambda i, r, kept, what: tsv.open("a").write(f"{i}\t{r.get(cfg.get('score'), 'x')}\t{r.get(cfg.get('tiebreak'), '')}\t{kept}\t{what}\n")
    row(0, best, "baseline", "as it was")
    print(json.dumps({"try": 0, "baseline": best}), flush=True)
    program = (lab / "program.md").read_text()
    for i in range(1, int(tries) + 1):
        current = best_file.read_text()
        prompt = (f"{program}\n\nThe file ({cfg['edit']}) now:\n{current}\n\nResults so far:\n{tsv.read_text()[-1500:]}\n\n"
                  f"What the judge says about the shown cases now: {json.dumps({k: v for k, v in best.items() if 'sealed' not in k})[:2000]}\n\n"
                  "Make ONE small change that should raise the score. Reply with a one-line reason, then the whole new file "
                  "between a line <<<FILE and a line FILE>>>. Nothing after it.")
        try: reply = ask(url, prompt)
        except Exception as e: row(i, {}, "no", f"the researcher did not answer ({type(e).__name__})"); continue
        if "<<<FILE" not in reply or "FILE>>>" not in reply: row(i, {}, "no", "no file in the reply"); continue
        why = reply.split("<<<FILE")[0].strip().splitlines()[-1:] or ["(no reason)"]
        body = reply.split("<<<FILE", 1)[1].split("FILE>>>", 1)[0].strip("\n") + "\n"
        if cfg["edit"].endswith(".json"):
            try: json.loads(body)
            except Exception: row(i, {}, "no", "not valid JSON"); continue
        cand = run / ("try-%d-" % i + cfg["edit"]); cand.write_text(body)
        r = judge(cfg, lab, cand, exe)
        kept = better(r, best, cfg, len(body), len(current))
        if kept: shutil.copy(cand, best_file); best = r
        row(i, r, "yes" if kept else "no", why[0][:160].replace("\t", " "))
        print(json.dumps({"try": i, "kept": kept, "score": r.get(cfg.get("score")), "tiebreak": r.get(cfg.get("tiebreak")), "why": why[0][:160]}), flush=True)
    print(json.dumps({"done": True, "best": {k: v for k, v in best.items() if k != "shown_missed"}, "best_file": str(best_file), "results": str(tsv)}))


if __name__ == "__main__":
    main(*sys.argv[1:])
