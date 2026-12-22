#!/usr/bin/env python3
"""Cancel CI runs nobody is waiting for, so the few macOS runners go to work that still matters, and ask again for a
check that never got a machine.

A run is outdated when its pull request is closed or has a newer push, or when it is still waiting for a commit on
main that main has moved past. A run on main that has started is left to finish. Nothing is deleted: a cancelled run
can be started again.

GitHub gives up on a job when no machine takes it within a quarter of an hour, and shows that as a cancelled check. On the
newest commit of an open pull request, or of main, such a job is asked for again, a few times at most.
"""

import argparse
import json
import os
import subprocess

WORKFLOW = "ci.yml"
UNFINISHED = ("queued", "in_progress")
ATTEMPTS = 5
NO_MACHINE = "was not acquired by Runner"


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


def unserved(jobs, notes):
    """Jobs that ended without a machine ever taking them. One a person cancelled carries no such note."""
    return [job for job in jobs if job["conclusion"] == "cancelled" and not job["runner"] and NO_MACHINE in notes(job["id"])]


def ask_again(base, shas, dry):
    asked = 0
    for sha in sorted(shas):
        for run in lines(f"{base}/actions/workflows/{WORKFLOW}/runs?head_sha={sha}&status=completed&per_page=100",
                         ".workflow_runs[]|{id,conclusion,run_attempt,head_branch}"):
            if run["conclusion"] not in ("cancelled", "failure") or run["run_attempt"] >= ATTEMPTS:
                continue
            jobs = lines(f"{base}/actions/runs/{run['id']}/jobs?per_page=100",
                         ".jobs[]|{id,name,conclusion,runner:.runner_name}")
            for job in unserved(jobs, lambda id: gh(f"{base}/check-runs/{id}/annotations", "--jq", ".[].message")):
                print(f"{'would ask' if dry else 'ask'} again for {job['name']} on {run['head_branch']}: no machine took it")
                if dry:
                    continue
                try:
                    gh("-X", "POST", f"{base}/actions/jobs/{job['id']}/rerun")
                    asked += 1
                except subprocess.CalledProcessError as error:
                    print(f"  not asked: {error.stderr.strip()}")
                break  # One request starts a new attempt of the run; the next pass sees to any other job.
    return asked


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
    asked = ask_again(base, heads | {tip}, args.dry_run)
    print(f"{len(runs)} unfinished, {len(picked)} outdated, {done} cancelled, {asked} asked for again")


if __name__ == "__main__":
    main()
