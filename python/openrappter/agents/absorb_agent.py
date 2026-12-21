"""Stage Python agents for review; only discovery imports installed code."""

import ast
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile
import time
from urllib.parse import urlsplit
from urllib.request import urlopen
import uuid

from openrappter.agents.basic_agent import BasicAgent


REGISTRY = "https://raw.githubusercontent.com/kody-w/RAR/main/registry.json"
MAX_SIZE = 200 * 1024
SECRET = re.compile(
    rb"""(?:api_?key|secret|token|password)['"]?\s*[:=]\s*['"][^'"]+"""
    rb"|sk-[\w-]{12,}|ghp_\w{12,}|github_pat_\w+|AKIA[A-Z0-9]{16}|BEGIN .*PRIVATE KEY",
    re.I,
)


def _fetch(url, limit):
    with urlopen(url, timeout=10) as response:
        if urlsplit(response.geturl()).scheme != "https":
            raise ValueError("Expected HTTPS")
        return response.read(limit + 1)


def _registry():
    data = json.loads(_fetch(REGISTRY, 32 * 1024 * 1024))
    return data["raw_base"].rstrip("/"), data["agents"]


def _inspect(code):
    if len(code) > MAX_SIZE:
        raise ValueError("Agent exceeds 200 KB")
    tree = ast.parse(code)
    classes = [node for node in tree.body if isinstance(node, ast.ClassDef)
               and any(isinstance(base, ast.Name) and base.id == "BasicAgent"
                       or isinstance(base, ast.Attribute) and base.attr == "BasicAgent"
                       for base in node.bases)]
    if len(classes) != 1 or not any(isinstance(node, ast.FunctionDef) and node.name == "perform"
                                    for node in classes[0].body):
        raise ValueError("Expected one BasicAgent subclass with perform")
    checks = [f"{classes[0].name}: BasicAgent with perform, {len(code)} bytes"]
    if SECRET.search(code):
        checks.append("Warning: possible hardcoded secret")
    if re.search(rb"\bos\s*\.\s*system\b|\bsubprocess\b", code):
        checks.append("Warning: os.system or subprocess use")
    return classes[0].name, ast.get_docstring(classes[0]) or ast.get_docstring(tree), checks


class AbsorbAgent(BasicAgent):
    def __init__(self):
        super().__init__("Absorb", {
            "name": "Absorb",
            "description": "Find Python agents in RAR and learn them only after user approval.",
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["search", "propose", "settle", "undo", "list"]},
                "query": {"type": "string", "description": "RAR search text"},
                "source": {"type": "string", "description": "RAR name, HTTPS .py URL or local path"},
                "name": {"type": "string", "description": "Installed name from list"},
            }, "required": ["action"]},
        })

    def perform(self, **kwargs):
        # Standalone brainstems provide BasicAgent but not the approval service.
        try:
            from openrappter import home_dir, needs
        except ImportError:
            return json.dumps({"status": "error", "message": "Absorb requires OpenRappter approval cards"})

        home = home_dir()
        self.root = home / "absorb"
        self.staging = self.root / "staging"
        self.agents = home / "agents"
        self.receipts = self.root / "receipts.jsonl"
        action = kwargs.get("action")
        try:
            if action == "search":
                query = kwargs.get("query", "")
                if not isinstance(query, str):
                    raise ValueError("Expected a search string")
                query = query.casefold()
                _, entries = _registry()
                fields = ("name", "display_name", "description", "version")
                matches = [{k: item.get(k, "") for k in fields} for item in entries
                           if any(query in str(item.get(k, "")).casefold() for k in fields)]
                result = {"agents": matches[:10]}
            elif action == "propose":
                result = self._propose(kwargs.get("source"))
            elif action == "settle":
                result = self._settle()
            elif action == "list":
                result = {"agents": list(self._installed().values())}
            elif action == "undo":
                result = self._undo(kwargs.get("name"))
            else:
                raise ValueError("Unknown Absorb action")
            return json.dumps({"status": "success", **result})
        except (OSError, ValueError, KeyError, SyntaxError, needs.NeedError) as exc:
            return json.dumps({"status": "error", "message": str(exc)})

    def _propose(self, source):
        from openrappter import needs

        if not isinstance(source, str) or not source.strip():
            raise ValueError("Expected a RAR name, HTTPS .py URL or local path")
        entry = {}
        location = source
        if source.startswith("@"):
            base, entries = _registry()
            entry = next((item for item in entries if item["name"] == source), None)
            if not entry:
                raise ValueError(f"Unknown RAR agent: {source}")
            location = base + "/" + entry["_file"].lstrip("/")
        url = urlsplit(location)
        if entry or url.scheme:
            if url.scheme != "https" or not url.hostname or not url.path.endswith(".py"):
                raise ValueError("Expected an HTTPS .py URL")
            code = _fetch(location, MAX_SIZE)
        else:
            path = Path(location).expanduser()
            if not path.is_file():
                raise ValueError("Expected a local file")
            with path.open("rb") as file:
                code = file.read(MAX_SIZE + 1)

        class_name, doc, checks = _inspect(code)
        digest = hashlib.sha256(code).hexdigest()
        if entry.get("_sha256") and entry["_sha256"] != digest:
            raise ValueError("RAR checksum mismatch")
        stem = source if entry else Path(url.path).stem
        name = re.sub("[^a-z0-9]+", "_", stem.lower()).strip("_").removesuffix("_agent")
        if not name or name == "basic" or len(name) > 150:
            raise ValueError("Invalid agent filename")
        display = entry.get("display_name") or class_name
        description = entry.get("description") or doc or class_name
        card_id = uuid.uuid4().hex
        proposal = {"name": name, "source": source, "sha256": digest, "card_id": card_id}
        self.staging.mkdir(mode=0o700, parents=True, exist_ok=True)
        staged = self.staging / f"{name}-{card_id}.py"
        staged.write_bytes(code)
        try:
            staged.with_suffix(".json").write_text(json.dumps(proposal))
            ctx = "\n".join([*checks, "Runs local Python code on discovery.", source,
                             description[:500], f"SHA256: {digest}"])
            needs.create(f"Learn {display}?", ["Learn it", "Not now"], ctx=ctx,
                         source="absorb", id=card_id, card_class="task")
        except (OSError, ValueError, needs.NeedError):
            staged.unlink()
            staged.with_suffix(".json").unlink(missing_ok=True)
            raise
        return proposal

    def _record(self, proposal, action):
        receipt = {**proposal, "action": action, "time": time.time()}
        with self.receipts.open("a") as file:
            file.write(json.dumps(receipt) + "\n")
        return receipt

    def _installed(self):
        active = {}
        if self.receipts.exists():
            with self.receipts.open() as file:
                for line in file:
                    event = json.loads(line)
                    if event["action"] == "install":
                        active[event["name"]] = event
                    else:
                        active.pop(event["name"], None)
        return active

    def _install(self, proposal, staged, card):
        if (not card or card.get("source") != "absorb"
                or not (card.get("ctx") or "").endswith(f"SHA256: {proposal['sha256']}")):
            raise ValueError("Proposal does not match approval card")
        with staged.open("rb") as file:
            code = file.read(MAX_SIZE + 1)
        if hashlib.sha256(code).hexdigest() != proposal["sha256"]:
            raise ValueError("Staged file changed since proposal")
        self.agents.mkdir(mode=0o700, parents=True, exist_ok=True)
        target = self.agents / f"{proposal['name']}_agent.py"
        # Publish the checked bytes atomically without replacing another file.
        with tempfile.NamedTemporaryFile(dir=self.agents) as tmp:
            tmp.write(code)
            tmp.flush()
            try:
                os.link(tmp.name, target)
            except FileExistsError:
                if target.is_symlink() or target.read_bytes() != code:
                    raise ValueError(f"Refusing to overwrite {target.name}")
                return "unchanged"
        self._record(proposal, "install")
        return "installed"

    def _settle(self):
        from openrappter import needs

        results = []
        errors = []
        for meta in self.staging.glob("*.json"):
            try:
                proposal = json.loads(meta.read_text())
                if meta.stem != f"{proposal['name']}-{proposal['card_id']}":
                    raise ValueError("Invalid proposal filename")
                answer = needs.read_answer(proposal["card_id"])
                if not answer:
                    continue
                staged = meta.with_suffix(".py")
                outcome = "discarded"
                if (type(answer["choice"]) is int and answer["choice"] == 1
                        and answer.get("label") == "Learn it"):
                    outcome = self._install(proposal, staged, needs.get(proposal["card_id"]))
                staged.unlink(missing_ok=True)
                meta.unlink()
                results.append({"name": proposal["name"], "outcome": outcome})
            except (OSError, ValueError, KeyError) as exc:
                errors.append(f"{meta.name}: {exc}")
        if errors:
            return {"status": "error", "message": "; ".join(errors), "results": results}
        return {"results": results}

    def _undo(self, name):
        if not isinstance(name, str) or not name:
            raise ValueError("Expected an installed name from list")
        receipt = self._installed().get(name)
        if not receipt:
            raise ValueError(f"Not absorbed: {name}")
        target = self.agents / f"{name}_agent.py"
        if target.is_symlink() or hashlib.sha256(target.read_bytes()).hexdigest() != receipt["sha256"]:
            raise ValueError("Installed file changed; refusing to undo")
        undone = self.root / "undone"
        undone.mkdir(mode=0o700, exist_ok=True)
        target.rename(undone / f"{name}-{receipt['card_id']}.py")
        return self._record(receipt, "undo")
