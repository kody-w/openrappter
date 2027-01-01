#!/usr/bin/env python3
"""Say whether main is well, before anything more is merged into it. It only reads, unless asked for the undo.

Every CI check has a last real answer on main. A cancelled or unfinished check is no answer, so the commit before it is
asked. If the last answer of any check is a failure, main is broken: merge nothing but the mend or the undo. The commits
that may have done it are those after the last good answer, up to the failed one.

Exit code 0: well; a check that only some changes ask for, and that never answered, is named. 1: broken. 2: cannot tell,
which is not a yes.

The TypeScript tests on a Mac run once a night, not at every merge. What the night says counts for the merge it ran on, so a red
night is a broken main too, and all merges since the last good night may have done it.

With --undo, and only when one merge alone can have broken it, the undo is opened as a pull request. It is a proposal: it is
read, checked and merged like any other, and nothing is merged here. When several may have done it, none is guessed.
"""

import argparse
import json
import os
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor

BROKEN = ("failure", "timed_out", "startup_failure", "action_required")
NIGHT, ON_A_MAC = "mac-proof.yml", "TypeScript (Node 22, macos-latest)"
STEP = 15  # Merges asked at once.
PATTERN = "matrix."
UNNAMED = "the checks that only have a name once a run gets that far"


def answers(jobs):
    """One (name, conclusion) for each job of a run: its newest real answer. A check that is being run again has none yet,
    so what it said before still stands."""
    said = {}
    # A matrix that is cancelled before it is spread out leaves one job under the pattern of its names. Nobody ever answers to that.
    jobs = [job for job in jobs if not (job["conclusion"] == "cancelled" and PATTERN in job["name"])]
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
                # It broke at the oldest failure since then; what failed later only came after it.
                first = max(i for i in range(at, since) if any((name, bad) in checks[commits[i]] for bad in BROKEN))
                found[name] = ("broken", commits[first:since])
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
              ".workflow_runs[]|{id,sha:.head_sha,title:.display_title,status}")
    # The Macs' turn: by the clock, or started by hand. Those of pull requests are not about main.
    nights = gh(f"{base}/actions/workflows/{NIGHT}/runs?branch=main&per_page={most}",
                '.workflow_runs[]|select(.event=="schedule" or .event=="workflow_dispatch")|{id,sha:.head_sha}')
    titles, checks, names, found = {}, {}, None, {}
    named = False  # Whether a run was seen that shows what all checks are called. One that goes on may not list them all yet.

    def jobs_of(run):
        return gh(f"{base}/actions/runs/{run['id']}/jobs?filter=all&per_page=100", ".jobs[]|{name,conclusion,attempt:.run_attempt}")

    with ThreadPoolExecutor(8) as pool:
        for at in range(0, len(runs), STEP):
            some = runs[at:at + STEP]
            for run, jobs in zip(some, pool.map(jobs_of, some)):
                titles.setdefault(run["sha"], run["title"])
                checks.setdefault(run["sha"], []).extend(answers(jobs))
                named = named or run["status"] == "completed" and bool(jobs) and not any(PATTERN in job["name"] for job in jobs)
            for sha in {run["sha"] for run in some}:
                # Newest first. Only the newest real answer about a commit counts: a good one clears a failure by chance.
                said = [end for night in nights if night["sha"] == sha for name, end in answers(jobs_of(night)) if name == ON_A_MAC]
                real = [end for end in said if end in ("success", *BROKEN)]
                checks[sha] += [(ON_A_MAC, end) for end in (real or said)[:1]]
            # A check that only older merges had is gone or has another name.
            names = names or {name for said in checks.values() for name, _ in said} | ({ON_A_MAC} if nights else set())
            found = verdicts(list(titles), checks, names | (set() if named else {UNNAMED}))
            if not named:
                names = None
            # For a broken one that is the merge where it was last good: any since then may have done it.
            if all(state == "well" or state == "broken" and any((name, "success") in said for said in checks.values())
                   for name, (state, _) in found.items()):
                break
    return titles, found


def git(*args, cwd=None):
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True, encoding="utf-8", cwd=cwd, timeout=300).stdout.strip()


def undo(repo, sha, good, title, broken):
    """Open the undo of one merge as a pull request, from a folder of its own. `good` is the merge before it. Says what it did."""
    branch = f"undo/{sha[:8]}"
    for offered in gh(f"repos/{repo}/pulls?state=all&head={repo.split('/')[0]}:{branch}", ".[]|.html_url|tojson"):
        return f"The undo of {sha[:8]} was offered before: {offered}"
    main = "+refs/heads/main:refs/remotes/origin/main"  # By its full name: a clone of one other branch does not follow it.
    git("fetch", "--quiet", "origin", main)
    if git("rev-parse", "--is-shallow-repository") == "true":
        git("fetch", "--quiet", "--deepen=100", "origin", main)
    if git("log", "--format=%h", f"--grep=This reverts commit {sha}", f"{sha}..origin/main"):
        return f"{sha[:8]} is undone on main already; its checks have to answer first."
    parents = git("show", "--no-patch", "--format=%P", sha).split()
    # At the edge of a shallow clone a commit shows no parent. Undone from there, it would take every file with it.
    if parents[:1] != [good]:
        return f"No undo offered: {sha[:8]} does not follow straight on {good[:8]}, which was good, so more than this commit came in."
    if not git("ls-remote", "--heads", "origin", branch):
        with tempfile.TemporaryDirectory() as home:
            tree = os.path.join(home, "undo")
            git("worktree", "add", "--quiet", "--detach", tree, "origin/main")
            try:
                try:
                    git("revert", "--no-edit", *(["-m", "1"] if len(parents) > 1 else []), sha, cwd=tree)
                except subprocess.CalledProcessError:
                    if git("ls-files", "--unmerged", cwd=tree):
                        return f"{sha[:8]} cannot be undone by itself: later changes build on it. It needs a mend, or an undo by hand."
                    if not git("status", "--porcelain", cwd=tree):
                        return f"What {sha[:8]} changed is gone from main already; its checks have to answer first."
                    raise
                git("push", "--quiet", "origin", f"HEAD:refs/heads/{branch}", cwd=tree)
            finally:
                git("worktree", "remove", "--force", tree)
    body = "\n".join([
        f"**main is broken:** {', '.join(broken)} failed, and was good on the merge before {sha}, so this undoes that one change.",
        "", "Written by `scripts/main_is_well.py --undo`; no one has read it yet. It goes in by the merge rule like any other change.",
        "", "- **Failed by chance?** Run the check again on main. If it is good then, close this.",
        "- **A mend is ready sooner?** Take that and close this. The undone change is not lost: revert this one to bring it back."])
    made = subprocess.run(["gh", "api", f"repos/{repo}/pulls", "-f", f"title=Undo: {title}", "-f", f"head={branch}", "-f", "base=main",
                           "-f", f"body={body}", "--jq", ".html_url"], check=True, capture_output=True, text=True, encoding="utf-8", timeout=60)
    return f"The undo is offered: {made.stdout.strip()}"


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", "kody-w/openrappter"))
    parser.add_argument("--most", type=int, default=60, help="how many merges to look back at most (default 60)")
    parser.add_argument("--undo", action="store_true", help="when one merge alone can have broken it, open its undo as a pull request")
    args = parser.parse_args()
    try:
        titles, found = look(f"repos/{args.repo}", args.most)
    except (subprocess.SubprocessError, OSError) as error:
        print(f"Cannot tell: {(getattr(error, 'stderr', None) or str(error)).strip()}")
        return 2
    having = {state: [name for name in found if found[name][0] == state] for state in ("well", "broken", "unknown", "unneeded")}
    for name in having["broken"]:
        suspects = found[name][1]
        older = suspects[-1] == list(titles)[-1]
        print(f"Broken: {name}. It came with one of these{', or an older one' if older else ''}:")
        for sha in suspects:
            print(f"  {sha[:8]} {titles[sha]}")
    if having["broken"]:
        print("Failed by chance? Run that check again; a good answer clears it.")
        print("Renamed or taken away since? Look at the merges after that alone: --most <how many>.")
        print("Merge nothing but the mend or the undo. To undo one, on a branch from main: git revert <commit>  (a merge commit: git revert -m 1 <commit>)")
        if args.undo:
            order, alone = list(titles), {}
            for name in having["broken"]:
                suspects = found[name][1]
                if len(suspects) > 1 or suspects[0] == order[-1]:
                    print(f"No undo offered for {name}: more than one merge may have done it. Run the check on those between to find which.")
                else:
                    alone.setdefault(suspects[0], []).append(name)
            for sha, names in alone.items():
                try:
                    print(undo(args.repo, sha, order[order.index(sha) + 1], titles[sha], names))
                except (subprocess.SubprocessError, OSError) as error:
                    print(f"No undo offered for {sha[:8]}: {(getattr(error, 'stderr', None) or str(error)).strip()}")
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
