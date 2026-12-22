#!/usr/bin/env python3
"""Cancel CI runs nobody is waiting for, so the few macOS runners go to work that still matters.

A run is outdated when its pull request is closed or has a newer push, or when it is still waiting for a commit on
main that main has moved past. A run on main that has started is left to finish. Nothing is deleted: a cancelled run
can be started again.
"""

import argparse
import json
import os
import subprocess

WORKFLOW = "ci.yml"
UNFINISHED = ("queued", "in_progress")


def outdated(runs, heads, main):
    """Pick (run, reason) pairs. `heads` holds the newest commit of every open pull request."""
    picked = []
    for run in runs:
        if run["event"] == "pull_request" and run["head_sha"] not in heads:
            picked.append((run, "pull request closed or pushed again"))
        elif (run["event"] == "push" and run["head_branch"] == "main" and run["status"] == "queued"
              and run["head_sha"] != main):
            picked.append((run, "main has moved on"))
    return picked


def gh(*args):
    return subprocess.run(["gh", "api", *args], check=True, capture_output=True, text=True, encoding="utf-8").stdout


def lines(path, pick):
    return [json.loads(line) for line in gh("--paginate", path, "--jq", pick).splitlines() if line]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", "kody-w/openrappter"))
    parser.add_argument("--dry-run", action="store_true", help="say what would be cancelled, change nothing")
    args = parser.parse_args()
    base = f"repos/{args.repo}"
    # Runs first, then the commits they are held against: a push in between can only add runs we do not look at.
    # Any failed question stops the whole pass, so a missing answer is never read as "no open pull requests".
    runs = {}
    for status in UNFINISHED:
        for run in lines(f"{base}/actions/workflows/{WORKFLOW}/runs?status={status}&per_page=100",
                         ".workflow_runs[]|{id,event,status,head_branch,head_sha}"):
            runs[run["id"]] = run
    heads = {sha for sha in lines(f"{base}/pulls?state=open&per_page=100", ".[]|.head.sha|tojson")}
    tip = gh(f"{base}/commits/main", "--jq", ".sha").strip()
    picked = outdated(runs.values(), heads, tip)
    done = 0
    for run, why in picked:
        print(f"{'would cancel' if args.dry_run else 'cancel'} {run['id']} {run['head_branch']}: {why}")
        if args.dry_run:
            continue
        try:
            gh("-X", "POST", f"{base}/actions/runs/{run['id']}/cancel")
            done += 1
        except subprocess.CalledProcessError as error:  # Finished by itself since we looked.
            print(f"  not cancelled: {error.stderr.strip()}")
    print(f"{len(runs)} unfinished, {len(picked)} outdated, {done} cancelled")


if __name__ == "__main__":
    main()
