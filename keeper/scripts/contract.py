#!/usr/bin/env python3
"""Build contracts/rar-keeper.v1.json from what the binary itself says (help --json and MCP tools/list), plus the
fixed parts: the envelope, exit codes and the data every listed command promises. `--check` fails when the committed
contract and the binary disagree, so the contract can't drift.

Usage: contract.py --binary target/debug/rar-keeper [--check]"""
import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "contracts" / "rar-keeper.v1.json"

ENVELOPE = {
    "type": "object",
    "required": ["schema", "command", "ok", "exit", "data"],
    "properties": {
        "schema": {"const": "rar-keeper/1"},
        "command": {"type": "string"},
        "ok": {"type": "boolean", "description": "true for exit 0 and 4"},
        "exit": {"type": "integer", "enum": [0, 1, 2, 3, 4]},
        "data": {"type": "object"},
    },
}
EXIT_CODES = {
    "0": "ok",
    "1": "error (something failed; nothing half-done is left behind)",
    "2": "bad usage (unknown arguments or a missing required one)",
    "3": "needs a person (a sign-in, a real choice, or the Brainstem); see `needs`",
    "4": "unfiled agents found (only with --strict)",
}
# The keys each command's `data` always has on success. Consumers may rely on these; new keys may be added.
DATA = {
    "summary": ["rars", "muted"],
    "rars": ["rars", "muted"],
    "orphans": ["schema", "at", "roots", "brainstems", "brainstem_list", "agents", "orphan_count", "orphans", "where", "new", "noise_rules"],
    "adopt": ["filed", "held"],
    "undo": ["id", "undone"],
    "log": ["entries"],
    "installed": ["installed"],
    "needs": ["open"],
    "doctor": ["ok", "version", "checks", "measures", "brainstem", "service", "connected", "files_written"],
    "connect": ["dry_run", "plan"],
    "disconnect": ["dry_run", "plan"],
    "ask": ["question", "answer", "brainstem"],
    "brainstem status": ["installed", "healthy", "signed_in", "url", "dir", "agents_dir", "keeper", "wrapper_registered", "installer"],
    "version": ["version", "built_on"],
}
NEEDS_ITEM = {"required": ["id", "key", "asked", "sentence", "buttons"],
              "buttons": {"required": ["label", "then"], "note": "recommended answer first; answer with `decide <id> <label>`"}}


def run(exe, args, stdin=None):
    env = dict(os.environ, RAR_KEEPER_NO_BRAINSTEM="1", RAR_KEEPER_OFFLINE="1")
    return subprocess.run([exe, *args], capture_output=True, text=True, input=stdin, env=env).stdout


def build(exe):
    help_ = json.loads(run(exe, ["help", "--json"]))["data"]
    msgs = "\n".join(json.dumps(m) for m in (
        {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2024-11-05"}},
        {"jsonrpc": "2.0", "id": 2, "method": "tools/list"})) + "\n"
    lines = [json.loads(l) for l in run(exe, ["mcp"], msgs).splitlines() if l.strip()]
    tools = next(l["result"]["tools"] for l in lines if l.get("id") == 2)
    return {
        "contract": "rar-keeper",
        "version": 1,
        "layer": "L1",
        "requires": [{"layer": "L0", "name": "Brainstem", "contract": "brainstem-api.v1.md"}],
        "cli": {
            "invocation": "rar-keeper <command> [words] [--option value] [--flag] [--json]",
            "global_flags": {"--json": "print the envelope instead of plain words", "--dry-run": "change nothing; show what would change",
                             "--no-brainstem": "skip ensuring the Brainstem (also RAR_KEEPER_NO_BRAINSTEM=1)", "--yes": "go ahead with a shown plan"},
            "env": {"RAR_KEEPER_STATE": "state folder (default ~/.rar-keeper)", "RAR_KEEPER_OFFLINE": "no network calls",
                    "RAR_KEEPER_NO_BRAINSTEM": "same as --no-brainstem"},
            "unknown_command": "prints help, exit 0",
            "envelope": ENVELOPE,
            "exit_codes": EXIT_CODES,
            "commands": help_["commands"],
            "data": DATA,
            "needs_item": NEEDS_ITEM,
        },
        "mcp": {"transport": "stdio, JSON-RPC 2.0, one message per line", "command": "rar-keeper mcp",
                "methods": ["initialize", "ping", "tools/list", "tools/call"],
                "tool_result": "content[0].text is the plain-words answer; structuredContent is the envelope; isError when exit is 1 or 2",
                "tools": tools},
    }


def main():
    exe = sys.argv[sys.argv.index("--binary") + 1] if "--binary" in sys.argv else str(ROOT / "target/debug/rar-keeper")
    want = json.dumps(build(exe), indent=2, sort_keys=True) + "\n"
    if "--check" in sys.argv:
        have = OUT.read_text() if OUT.exists() else ""
        if have != want:
            print("contracts/rar-keeper.v1.json is out of date with the binary; run scripts/contract.py and commit it.")
            return 1
        print("Contract matches the binary.")
        return 0
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(want)
    print(f"Wrote {OUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
