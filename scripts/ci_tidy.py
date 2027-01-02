#!/usr/bin/env python3
"""Cancel CI runs nobody is waiting for, so the few macOS runners go to work that still matters, and ask again for a
check that never got a machine.

A run is outdated when its pull request is closed or has a newer push, or when it is still waiting for a commit on
main that main has moved past. A run on main that has started is left to finish. Nothing is deleted: a cancelled run
can be started again.

GitHub gives up on a job when no machine takes it within a quarter of an hour, and shows that as a cancelled check. On the
newest commit of an open pull request, or of main, such a job is asked for again, a few times at most.

The TypeScript tests on a Mac run once a night on main, and nothing but a mend goes in after a red one. So that nobody has to wait a
day for the next night: when they failed they are asked for once more, and when main has moved on since, on what it is now. Any job
of that night that got no machine is asked for again too.

GitHub may leave out a run that is due at a set time. What runs on main every night is started when its last turn is more than a day ago.

A session that may not start a run itself merges the builder's fixes, and only those that passed on a Mac too. So a fix of the builder's that is
ready and green elsewhere gets its turn on a Mac, once for each commit.
"""

import argparse
import json
import os
import subprocess
from datetime import datetime, timedelta, timezone

WORKFLOW = "ci.yml"
NIGHT, ON_A_MAC = "mac-proof.yml", "TypeScript (Node 22, macos-latest)"
NIGHTLY = (NIGHT, "trouble.yml")
SKIPPED = timedelta(hours=26)  # A day, and two hours in which GitHub may be late.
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


def jobs_of(base, run):
    """The jobs of a run as its last attempt has them, each with `ids`: itself, and itself in the attempts before while it was cancelled there too.

    An attempt that asks for one job again carries the others over as they were, but without the note that says why they ended."""
    found = {}
    tries = lines(f"{base}/actions/runs/{run}/jobs?filter=all&per_page=100", ".jobs[]|{id,name,conclusion,runner:.runner_name,attempt:.run_attempt}")
    for job in sorted(tries, key=lambda job: -job.get("attempt", 1)):
        last = found.setdefault(job["name"], {**job, "ids": []})
        if not last.get("settled"):
            last["ids"].append(job["id"])
        last["settled"] = last.get("settled") or job["conclusion"] != "cancelled"
    return list(found.values())


def unserved(jobs, notes):
    """Jobs that ended without a machine ever taking them. One a person cancelled carries no such note."""
    return [job for job in jobs if job["conclusion"] == "cancelled" and not job["runner"]
            and NO_MACHINE in next(filter(None, map(notes, job["ids"])), "")]


def ask_again(base, shas, dry, workflow=WORKFLOW):
    asked = 0
    for sha in sorted(shas):
        for run in lines(f"{base}/actions/workflows/{workflow}/runs?head_sha={sha}&status=completed&per_page=100",
                         ".workflow_runs[]|{id,conclusion,run_attempt,head_branch}"):
            if run["conclusion"] not in ("cancelled", "failure") or run["run_attempt"] >= ATTEMPTS:
                continue
            for job in unserved(jobs_of(base, run["id"]), lambda id: gh(f"{base}/check-runs/{id}/annotations", "--jq", ".[].message")):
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


def after_the_night(base, tip, dry):
    """What the last turn of the Macs on main asks for, if anything."""
    runs = lines(f"{base}/actions/workflows/{NIGHT}/runs?branch=main&per_page=20",
                 '.workflow_runs[]|select(.event=="schedule" or .event=="workflow_dispatch")|{id,status,run_attempt,head_sha}')
    if not runs or runs[0]["status"] != "completed":
        return 0
    run = runs[0]
    jobs = sorted(jobs_of(base, run["id"]), key=lambda job: job["name"] != ON_A_MAC)  # The tests first: main waits for them.
    job = next((job for job in jobs if job["name"] == ON_A_MAC), None)
    if not job:
        return 0
    failed, what = job["conclusion"] in ("failure", "timed_out"), "the tests on a Mac"
    if failed and run["head_sha"] != tip:
        why, ask = "main has moved on since they failed", (f"{base}/actions/workflows/{NIGHT}/dispatches", "-f", "ref=main")
    elif failed and run["run_attempt"] == 1:
        why, ask = "they failed once", (f"{base}/actions/jobs/{job['id']}/rerun",)
    elif run["run_attempt"] < ATTEMPTS and (left := unserved(jobs, lambda id: gh(f"{base}/check-runs/{id}/annotations", "--jq", ".[].message"))):
        what, why, ask = left[0]["name"], "no machine took it", (f"{base}/actions/jobs/{left[0]['id']}/rerun",)  # The next pass sees to any other.
    else:
        return 0
    print(f"{'would ask' if dry else 'ask'} again for {what}: {why}")
    if dry:
        return 0
    try:
        gh("-X", "POST", *ask)
    except subprocess.CalledProcessError as error:
        print(f"  not asked: {error.stderr.strip()}")
        return 0
    return 1


def skipped_nights(base, dry):
    """Start what should have run on main last night and did not. -> the workflows that were started."""
    started = []
    for workflow in NIGHTLY:
        turns = lines(f"{base}/actions/workflows/{workflow}/runs?branch=main&per_page=20",
                      '.workflow_runs[]|select(.event=="schedule" or .event=="workflow_dispatch")|{created_at}')
        last = max((datetime.fromisoformat(turn["created_at"].replace("Z", "+00:00")) for turn in turns), default=None)
        if last and datetime.now(timezone.utc) - last < SKIPPED:
            continue
        print(f"{'would start' if dry else 'start'} {workflow} on main: {f'its last turn was {last:%Y-%m-%d %H:%M} UTC' if last else 'it never had a turn'}")
        if dry:
            continue
        try:
            gh("-X", "POST", f"{base}/actions/workflows/{workflow}/dispatches", "-f", "ref=main")
            started.append(workflow)
        except subprocess.CalledProcessError as error:
            print(f"  not started: {error.stderr.strip()}")
    return started


def builders_fixes(base, dry):
    """Start the Macs for a fix of the builder's that waits for nothing else. -> how many were started."""
    started = 0
    for pull in lines(f"{base}/pulls?state=open&base=main&per_page=100", ".[]|{number,draft,ref:.head.ref,sha:.head.sha,repo:.head.repo.full_name}"):
        if pull["draft"] or not pull["ref"].startswith("build/") or f"repos/{pull['repo']}" != base:
            continue
        def turns(workflow):
            return lines(f"{base}/actions/workflows/{workflow}/runs?head_sha={pull['sha']}&per_page=100", ".workflow_runs[]|{conclusion}")
        checked = turns(WORKFLOW)
        if not checked or checked[0]["conclusion"] != "success" or turns(NIGHT):
            continue
        print(f"{'would start' if dry else 'start'} the Macs for #{pull['number']}: every other check is green")
        if dry:
            continue
        try:
            gh("-X", "POST", f"{base}/actions/workflows/{NIGHT}/dispatches", "-f", f"ref={pull['ref']}")
            started += 1
        except subprocess.CalledProcessError as error:
            print(f"  not started: {error.stderr.strip()}")
    return started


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
    # A pull request that touches the Mac app or the installer has a Mac run of its own. The one on main is seen to after the night.
    asked = ask_again(base, heads | {tip}, args.dry_run) + ask_again(base, heads - {tip}, args.dry_run, NIGHT)
    started = skipped_nights(base, args.dry_run)
    asked += len(started) + (0 if NIGHT in started else after_the_night(base, tip, args.dry_run)) + builders_fixes(base, args.dry_run)
    print(f"{len(runs)} unfinished, {len(picked)} outdated, {done} cancelled, {asked} asked for again")


if __name__ == "__main__":
    main()
