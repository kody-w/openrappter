#!/usr/bin/env python3
"""Say whether main is well, before anything more is merged into it. It only reads.

Every CI check has a last real answer on main. A cancelled or unfinished check is no answer, so the commit before it is
asked. If the last answer of any check is a failure, main is broken: merge nothing but the mend or the undo. The commits
that may have done it are those after the last good answer, up to the failed one.

Exit code 0: nothing is known to be broken; a check without any answer is named. 1: broken. 2: cannot tell, which is not
a yes.
"""

import argparse
import json
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

BROKEN = ("failure", "timed_out", "startup_failure", "action_required")


def verdicts(commits, checks):
    """The last real answer of every check. `commits` is newest first; `checks` maps a sha to its (name, conclusion) pairs.

    Gives {name: (state, commits that may have done it, newest first)}; state is well, broken or unknown.
    """
    found = {}
    for name in sorted({name for sha in commits for name, _ in checks[sha]}):
        found[name] = ("unknown", [])
        for at, sha in enumerate(commits):
            said = [conclusion for check, conclusion in checks[sha] if check == name]
            if any(conclusion in BROKEN for conclusion in said):
                since = next((i for i in range(at + 1, len(commits)) if (name, "success") in checks[commits[i]]), len(commits))
                found[name] = ("broken", commits[at:since])
                break
            if "success" in said:
                found[name] = ("well", [])
                break
        # A check that was only ever skipped was not needed.
        if found[name][0] == "unknown" and all(c == "skipped" for sha in commits for n, c in checks[sha] if n == name):
            del found[name]
    return found


def gh(path, pick):
    out = subprocess.run(["gh", "api", path, "--jq", pick], check=True, capture_output=True, text=True, encoding="utf-8").stdout
    return [json.loads(line) for line in out.splitlines() if line]


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", "kody-w/openrappter"))
    parser.add_argument("--commits", type=int, default=15, help="how many merges to look back (default 15)")
    args = parser.parse_args()
    base = f"repos/{args.repo}"
    try:
        # CI's own runs on main, newest first. The tidy job and the like are not about the code.
        runs = gh(f"{base}/actions/workflows/ci.yml/runs?branch=main&event=push&per_page={args.commits}",
                  ".workflow_runs[]|{id,sha:.head_sha,title:.display_title}")
        with ThreadPoolExecutor(5) as pool:
            jobs = list(pool.map(lambda run: gh(f"{base}/actions/runs/{run['id']}/jobs?per_page=100", ".jobs[]|{name,conclusion}"), runs))
        titles, checks = {}, {}
        for run, ran in zip(runs, jobs):
            titles.setdefault(run["sha"], run["title"])
            checks.setdefault(run["sha"], []).extend((job["name"], job["conclusion"]) for job in ran)
    except (subprocess.CalledProcessError, OSError) as error:
        print(f"Cannot tell: {(getattr(error, 'stderr', None) or str(error)).strip()}")
        return 2
    found = verdicts(list(titles), checks)
    broken = {name: suspects for name, (state, suspects) in found.items() if state == "broken"}
    unknown = [name for name, (state, _) in found.items() if state == "unknown"]
    for name, suspects in broken.items():
        print(f"Broken: {name}. It came with one of these:")
        for sha in suspects:
            print(f"  {sha[:8]} {titles[sha]}")
    if broken:
        print("Failed by chance? Run that check again; a good answer clears it.")
        print("Merge nothing but the mend or the undo. To undo one, on a branch from main: git revert <commit>  (a merge commit: git revert -m 1 <commit>)")
        return 1
    good = len(found) - len(unknown)
    if not good:
        print("Cannot tell: no check has an answer yet")
        return 2
    print(f"main is well: {good} checks, last real answer good")
    if unknown:
        print(f"No answer in the last {len(titles)} merges from: {', '.join(unknown)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
