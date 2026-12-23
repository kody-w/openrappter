#!/usr/bin/env python3
"""Say whether main is well, before anything more is merged into it. It only reads.

Every CI check has a last real answer on main. A cancelled or unfinished check is no answer, so the commit before it is
asked. If the last answer of any check is a failure, main is broken: merge nothing but the mend or the undo. The commits
that may have done it are those after the last good answer, up to the failed one.

Exit code 0: well; a check that only some changes ask for, and that never answered, is named. 1: broken. 2: cannot tell,
which is not a yes.
"""

import argparse
import json
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

BROKEN = ("failure", "timed_out", "startup_failure", "action_required")
STEP = 15  # Merges asked at once.


def answers(jobs):
    """One (name, conclusion) for each job of a run: its newest real answer. A check that is being run again has none yet,
    so what it said before still stands."""
    said = {}
    for job in sorted(jobs, key=lambda job: job["attempt"]):
        if job["conclusion"] in ("success", *BROKEN) or job["name"] not in said:
            said[job["name"]] = job["conclusion"]
    return list(said.items())


def verdicts(commits, checks, names=None):
    """The last real answer of every check. `commits` is newest first; `checks` maps a sha to its (name, conclusion) pairs.

    Gives {name: (state, commits)}. well: the commit that answered. broken: those that may have done it, newest first.
    unknown: none. unneeded: no answer, and skipped at least once, so it is one that only some changes ask for.
    """
    found = {}
    for name in sorted(names or {name for sha in commits for name, _ in checks[sha]}):
        found[name] = ("unknown", [])
        for at, sha in enumerate(commits):
            said = [conclusion for check, conclusion in checks[sha] if check == name]
            if any(conclusion in BROKEN for conclusion in said):
                since = next((i for i in range(at + 1, len(commits)) if (name, "success") in checks[commits[i]]), len(commits))
                found[name] = ("broken", commits[at:since])
                break
            if "success" in said:
                found[name] = ("well", [sha])
                break
        if found[name][0] == "unknown" and any((name, "skipped") in checks[sha] for sha in commits):
            found[name] = ("unneeded", [])
    return found


def gh(path, pick):
    out = subprocess.run(["gh", "api", path, "--jq", pick], check=True, capture_output=True, text=True, encoding="utf-8",
                         timeout=60).stdout
    return [json.loads(line) for line in out.splitlines() if line]


def look(base, most):
    """Ask the newest merges first, and older ones only while a check has no good answer."""
    # CI's own runs on main, newest first. The tidy job and the like are not about the code.
    runs = gh(f"{base}/actions/workflows/ci.yml/runs?branch=main&event=push&per_page={most}",
              ".workflow_runs[]|{id,sha:.head_sha,title:.display_title}")
    titles, checks, names, found = {}, {}, None, {}
    with ThreadPoolExecutor(8) as pool:
        for at in range(0, len(runs), STEP):
            some = runs[at:at + STEP]
            for run, jobs in zip(some, pool.map(lambda run: gh(
                    f"{base}/actions/runs/{run['id']}/jobs?filter=all&per_page=100",
                    ".jobs[]|{name,conclusion,attempt:.run_attempt}"), some)):
                titles.setdefault(run["sha"], run["title"])
                checks.setdefault(run["sha"], []).extend(answers(jobs))
            # A check that only older merges had is gone or has another name.
            names = names or {name for said in checks.values() for name, _ in said}
            found = verdicts(list(titles), checks, names)
            # For a broken one that is the merge where it was last good: any since then may have done it.
            if all(state == "well" or state == "broken" and any((name, "success") in said for said in checks.values())
                   for name, (state, _) in found.items()):
                break
    return titles, found


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", "kody-w/openrappter"))
    parser.add_argument("--most", type=int, default=60, help="how many merges to look back at most (default 60)")
    args = parser.parse_args()
    try:
        titles, found = look(f"repos/{args.repo}", args.most)
    except (subprocess.SubprocessError, OSError) as error:
        print(f"Cannot tell: {(getattr(error, 'stderr', None) or str(error)).strip()}")
        return 2
    having = {state: [name for name in found if found[name][0] == state] for state in ("well", "broken", "unknown", "unneeded")}
    for name in having["broken"]:
        print(f"Broken: {name}. It came with one of these:")
        for sha in found[name][1]:
            print(f"  {sha[:8]} {titles[sha]}")
    if having["broken"]:
        print("Failed by chance? Run that check again; a good answer clears it.")
        print("Renamed or taken away since? Look at the merges after that alone: --most <how many>.")
        print("Merge nothing but the mend or the undo. To undo one, on a branch from main: git revert <commit>  (a merge commit: git revert -m 1 <commit>)")
        return 1
    if having["unknown"] or not having["well"]:
        print(f"Cannot tell: no answer in the last {len(titles)} merges from {', '.join(having['unknown']) or 'any check'}")
        return 2
    print("main is well. The last real answers, and how many merges ago:")
    for name in having["well"]:
        sha = found[name][1][0]
        print(f"  {name}: {sha[:8]}, {list(titles).index(sha)}")
    if having["unneeded"]:
        print(f"Not asked for, or cancelled, in the last {len(titles)} merges: {', '.join(having['unneeded'])}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
