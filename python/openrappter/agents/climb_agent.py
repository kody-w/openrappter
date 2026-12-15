"""Approval-gated overnight climbs using doublejump and independent judges."""

import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import signal
import subprocess
import sys
import time

from openrappter.agents.basic_agent import BasicAgent

try:
    from openrappter import home_dir, needs
except ImportError:  # Standalone brainstems only provide BasicAgent.
    needs = None


ACTIONS = ["judges", "propose", "settle", "status", "stop", "resume", "report"]
START = ["Start the climb", "Not now"]
RETRY = ["Seen", "Try again"]


def _judges():
    return Path(os.getenv("CLIMB_JUDGES") or "~/climb-judges").expanduser().resolve()


def _judge(folder):
    info = dict(name=folder.name, goal=None, valid=False)
    try:
        raw = (folder / "JUDGE-PROOF.json").read_bytes()
        proof = json.loads(raw)
        if not isinstance(proof, dict) or proof.get("schema") != "climb-judge-proof/1":
            raise ValueError("Expected JUDGE-PROOF.json schema climb-judge-proof/1")
        info["goal"] = proof.get("goal")
        pins = proof.get("pins")
        if not isinstance(pins, dict) or "judge.sh" not in pins:
            raise ValueError("Missing judge.sh pin")
        for name, digest in pins.items():
            path = folder / name
            if not path.resolve().is_relative_to(folder) or not path.is_file():
                raise ValueError(f"Missing or invalid pin: {name}")
            if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
                raise ValueError(f"Changed pin: {name}")
        for key, expected in (("baseline", "fail"), ("positive_control", "pass")):
            control = proof.get(key)
            if not isinstance(control, dict) or control.get("result") != expected:
                raise ValueError(f"Missing {key} result: expected {expected}")
        info.update(valid=True, sha256=hashlib.sha256(raw).hexdigest())
    except (OSError, ValueError) as exc:
        info["error"] = str(exc)
    return info


def _seconds(budget):
    match = re.fullmatch(r"(\d+(?:\.\d+)?)\s*([smh]?)", budget)
    if not match:
        raise ValueError("Expected a budget like 30s, 90m or 6h")
    return float(match[1]) * {"s": 1, "m": 60, "h": 3600}[match[2] or "s"]


def _command(*args):
    result = subprocess.run(args, capture_output=True, text=True)
    if result.returncode:
        raise ValueError(result.stderr.strip() or result.stdout.strip() or f"{args[0]} failed")
    return result.stdout.strip()


def _engine(job, action):
    return [sys.executable, str(Path(job["dir"]).parents[1] / "doublejump.py"), action, job["dir"]]


def _alive(job):
    if not job.get("pid"):
        return False
    # A saved PID may now belong to a different process group.
    ps = subprocess.run(["ps", "-ww", "-p", str(job["pid"]), "-o", "pgid=,stat=,command="],
                        capture_output=True, text=True)
    fields = ps.stdout.split(None, 2)
    return (len(fields) == 3 and fields[0] == str(job["pid"]) and "Z" not in fields[1]
            and fields[2].rstrip().endswith(" ".join(_engine(job, "run")[1:])))


def _idle(jobs):
    for job in jobs.values():
        if _alive(job):
            raise ValueError(f"Climb already running: {job['slug']}")


def _prepare(job):
    repo, work = Path(job["repo"]), Path(job["workdir"])
    if Path(job["dir"]).exists():
        raise ValueError(f"Run already exists: {job['dir']}")
    _command("git", "-C", repo, "worktree", "add", "-b", job["branch"], work, job["base"])
    modules = repo / "typescript/node_modules"
    if modules.is_dir():
        link = work / "typescript/node_modules"
        if link.parent.is_symlink():
            raise ValueError("Refusing symlinked typescript directory")
        link.parent.mkdir(exist_ok=True)
        link.symlink_to(modules, target_is_directory=True)
    proof = shlex.join(["bash", str(Path(job["judge"]) / "judge.sh")])
    _command(*_engine(job, "new"), "--goal", job["goal"], "--proof", proof,
             "--budget", job["budget"], "--workdir", work, "--pin", job["judge"], "--pr")
    # new infers the PR base from HEAD. Here HEAD is already the approved feature branch.
    path = Path(job["dir"]) / "climb.json"
    if path.exists():
        config = json.loads(path.read_bytes())
        if config.get("base_branch") == job["branch"]:
            config.update(base_branch=job["base"], branch=job["branch"])
            needs._write(path, json.dumps(config, indent=2).encode())


def _start(job):
    judge = _judge(Path(job["judge"]))
    if not judge["valid"]:
        raise ValueError(judge["error"])
    if judge["sha256"] != job["proof_hash"]:
        raise ValueError("JUDGE-PROOF.json changed since approval was requested")
    if not job.get("pid"):
        _prepare(job)
    engine = Path(job["dir"]).parents[1]
    env = dict(os.environ, DOUBLEJUMP_MUSCLE=shlex.quote(str(engine / "guard-muscle.sh")),
               GUARD_STATE=job["dir"] + ".guard")
    if shutil.which("gh"):
        token = subprocess.run(["gh", "auth", "token", "--user", "kody-w"],
                               capture_output=True, text=True, stdin=subprocess.DEVNULL)
        if not token.returncode and token.stdout.strip():
            env["GH_TOKEN"] = token.stdout.strip()
    with open(job["dir"] + ".log", "a") as log:
        proc = subprocess.Popen(_engine(job, "run"), start_new_session=True, env=env,
                                stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT)
    job.update(pid=proc.pid, reported=False, card_id=None)
    return dict(slug=job["slug"], pid=proc.pid, outcome="started")


def _status(job):
    if not job.get("pid"):
        return dict(slug=job["slug"], state="proposed", alive=False, card_id=job["card_id"])
    alive = _alive(job)
    output = _command(*_engine(job, "status"))
    data, end = json.JSONDecoder().raw_decode(output)
    path = Path(job["dir"]) / "climb.json"
    if path.exists():
        data = {**json.loads(path.read_bytes()), **data}
    rounds = data.get("rounds", [])
    last = data.get("last_proof")
    if isinstance(rounds, list):
        marks = [(r["kind"], "PASS" if r.get("pass") else "fail") for r in rounds]
        if not marks:
            marks = re.findall(r"(?m)^\s*\d+\s+(\S+)\s+(PASS|fail)", output[end:])
        rounds = sum(kind == "round" for kind, _ in marks)
        last = next((result for kind, result in reversed(marks) if kind != "interrupted"), last)
    spent = data.get("spent_s", 0)
    if alive and data.get("round_started"):
        spent += max(0, time.time() - data["round_started"])
    alarm = Path(job["dir"] + ".guard/ALARM")
    log = Path(job["dir"] + ".log").read_text(errors="replace")
    urls = re.findall(r"https://github\.com/[\w.-]+/[\w.-]+/pull/\d+", log)
    return dict(slug=job["slug"], goal=job["goal"], state=data["state"], pid=job["pid"],
                alive=alive, rounds=rounds, last_proof=last, minutes_used=round(spent / 60, 2),
                budget=job["budget"], budget_minutes=_seconds(job["budget"]) / 60,
                alarm=(alarm.read_text().strip() or "ALARM") if alarm.exists() else None,
                pr_url=data.get("pr_url") or (urls[-1] if urls else None),
                reason=data.get("reason") or data.get("pr_error"))


def _report(job):
    status = _status(job)
    state = status["state"]
    if status["alive"] or (state == "paused" and not status["alarm"]):
        return None
    passed = state in ("done", "passed") and not status["alarm"]
    if passed:
        title = "Climb passed: " + job["goal"]
        ctx = status["pr_url"] or f"No pull request: {status['reason'] or 'nothing delivered'}"
    else:
        reason = {"budget": "budget ended", "muscle-failed": "no progress",
                  "no-progress": "no progress"}.get(state, status["reason"] or state)
        title = "Climb stopped: " + (status["alarm"] or reason)
        ctx = f"{job['goal']} ({job['slug']})"
    card = needs.create(title, ["Seen"] if passed else RETRY, ctx=ctx, source="climb")
    job.update(reported=True, card_id=None if passed else card["id"])
    return dict(slug=job["slug"], card_id=card["id"], title=title)


def _propose(jobs, goal="", judge="", repo=None, budget="6h", base="main", **_):
    _idle(jobs)
    if not isinstance(goal, str) or not goal.strip() or not judge:
        raise ValueError("Expected a goal and judge")
    goal, budget = goal.strip(), str(budget).strip()
    if goal.startswith("--") or goal == "-h":
        raise ValueError("Goal cannot be a doublejump flag")
    if not 0 < _seconds(budget) <= 8 * 3600:
        raise ValueError("Budget must be positive and at most 8h")
    folder = (_judges() / Path(judge).expanduser()).resolve()
    info = _judge(folder)
    if not info["valid"]:
        raise ValueError(info["error"])
    root = Path(repo).expanduser() if repo else Path(__file__).resolve().parent
    repo = Path(_command("git", "-C", root, "rev-parse", "--show-toplevel")).resolve()
    _command("git", "check-ref-format", "--branch", base)
    slug = re.sub("[^a-z0-9]+", "-", goal.lower())[:60].strip("-") or "climb"
    if slug in jobs:
        raise ValueError(f"Climb already exists: {slug}")
    branch = "climb/" + slug
    work = repo.parent / (repo.name + "-climbs") / slug
    engine = Path(os.getenv("DOUBLEJUMP_HOME") or "~/Wildhaven/doublejump").expanduser().resolve()
    ctx = (f"Judge: {folder}\nRepo: {repo}\nBranch: {branch} from {base}\nBudget: {budget}\n"
           "delivers a pull request; nothing merges or tags; every round runs inside the sandbox guard")
    card = needs.create(f"Climb overnight: {goal[:80]}?", START, ctx=ctx, source="climb")
    jobs[slug] = dict(slug=slug, goal=goal, judge=str(folder), proof_hash=info["sha256"],
                      repo=str(repo), workdir=str(work), base=base, branch=branch, budget=budget,
                      dir=str(engine / "runs" / slug), card_id=card["id"])
    return dict(slug=slug, card_id=card["id"], branch=branch)


def _settle(jobs, job):
    cid = job.get("card_id")
    answer = needs.read_answer(cid) if cid else None
    if not answer:
        return None
    card = needs.get(cid)
    retry = bool(job.get("pid"))
    options = RETRY if retry else START
    if (not card or card.get("source") != "climb"
            or [o["label"] for o in card["opts"]] != options):
        raise ValueError(f"Invalid climb card: {cid}")
    choice = 2 if retry else 1
    if (type(answer["choice"]) is int and answer["choice"] == choice
            and answer.get("label") == options[choice - 1]):
        _idle(jobs)
        event = _start(job)
    elif retry:
        job["card_id"] = None
        event = dict(slug=job["slug"], outcome="seen")
    else:
        del jobs[job["slug"]]
        event = dict(slug=job["slug"], outcome="discarded")
    return dict(event, card_id=cid)


class ClimbAgent(BasicAgent):
    def __init__(self):
        super().__init__("Climb", {
            "name": "Climb",
            "description": "Climb this: propose an overnight doublejump run with an independent judge. Only approval starts it.",
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ACTIONS},
                **{key: {"type": "string"} for key in ("goal", "judge", "repo", "budget", "base", "slug")},
            }, "required": ["action"]},
        })

    def perform(self, action=None, **kwargs):
        if needs is None:
            return json.dumps({"status": "error", "message": "Climb requires OpenRappter approval cards"})
        import fcntl

        try:
            if action == "judges":
                folders = sorted(_judges().glob("*"))
                result = {"judges": [_judge(p.resolve()) for p in folders if p.is_dir()]}
            else:
                root = home_dir() / "climbs"
                root.mkdir(mode=0o700, parents=True, exist_ok=True)
                path = root / "state.json"
                with (root / "state.lock").open("a") as lock:
                    fcntl.flock(lock, fcntl.LOCK_EX)
                    jobs = json.loads(path.read_bytes()) if path.exists() else {}

                    def record(event):
                        needs._write(path, json.dumps(jobs, indent=2).encode())
                        with (root / "receipts.jsonl").open("a") as out:
                            print(json.dumps(dict(at=time.time(), action=action, **event)), file=out)

                    result = self._act(action, jobs, record, kwargs)
            return json.dumps({"status": "success", **result})
        except (OSError, ValueError, KeyError, TypeError, needs.NeedError) as exc:
            return json.dumps({"status": "error", "message": str(exc)})

    def _act(self, action, jobs, record, args):
        slug = args.get("slug")
        if action == "propose":
            result = _propose(jobs, **args)
        elif action in ("settle", "report"):
            results = []
            errors = []
            for job in list(jobs.values()):
                if action == "report" and (not job.get("pid") or job.get("reported")):
                    continue
                try:
                    event = _report(job) if action == "report" else _settle(jobs, job)
                except (OSError, ValueError, needs.NeedError) as exc:
                    errors.append(f"{job['slug']}: {exc}")
                    continue
                if event:
                    record(event)
                    results.append(event)
            if errors:
                return {"status": "error", "message": "; ".join(errors), "results": results}
            return {"results": results}
        elif action == "status" and slug is None:
            return {"climbs": [_status(j) for j in jobs.values()]}
        elif slug not in jobs:
            raise ValueError(f"Unknown climb: {slug}")
        elif action == "status":
            return {"climbs": [_status(jobs[slug])]}
        elif action == "stop" and _alive(jobs[slug]):
            os.killpg(jobs[slug]["pid"], signal.SIGINT)
            result = dict(slug=slug, outcome="pause requested")
        elif action == "resume" and jobs[slug].get("pid"):
            _idle(jobs)
            result = _start(jobs[slug])
        else:
            raise ValueError(f"Cannot {action} climb: {slug}")
        record(result)
        return result


def add_commands(parser):
    sub = parser.add_subparsers(dest="action", required=True)
    for action in ACTIONS:
        cmd = sub.add_parser(action)
        if action == "propose":
            for key in ("goal", "judge", "repo", "budget", "base"):
                cmd.add_argument("--" + key, required=key in ("goal", "judge"),
                                 default={"budget": "6h", "base": "main"}.get(key))
        elif action in ("stop", "resume"):
            cmd.add_argument("slug")
        elif action == "status":
            cmd.add_argument("slug", nargs="?")


def run(args):
    result = json.loads(ClimbAgent().perform(**vars(args)))
    print(json.dumps(result, indent=2))
    if result["status"] == "error":
        raise SystemExit(1)
