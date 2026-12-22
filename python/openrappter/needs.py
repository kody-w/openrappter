"""File-backed approval cards shared by OpenRappter clients (docs/needs.md)."""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
import math
import os
from pathlib import Path
import re
import shlex
import sys
import tempfile
import time
import uuid

from openrappter import home_dir


class NeedError(Exception):
    """An approval card operation failed."""


class NeedClosed(NeedError):
    """The card is no longer open."""


_ID = re.compile(r"[A-Za-z0-9._-]{1,80}")
_CLASSES = ("join", "absorb-fold", "collapse", "restart", "tidy", "task", "memory",
            "paid", "publish", "delete", "create-remote", "invite", "other")
HOOK_TIMEOUT = 55


def needs_dir() -> Path:
    folder = Path(os.getenv("OPENRAPPTER_NEEDS_DIR") or home_dir() / "needs").expanduser()
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    return folder


def _path(id: str, suffix: str = ".json") -> Path:
    if not isinstance(id, str) or not _ID.fullmatch(id):
        raise ValueError("Invalid approval card id")
    return needs_dir() / (id + suffix)


def _write(path: Path, data: bytes, *, exclusive: bool = False) -> None:
    # Publish complete files only. A hard link, unlike replace, cannot clobber a winner.
    fd, tmp = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        if exclusive:
            os.link(tmp, path)
        else:
            os.replace(tmp, path)
    finally:
        Path(tmp).unlink(missing_ok=True)


def _read(path: Path) -> dict | None:
    try:
        data = json.loads(path.read_bytes())
    except (FileNotFoundError, ValueError, RecursionError):
        return None
    return data if isinstance(data, dict) else None


def _valid_opts(opts) -> bool:
    return isinstance(opts, list) and 1 <= len(opts) <= 9 and all(
        isinstance(opt, dict) and isinstance(opt.get("label"), str) for opt in opts
    )


def _timestamp(value) -> bool:
    return type(value) is int or (type(value) is float and math.isfinite(value))


def create(title: str, opts: list[dict] | list[str], *, ctx: str | None = None,
           source: str = "openrappter", id: str | None = None, ttl: float | None = None,
           card_class: str = "other") -> dict:
    if id is None:
        id = uuid.uuid4().hex
    path = _path(id)
    if isinstance(opts, list):
        opts = [{"label": opt} if isinstance(opt, str) else opt for opt in opts]
    if not _valid_opts(opts):
        raise ValueError("Expected 1 to 9 labeled options")
    if ttl is not None and not _timestamp(ttl):
        raise ValueError("Expected a finite TTL")
    now = time.time()
    card = {"v": 1, "id": id, "title": title, "opts": opts, "source": source,
            "class": card_class if card_class in _CLASSES else "other",
            "created": now, "expires": None if ttl is None else now + ttl}
    if ctx is not None:
        card["ctx"] = ctx
    parent_id = id.removesuffix(".answer")
    if (path.exists() or _path(id, ".answer.json").exists()
            or (parent_id and parent_id != id and _path(parent_id).exists())):
        raise NeedError(f"Card already exists: {id}")
    _write(path, json.dumps(card, allow_nan=False).encode())
    if card.get("class") not in _CLASSES:
        card["class"] = "other"
    return card


def get(id: str) -> dict | None:
    card = _read(_path(id))
    if (card and card.get("v") == 1 and card.get("id") == id
            and isinstance(card.get("title"), str) and _valid_opts(card.get("opts"))
            and _timestamp(card.get("created"))
            and (card.get("ctx") is None or isinstance(card["ctx"], str))
            and (card.get("expires") is None or _timestamp(card["expires"]))):
        return card
    return None


def _expired(card: dict) -> bool:
    return card.get("expires") is not None and card["expires"] <= time.time()


def list_open() -> list[dict]:
    cards = []
    for path in needs_dir().glob("*.json"):
        if not _ID.fullmatch(path.stem) or not path.is_file():
            continue
        try:
            card = get(path.stem)
        except OSError:
            continue  # One file that cannot be read must not hide the other cards.
        # A question raised again after its answer was archived is already answered.
        if (card and not _expired(card)
                and (not _path(path.stem, ".answer.json").exists() or _only_note(path.stem))
                and not _archived_answer(path.stem)):
            cards.append(card)
    return sorted(cards, key=lambda card: card["created"])


def answer(id: str, choice: int, by: str) -> dict:
    card = get(id)
    path = _path(id, ".answer.json")
    if not card or _expired(card):
        raise NeedClosed(f"Card closed or already answered: {id}")
    if type(choice) is not int or not 1 <= choice <= len(card["opts"]):
        raise ValueError("Choice out of range")
    opt = card["opts"][choice - 1]
    result = {"v": 1, "id": id, "choice": choice, "label": opt["label"],
              "by": by, "answered": time.time()}
    if "action" in opt:
        result["action"] = opt["action"]
    if _only_note(id):
        _shelve_note(id)
    try:
        _write(path, json.dumps(result).encode(), exclusive=True)
    except FileExistsError as exc:
        prior = read_answer(id)
        if not prior or prior.get("standIn") is not True:
            raise NeedClosed(f"Card already answered: {id}") from exc
        _write(path, json.dumps(result).encode())
        event = {"time": datetime.now(timezone.utc).isoformat(), "card": id, "class": card["class"],
                 "decision": "override", "choice": choice, "by": by, "hash": None, "facts": {},
                 "reason": f"Owner replaced choice {prior['choice']}"}
        with open(path.parent / "stand-in.jsonl", "a", encoding="utf-8",
                  opener=lambda p, flags: os.open(p, flags, 0o600)) as journal:
            journal.write(json.dumps(event) + "\n")
    return result


def read_answer(id: str) -> dict | None:
    result = _read(_path(id, ".answer.json"))
    return {**result, "choice": int(result["choice"])} if _is_answer(result, id) else _archived_answer(id)


def _is_answer(value: object, id: str) -> bool:
    """The one line between an answer and a note, the same in TypeScript and the installer: some program may already
    have acted on a numbered choice, so a file with one always closes the card."""
    choice = value.get("choice") if isinstance(value, dict) and value.get("id") == id else None
    return type(choice) is int or (type(choice) is float and choice.is_integer())


def _only_note(id: str) -> bool:
    """Whole, but no answer: an assistant's or an older program's own words, without a numbered choice. It approves
    nothing, so it must not close the card either: the owner would never be asked, and their own answer refused.
    A file that is not whole may still be on its way and is left alone."""
    try:
        value = json.loads(_path(id, ".answer.json").read_bytes())
    except (OSError, ValueError, RecursionError):
        return False  # Whatever cannot be read closes its own card only, not the list.
    return value is not None and not _is_answer(value, id)


def _shelve_note(id: str) -> None:
    """Put such a note aside, readable, so the owner's answer can take its place."""
    path = _path(id, ".answer.json")
    aside = path.with_name(f"{id}.note-{uuid.uuid4().hex[:8]}.txt")
    try:
        os.rename(path, aside)
    except FileNotFoundError:
        return
    # Somebody's real answer came in between the look and the move: it goes back, and wins.
    if _is_answer(_read(aside), id):
        try:
            os.link(aside, path)
        except FileExistsError:
            pass
        aside.unlink(missing_ok=True)


def _archived_answer(id: str) -> dict | None:
    """Some participants file an answered card and its answer under ``archive/`` straight away. The decision
    still counts: without this the asker never sees it and raises the same question again. It counts only with a
    numbered choice that fits the archived card. A label or a note by an assistant is not an approval."""
    folder = _path(id).parent / "archive"
    reply = _read(folder / (id + ".answer.json"))
    card = _read(folder / (id + ".json"))
    if (not reply or reply.get("v") != 1 or reply.get("id") != id or not _timestamp(reply.get("answered"))
            or not card or card.get("id") != id or not _valid_opts(card.get("opts"))):
        return None
    opts, choice = card["opts"], reply.get("choice")
    if type(choice) is not int or not 1 <= choice <= len(opts):
        return None
    opt = opts[choice - 1]
    if "label" in reply and reply["label"] != opt["label"]:
        return None
    result = {"v": 1, "id": id, "choice": choice, "label": opt["label"],
              "by": reply["by"] if isinstance(reply.get("by"), str) else "archive", "answered": reply["answered"]}
    if reply.get("standIn") is True:
        result["standIn"] = True
    if "action" in opt:
        result["action"] = opt["action"]
    return result


def wait(id: str, timeout: float, poll: float = 0.25) -> dict | None:
    deadline = time.monotonic() + timeout
    while True:
        result = read_answer(id)
        if result:
            return result
        card = get(id)
        remaining = deadline - time.monotonic()
        if not card or _expired(card) or remaining <= 0:
            return None
        time.sleep(min(poll, remaining))


def withdraw(id: str) -> None:
    if get(id):
        _path(id).unlink(missing_ok=True)


def prune(max_age_days: float = 7) -> int:
    cutoff = time.time() - max_age_days * 86400
    removed = 0
    for path in needs_dir().glob("*.json"):
        if not path.is_file():
            continue
        data = _read(path)
        if not data or not isinstance(data.get("id"), str) or not _ID.fullmatch(data["id"]):
            continue
        id = data["id"]
        if path == _path(id, ".answer.json") and "choice" in data:
            # An answer may outlive a withdrawn card.
            if (not _path(id).exists() and _timestamp(data.get("answered"))
                    and data["answered"] < cutoff):
                path.unlink(missing_ok=True)
                removed += 1
        elif path == _path(id):
            card = get(id)
            if not card or card["created"] >= cutoff:
                continue
            reply = read_answer(id)
            if _expired(card) or reply:
                path.unlink(missing_ok=True)
                if reply:
                    _path(id, ".answer.json").unlink(missing_ok=True)
                removed += 1
    return removed


def format_card_text(card: dict) -> str:
    lines = [card["title"]]
    if card.get("ctx"):
        lines.append(card["ctx"])
    for i, opt in enumerate(card["opts"], 1):
        suffix = " (recommended)" if opt.get("rec") else ""
        lines.append(f"{i}. {opt['label']}{suffix}")
    return "\n".join([*lines, "Reply with a number."])


def _handle_event(event: dict) -> None:
    kind = event.get("hook_event_name")
    for field in ("session_id", "cwd", "message", "last_assistant_message"):
        if event.get(field) is not None and not isinstance(event[field], str):
            return
    sid = (event.get("session_id") or "s")[:8]
    cwd = os.path.basename(event.get("cwd") or "") or "a project"
    prefix = f"Claude Code in {cwd}"
    cid = f"cc-{sid}-{time.time_ns()}"
    if kind == "PermissionRequest":
        tool = event.get("tool_name")
        inputs = event.get("tool_input", {})
        suggestions = event.get("permission_suggestions") or []
        if (not isinstance(tool, str) or not tool or not isinstance(inputs, dict)
                or not isinstance(suggestions, list)):
            return
        ctx = (inputs.get("command") or inputs.get("description") or inputs.get("file_path")
               or json.dumps(inputs)[:160])
        create(f"{prefix} wants to run {tool}", [
            {"label": "Allow once", "action": "allow", "rec": True},
            {"label": "No", "action": "deny"},
            {"label": "Always", "action": "allow-always"},
        ], id=cid, card_class="task", source="claude-code", ctx=str(ctx)[:300], ttl=HOOK_TIMEOUT)
        result = wait(cid, HOOK_TIMEOUT)
        if not result:
            withdraw(cid)
            return
        action = result.get("action")
        if action == "deny":
            decision = {"behavior": "deny", "message": "The user said no from OpenRappter."}
        elif action in ("allow", "allow-always"):
            decision = {"behavior": "allow"}
            if action == "allow-always" and suggestions:
                decision["updatedPermissions"] = suggestions
        else:
            return
        print(json.dumps({"hookSpecificOutput": {"hookEventName": kind, "decision": decision}}))
    elif kind == "Notification" and event.get("notification_type") in (
        "idle_prompt", "agent_needs_input", "elicitation_dialog", "elicitation_url_dialog"
    ):
        create(f"{prefix} is waiting for you", [{"label": "Seen", "rec": True}],
               id=cid, source="claude-code", ctx=(event.get("message") or "")[:200])
    elif kind == "Stop" and not event.get("stop_hook_active"):
        message = (event.get("last_assistant_message") or "").strip().replace("\n", " ")
        create(f"{prefix} finished", [{"label": "OK", "rec": True}],
               id=cid, source="claude-code", ctx=message[:200])


def claude_hook() -> None:
    try:
        event = json.load(sys.stdin)
        if isinstance(event, dict):
            _handle_event(event)
    except (NeedError, OSError, ValueError, RecursionError):
        # No decision: leave Claude Code's normal terminal prompt in control.
        return


def install_claude_hook(settings: Path, dry_run: bool = False) -> None:
    original = settings.read_bytes() if settings.exists() else None
    config = json.loads(original) if original is not None else {}
    if not isinstance(config, dict) or not isinstance(config.setdefault("hooks", {}), dict):
        raise ValueError("Expected a settings object with a hooks object")
    command = f"{shlex.quote(os.path.abspath(sys.executable))} -m openrappter.needs claude-hook"
    changed = False
    for kind in ("PermissionRequest", "Notification", "Stop"):
        groups = config["hooks"].setdefault(kind, [])
        if not isinstance(groups, list):
            raise ValueError(f"Expected a list of {kind} hooks")
        if any(hook.get("command") == command for group in groups if isinstance(group, dict)
               for hook in group.get("hooks", []) if isinstance(hook, dict)):
            continue
        groups.append({"hooks": [{"type": "command", "command": command}]})
        changed = True
    text = json.dumps(config, indent=2) + "\n"
    if dry_run:
        print(text, end="")
    elif changed:
        settings.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        if original is not None:
            _write(settings.with_name(settings.name + ".bak"), original)
        _write(settings, text.encode())


def add_commands(parser: argparse.ArgumentParser) -> None:
    commands = parser.add_subparsers(dest="needs_command", required=True)
    commands.add_parser("list")
    commands.add_parser("show").add_argument("id")
    reply = commands.add_parser("answer")
    reply.add_argument("id")
    reply.add_argument("choice", type=int)
    new = commands.add_parser("create")
    new.add_argument("--title", required=True)
    new.add_argument("--opt", action="append", required=True)
    new.add_argument("--ctx")
    new.add_argument("--ttl", type=float)
    commands.add_parser("prune")
    commands.add_parser("claude-hook")
    install = commands.add_parser("install-claude-hook")
    install.add_argument("--settings", type=Path, default=Path("~/.claude/settings.json"))
    install.add_argument("--dry-run", action="store_true")


def run(args: argparse.Namespace) -> None:
    try:
        cmd = args.needs_command
        if cmd == "list":
            for card in list_open():
                print(f"{card['id']}\t{card['title']}")
        elif cmd == "show":
            card = get(args.id)
            if not card:
                raise NeedError(f"Card not found: {args.id}")
            print(format_card_text(card))
        elif cmd == "answer":
            print(json.dumps(answer(args.id, args.choice, "cli")))
        elif cmd == "create":
            print(create(args.title, args.opt, ctx=args.ctx, ttl=args.ttl)["id"])
        elif cmd == "prune":
            print(prune())
        elif cmd == "claude-hook":
            claude_hook()
        elif cmd == "install-claude-hook":
            install_claude_hook(args.settings.expanduser(), args.dry_run)
    except (NeedError, OSError, ValueError) as exc:
        raise SystemExit(f"needs: {exc}") from exc


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="Manage approval cards")
    add_commands(parser)
    run(parser.parse_args(argv))


if __name__ == "__main__":
    main()
