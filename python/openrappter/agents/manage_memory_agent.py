"""
ManageMemoryAgent - Memory storage agent for persisting facts and preferences.

Stores important information to memory for future reference including
facts, preferences, insights, and tasks. Uses ~/.openrappter/memory.json
for persistence. Stored memories are automatically surfaced during data
sloshing when their content overlaps with the current query.
"""

from __future__ import annotations

import json
import os
import re
import threading
import time
import uuid
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from typing import Any, Mapping

from openrappter.agents.basic_agent import BasicAgent

# How a consent sentence opens, per action. What is left names the memory.
_CONSENT_OPENING = {
    "share": re.compile(
        r"^(?:please )?(?:you may|you can|i give (?:you )?permission to|"
        r"(?:it is|it's) okay (?:for you )?to) "
        r"(?:share|reveal|say|"
        r"(?P<tell>tell)(?: (?P<here>this group|the group|everyone|everybody|us))?)"
        r"(?P<about> about)?(?: |$)"
    ),
    # A withdrawal may stand anywhere in the message, as the service accepts it there.
    "revoke": re.compile(
        r"(?:^|(?<= ))(?:(?:stop sharing|"
        r"(?:do not|don't|can not|cannot|may not|must not|never) share)"
        r"(?: (?:anything )?about)?|keep that private|"
        r"revoke(?: (?:my |the |your )?(?:permission|consent|access|sharing)"
        r"(?: (?:(?:for you )?to (?:share|sharing)|(?:for|of) sharing|to|for|of))?)?)(?: |$)"
    ),
    "forget": re.compile(
        r"^(?:please )?(?:forget|(?:delete|erase) that memory)(?: about)?(?: |$)"
    ),
}
# Words that never tell one memory from another, so they need not be in it.
_IGNORED_WORDS = frozenset("a an the this that these those my our is are".split())
# Words that may be in a memory but never name one on their own.
_NOT_A_NAME = _IGNORED_WORDS | frozenset(
    "i me we us you your he him his she her it its they them their one ones "
    "some any all everything something anything thing things what who when "
    "where which how why here there to of in on at by for from with about as "
    "and or but if so not no yes than then too also just only more now was "
    "were be been am do does did have has had will would can could may might "
    "must should".split()
)
# Words that turn a fact into another one, so a fact with one is not named without it.
_NEGATIONS = frozenset(
    "no not never none nobody nothing neither nor without cannot false untrue".split()
)
_OTHER_OWNERS = frozenset("your yours his her hers their theirs".split())
# All that may stand before the thing a fact is about: "the user's pin", "I have a pin".
# Not "the owner's": in what a friend had remembered, that is somebody else.
_SPEAKER_FIRST = frozenset("user user's i have has".split())
# After the thing a fact is about comes what is said of it.
_STATES = frozenset("is are was were : =".split())
# What is said of it may be whose it is: "the laptop is owned by Ann", "the password is for Ann".
_OWNER_LEADS = frozenset("for of from belong belongs belonged belonging owned".split())
# These end like a possessive and are none.
_NOT_OWNERS = frozenset(
    "user's it's that's there's here's what's who's he's she's let's".split()
)
# Said around a withdrawal, never part of what is named: "the code, please do not share it".
_ASIDES = frozenset("please actually sorry ok okay well hey oh so and but".split())
# "My flight number should stay private, stop sharing it": said of the fact, not its name.
_KEPT_PRIVATE = re.compile(
    r" (?:(?:is|are|was|were|should|must|has to|have to|needs to|need to|ought to)(?: (?:be|stay|remain|be kept))?"
    r"|stays|remains) (?:private|secret|confidential|personal|between us)$"
)
# Words that may lead to who is told: "dinner with family" is a fact or an audience.
_AUDIENCE_LEADS = frozenset("with to among in on for".split())


def _words(text: object) -> list[str]:
    """Words as said, without the punctuation around them, whatever their length."""
    plain = str(text or "").casefold().replace("\u2019", "'")
    words = []
    for said in plain.split():
        word = said.rstrip("\"')]}.,;:!?\u201d\u2026")
        # "James' pin": here the mark says whose it is. After an opening quote it only closes that.
        if word.endswith("s") and said[len(word):].startswith("'") and not said.startswith(("'", "\u2018")):
            word += "'"
        word = word.lstrip("\"'([{\u201c\u2018")
        if word:
            words.append(word)
    return words


def _telling_words(text: object) -> list[str]:
    return [word for word in _words(text) if word not in _IGNORED_WORDS]


def _whole_subject(message: object, start: int, end: int) -> bool:
    """Whether the words from start to end are all that a fact is about, or the whole fact.

    Whose a thing is can be put in any words ("the pin Ann uses", "Bob told me salary cuts
    are coming"), so none are looked for: whatever stands around the name was not said.
    """
    if not set(_telling_words(message)[:start]) <= _SPEAKER_FIRST:
        return False
    told = 0
    raw = str(message or "").split()
    for place, said in enumerate(raw):
        told += len(_telling_words(said))
        if told == end:
            if said.endswith((":", "=")) or place + 1 == len(raw):
                return True
            following = raw[place + 1]
            return (_words(following) or [following])[0] in _STATES
    return False


def _names_fact(name: list[str], message: object, action: str) -> bool:
    """Whether the words said are in the fact, side by side and in the same order."""
    fact = _telling_words(message)
    if action != "revoke" and name != fact and not any(len(word) > 3 for word in name):
        # Short names fit too much. They name a fact only when all of it is said.
        return False
    for start in range(len(fact) - len(name) + 1):
        end = start + len(name)
        if fact[start:end] != name:
            continue
        # A refused withdrawal leaves the fact shared, so it needs no more than this.
        if action == "revoke":
            return True
        around = fact[:start] + fact[end:]
        negated = any(word in _NEGATIONS or word.endswith("n't") for word in around)
        of_another = any(
            word in _OTHER_OWNERS
            or word in _OWNER_LEADS
            or (word.endswith(("'s", "s'")) and word not in _NOT_OWNERS)
            for word in around
        )
        if not negated and not of_another and _whole_subject(message, start, end):
            return True
    return False


class ManageMemoryAgent(BasicAgent):
    _memory_lock = threading.RLock()

    def __init__(self):
        self.name = 'ManageMemory'
        self.metadata = {
            "name": self.name,
            "description": "Stores important information to memory for future reference. Use this to remember facts, preferences, insights, or tasks.",
            "parameters": {
                "type": "object",
                "properties": {
                    "action": {
                        "type": "string",
                        "description": "Natural-language memory operation. Remember stores a fact; share grants one fact to a specific audience; revoke removes that grant; forget deletes a fact.",
                        "enum": ["remember", "share", "revoke", "forget"]
                    },
                    "memory_type": {
                        "type": "string",
                        "description": "Type of memory to store.",
                        "enum": ["fact", "preference", "insight", "task"]
                    },
                    "content": {
                        "type": "string",
                        "description": "The content to store in memory. Should be a concise statement."
                    },
                    "importance": {
                        "type": "integer",
                        "description": "Importance rating from 1-5, where 5 is most important."
                    },
                    "tags": {
                        "type": "array",
                        "description": "Optional list of tags to categorize this memory."
                    },
                    "memory_id": {
                        "type": "string",
                        "description": "Exact memory id for share, revoke, or forget when known."
                    },
                    "query": {
                        "type": "string",
                        "description": "Words identifying the specific memory to share, revoke, or forget."
                    },
                    "audience": {
                        "type": "string",
                        "description": "For share/revoke: 'current' or a locally configured group alias. Never invent an audience id."
                    },
                    "sensitivity": {
                        "type": "string",
                        "description": "Confidentiality requested by the speaker when storing the memory.",
                        "enum": ["private", "shareable", "public"]
                    }
                },
                "required": ["content"]
            }
        }
        super().__init__(name=self.name, metadata=self.metadata)
        
        # Storage setup
        self.home = Path.home() / ".openrappter"
        self.memory_file = self.home / "memory.json"
        self.home.mkdir(exist_ok=True)
    
    def perform(self, **kwargs):
        """Store or explicitly change disclosure of a memory."""
        with self._memory_lock:
            with self._file_transaction_lock():
                try:
                    return self._perform_locked(**kwargs)
                except (json.JSONDecodeError, UnicodeDecodeError):
                    return json.dumps({
                        "status": "error",
                        "message": "The memory file is damaged, so nothing was changed."
                    })

    def _perform_locked(self, **kwargs):
        action = kwargs.get("action", "remember")
        trusted_context = self._trusted_context(kwargs.get("_trusted_context"))
        if trusted_context.get("trusted") is not True:
            return json.dumps({
                "status": "error",
                "message": "Trusted conversation context is malformed; memory operation denied."
            })
        if action == "share":
            return self._share_memory(
                kwargs.get("memory_id") or kwargs.get("query") or kwargs.get("content", ""),
                kwargs.get("audience", "current"),
                trusted_context,
            )
        if action == "revoke":
            return self._revoke_memory(
                kwargs.get("memory_id") or kwargs.get("query") or kwargs.get("content", ""),
                kwargs.get("audience", "current"),
                trusted_context,
            )
        if action == "forget":
            return self._forget_owned_memory(
                kwargs.get("memory_id") or kwargs.get("query") or kwargs.get("content", ""),
                trusted_context,
            )
        memory_type = kwargs.get('memory_type', 'fact')
        content = kwargs.get('content', kwargs.get('query', ''))
        importance = kwargs.get('importance', 3)
        tags = kwargs.get('tags', [])
        sensitivity = kwargs.get("sensitivity", "private")
        
        if not content:
            return json.dumps({
                "status": "error",
                "message": "No content provided for memory storage."
            })
        
        return self._store_memory(
            memory_type,
            content,
            importance,
            tags,
            trusted_context=trusted_context,
            sensitivity=sensitivity,
        )
    
    def _load_memories(self) -> dict:
        """Load memories from file."""
        if self.memory_file.exists():
            # Not an empty file: saving over it would erase everything remembered. Another program may be
            # halfway through writing it, so look again before giving up.
            for last in (False, False, False, True):
                try:
                    return json.loads(self.memory_file.read_text(encoding="utf-8"))
                except (OSError, ValueError):
                    if last:
                        raise
                    time.sleep(0.1)
        return {}
    
    def _save_memories(self, memories: dict):
        """Save memories to file."""
        self.memory_file.parent.mkdir(parents=True, exist_ok=True)
        temporary = self.memory_file.with_name(
            f".{self.memory_file.name}.{uuid.uuid4().hex}.tmp"
        )
        descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        try:
            with os.fdopen(descriptor, "w", encoding="utf-8") as stream:
                json.dump(memories, stream, indent=2)
                stream.write("\n")
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temporary, self.memory_file)
            try:
                os.chmod(self.memory_file, 0o600)
            except OSError:
                pass
        finally:
            try:
                temporary.unlink()
            except FileNotFoundError:
                pass

    @staticmethod
    def _lock_windows(descriptor: int, patience: float = 60.0) -> None:
        """Wait for the first byte of the lock file, as flock does for the whole file elsewhere."""
        import msvcrt

        until = time.monotonic() + patience
        while True:
            os.lseek(descriptor, 0, os.SEEK_SET)
            try:
                return msvcrt.locking(descriptor, msvcrt.LK_NBLCK, 1)
            except OSError:
                if time.monotonic() > until:
                    raise
                time.sleep(0.02)

    @contextmanager
    def _file_transaction_lock(self):
        self.memory_file.parent.mkdir(parents=True, exist_ok=True)
        lock_path = self.memory_file.with_suffix(self.memory_file.suffix + ".lock")
        descriptor = os.open(lock_path, os.O_RDWR | os.O_CREAT, 0o600)
        try:
            try:
                import fcntl

                fcntl.flock(descriptor, fcntl.LOCK_EX)
            except ImportError:
                self._lock_windows(descriptor)
            yield
        finally:
            try:
                import fcntl

                fcntl.flock(descriptor, fcntl.LOCK_UN)
            except ImportError:
                pass  # Windows lets go when the file is closed, below.
            os.close(descriptor)
    
    def _store_memory(
        self,
        memory_type: str,
        content: str,
        importance: int,
        tags: list,
        *,
        trusted_context: Mapping[str, Any] | None = None,
        sensitivity: str = "private",
    ) -> str:
        """Store a memory with metadata."""
        memories = self._load_memories()
        context = self._trusted_context(trusted_context)
        if sensitivity == "public" and context.get("brokered"):
            return json.dumps({
                "status": "error",
                "message": "Public memory requires a separate explicit declassification flow."
            })
        
        # Generate unique ID
        memory_id = str(uuid.uuid4())[:12]
        
        # Create memory entry
        trust = {
            "custodians": [context["principal_id"]],
            "subjects": [context["principal_id"]],
            "origin_audience": context["audience_id"],
            "origin_conversation": context["conversation_id"],
            "origin_type": context["conversation_type"],
            "origin_participants": context["participant_ids"],
            "source_event_id": context.get("transport_event_id"),
            "visibility": "public" if sensitivity == "public" else "private",
            "allowed_audiences": (
                ["public"] if sensitivity == "public" else [context["audience_id"]]
            ),
            "grants": [],
        }
        memories[memory_id] = {
            "id": memory_id,
            "message": content,
            "theme": memory_type,
            "importance": importance,
            "tags": tags,
            "date": datetime.now().strftime("%Y-%m-%d"),
            "time": datetime.now().strftime("%H:%M:%S"),
            "accessed": 0,
            "sensitivity": sensitivity,
            "trust": trust,
        }
        
        self._save_memories(memories)
        
        return json.dumps({
            "status": "success",
            "message": f"Stored {memory_type} memory: \"{content[:50]}{'...' if len(content) > 50 else ''}\"",
            "memory_id": memory_id
        })

    def _share_memory(
        self,
        selector: str,
        audience: str,
        context: Mapping[str, Any],
    ) -> str:
        memories = self._load_memories()
        match = self._find_custodied_memory(memories, selector, context["principal_id"])
        if match is None:
            return json.dumps({
                "status": "error",
                "message": "No memory controlled by the current speaker matched that request."
            })
        memory_id, memory = match
        target = self._resolve_audience(audience, context)
        if target is None:
            return json.dumps({
                "status": "error",
                "message": "That audience is not available in the trusted conversation context."
            })
        if not self._consume_consent(context, "share", memory, target, memories):
            return json.dumps({
                "status": "error",
                "message": (
                    "Not shared. No unused exact disclosure consent matches that fact and audience. Ask the "
                    "speaker to name all that the fact is about, without repeating the fact here."
                )
            })
        trust = self._memory_trust(memory)
        now = datetime.now().isoformat()
        active = next(
            (
                grant for grant in trust["grants"]
                if grant.get("audience_id") == target and not grant.get("revoked_at")
            ),
            None,
        )
        if active is None:
            trust["grants"].append({
                "audience_id": target,
                "granted_by": context["principal_id"],
                "granted_at": now,
                "revoked_at": None,
            })
        if target not in trust["allowed_audiences"]:
            trust["allowed_audiences"].append(target)
        memory["trust"] = trust
        self._save_memories(memories)
        return json.dumps({
            "status": "success",
            "message": "Disclosure granted only to the requested audience.",
            "memory_id": memory_id,
            "shared_memory": memory.get("message", ""),
            "audience_id": target,
        })

    def _revoke_memory(
        self,
        selector: str,
        audience: str,
        context: Mapping[str, Any],
    ) -> str:
        memories = self._load_memories()
        match = self._find_custodied_memory(memories, selector, context["principal_id"])
        if match is None:
            return json.dumps({"status": "error", "message": "No controlled memory matched."})
        memory_id, memory = match
        target = self._resolve_audience(audience, context)
        if target is None:
            return json.dumps({"status": "error", "message": "Unknown trusted audience."})
        if not self._consume_consent(context, "revoke", memory, target, memories):
            return json.dumps({
                "status": "error",
                "message": (
                    "Not withdrawn: the fact is still shared here. No unused exact revocation consent "
                    "matches that fact and audience. Tell the speaker that it is still shared, and ask them "
                    "to name it, as in: do not share the launch code with this group."
                )
            })
        trust = self._memory_trust(memory)
        now = datetime.now().isoformat()
        revoked = 0
        for grant in trust["grants"]:
            if grant.get("audience_id") == target and not grant.get("revoked_at"):
                grant["revoked_at"] = now
                revoked += 1
        origin = trust.get("origin_audience")
        trust["allowed_audiences"] = [
            item for item in trust["allowed_audiences"]
            if item != target or item == origin
        ]
        memory["trust"] = trust
        self._save_memories(memories)
        return json.dumps({
            "status": "success",
            "message": "Disclosure grant revoked.",
            "memory_id": memory_id,
            "revoked": revoked,
        })

    def _forget_removed(self, memory: Mapping[str, Any]) -> None:
        """The clean-up (typescript/src/agents/DreamAgent.ts) keeps what it took out in this file. Forgotten is forgotten there too."""
        file = self.memory_file.with_name("memory-removed.json")
        if not file.exists():
            return
        def says(entry: Any) -> tuple:
            if not isinstance(entry, Mapping):
                return ()
            return (" ".join(str(entry.get("message", "")).split()).removesuffix("."), sorted(self._memory_trust(entry)["custodians"]))
        removed = json.loads(file.read_text(encoding="utf-8"))
        kept = {key: entry for key, entry in removed.items() if says(entry) != says(memory)}
        if len(kept) == len(removed):
            return
        temporary = file.with_name(f".{file.name}.{uuid.uuid4().hex}.tmp")
        try:
            temporary.write_text(json.dumps(kept, indent=2), encoding="utf-8")
            temporary.chmod(0o600)
            os.replace(temporary, file)
        finally:
            temporary.unlink(missing_ok=True)

    def _forget_owned_memory(
        self,
        selector: str,
        context: Mapping[str, Any],
    ) -> str:
        memories = self._load_memories()
        match = self._find_custodied_memory(memories, selector, context["principal_id"])
        if match is None:
            return json.dumps({"status": "error", "message": "No controlled memory matched."})
        memory_id, memory = match
        if not self._consume_consent(
            context,
            "forget",
            memory,
            str(context["audience_id"]),
            memories,
        ):
            return json.dumps({
                "status": "error",
                "message": "No unused exact forget consent matches that fact."
            })
        self._forget_removed(memory)
        del memories[memory_id]
        self._save_memories(memories)
        return json.dumps({
            "status": "success",
            "message": "Memory forgotten.",
            "memory_id": memory_id,
        })

    @staticmethod
    def _trusted_context(value: object) -> dict[str, Any]:
        if isinstance(value, Mapping) and value.get("trusted") is True:
            principal = str(value.get("principal_id") or "")
            audience = str(value.get("audience_id") or "")
            conversation = str(value.get("conversation_id") or audience)
            if principal and audience:
                return {
                    "trusted": True,
                    "brokered": True,
                    "principal_id": principal,
                    "audience_id": audience,
                    "conversation_id": conversation,
                    "conversation_type": str(value.get("conversation_type") or "dm"),
                    "participant_ids": [
                        str(item) for item in value.get("participant_ids", [])
                        if str(item)
                    ],
                    "is_owner": bool(value.get("is_owner")),
                    "known_group_audiences": dict(value.get("known_group_audiences", {})),
                    "allowed_share_audiences": [
                        str(item) for item in value.get("allowed_share_audiences", [])
                    ],
                    "consent_action": str(value.get("consent_action") or ""),
                    "consent_capability": (
                        value["consent_capability"]
                        if isinstance(value.get("consent_capability"), Mapping)
                        else None
                    ),
                    "transport_event_id": str(value.get("transport_event_id") or ""),
                }
        if value is not None:
            return {
                "trusted": False,
                "brokered": True,
                "principal_id": "principal:invalid",
                "audience_id": "audience:denied",
                "conversation_id": "audience:denied",
                "conversation_type": "denied",
                "participant_ids": [],
                "is_owner": False,
                "known_group_audiences": {},
                "allowed_share_audiences": [],
                "consent_action": "",
                "consent_capability": None,
                "transport_event_id": "",
            }
        return {
            "trusted": True,
            "brokered": False,
            "principal_id": "principal:local-owner",
            "audience_id": "owner:local",
            "conversation_id": "owner:local",
            "conversation_type": "owner",
            "participant_ids": ["principal:local-owner"],
            "is_owner": True,
            "known_group_audiences": {},
            "allowed_share_audiences": ["owner:local"],
            "consent_action": "",
            "consent_capability": None,
            "transport_event_id": "",
        }

    @staticmethod
    def _memory_trust(memory: Mapping[str, Any]) -> dict[str, Any]:
        raw = memory.get("trust")
        if isinstance(raw, Mapping):
            return {
                "custodians": list(raw.get("custodians", [])),
                "subjects": list(raw.get("subjects", [])),
                "origin_audience": raw.get("origin_audience"),
                "origin_conversation": raw.get("origin_conversation"),
                "origin_type": raw.get("origin_type"),
                "origin_participants": list(raw.get("origin_participants", [])),
                "visibility": raw.get("visibility", "private"),
                "allowed_audiences": list(raw.get("allowed_audiences", [])),
                "grants": [dict(item) for item in raw.get("grants", []) if isinstance(item, Mapping)],
            }
        return {
            "custodians": ["principal:local-owner"],
            "subjects": ["principal:local-owner"],
            "origin_audience": "owner:local",
            "origin_conversation": "owner:local",
            "origin_type": "owner",
            "origin_participants": ["principal:local-owner"],
            "visibility": "private",
            "allowed_audiences": ["owner:local"],
            "grants": [],
        }

    def _find_custodied_memory(
        self,
        memories: Mapping[str, Any],
        selector: str,
        principal_id: str,
    ) -> tuple[str, dict[str, Any]] | None:
        query = str(selector or "").strip().casefold()
        if not query:
            return None
        exact = memories.get(selector)
        candidates: list[tuple[str, dict[str, Any]]] = []
        iterable = [(selector, exact)] if isinstance(exact, dict) else memories.items()
        for memory_id, raw in iterable:
            if not isinstance(raw, dict):
                continue
            trust = self._memory_trust(raw)
            if principal_id not in trust["custodians"]:
                continue
            if memory_id.casefold() == query or query in str(raw.get("message", "")).casefold():
                candidates.append((memory_id, raw))
        return candidates[0] if len(candidates) == 1 else None

    @staticmethod
    def _resolve_audience(audience: str, context: Mapping[str, Any]) -> str | None:
        requested = str(audience or "current").strip()
        if requested.casefold() == "current":
            return str(context["audience_id"])
        aliases = context.get("known_group_audiences", {})
        if requested in aliases:
            requested = str(aliases[requested])
        allowed = set(context.get("allowed_share_audiences", []))
        return requested if requested in allowed else None

    @staticmethod
    def _consented_name(
        context: Mapping[str, Any],
        action: str,
        utterance: object,
        audience_id: str,
    ) -> list[str]:
        """The words of a consent that name a memory; empty when none do."""
        # A withdrawal may stand among other remarks; permission is read as a whole.
        clauses = [str(utterance or "")]
        if action == "revoke":
            clauses = re.split(r"[,.;!?\u2026]+\s+", clauses[0])
        clauses = [" ".join(_words(clause)) for clause in clauses]
        for index, clause in enumerate(clauses):
            opening = _CONSENT_OPENING[action].search(clause)
            if opening is not None:
                break
        else:
            return []
        candidates = [clause[opening.end():]]
        if action == "revoke":
            # "The launch code, do not share it": the name came first.
            candidates += [clause[:opening.start()], *reversed(clauses[max(index - 3, 0):index])]
        # Only this audience may be dropped: any other stays among the words.
        places = "(?:this|the|our) (?:group chat|group|chat|conversation)"
        here = [places, "us"]
        here += ["everyone", "everybody", "anyone", "anybody"]
        here += [
            re.escape(" ".join(_words(alias)))
            for alias, target in context.get("known_group_audiences", {}).items()
            if target == audience_id and _words(alias)
        ]
        # "Do not share it with this group or family" is a withdrawal here, whoever else is meant.
        others = [
            re.escape(" ".join(_words(alias)))
            for alias in context.get("known_group_audiences", {}) if _words(alias)
        ]
        first = rf"(?:(?:{'|'.join(others)}) (?:and|or) (?:with )?)*" if others else ""
        more = "(?: (?:and|or|nor) .+)?"
        if action != "revoke":
            first = more = ""
        plain = "here|now|please|again|anymore|any more|any longer"
        # Forgetting has no audience: there "with friends" says which fact is meant.
        told = "(?P<here>(?!))" if action == "forget" else (
            rf"(?P<here>with {first}(?:{'|'.join(here)}){more}|in (?:{places}|here){more})"
        )
        ending = re.compile(rf"(?:^| )(?:{told}|{plain})$")
        how = opening.groupdict()
        here_after_opening = False
        for place, said in enumerate(candidates):
            here_said = bool(how.get("here")) or here_after_opening
            said = said.strip()
            if place > 0:
                around = said.split()
                while around and around[-1] in _ASIDES:
                    around.pop()
                while around and around[0] in _ASIDES:
                    around.pop(0)
                said = _KEPT_PRIVATE.sub("", " ".join(around))
            while (found := ending.search(said)) is not None:
                here_said = here_said or bool(found["here"])
                said = said[:found.start()]
            if place == 0:
                # "The family dinner, do not share it with this group": said once, meant for the whole.
                here_after_opening = here_said
            name = _telling_words(said.strip())
            # "Share dinner with family" and "tell family dinner is Friday" may permit
            # telling the family, even when a fact has those words. Unless this audience
            # is said as well, that is no permission for it.
            if action == "share" and not here_said and (
                _AUDIENCE_LEADS & set(name) or (how["tell"] and not how["about"])
            ):
                return []
            # "Do not share dinner with family" said here may mean the family. Taking it for
            # this audience would report a withdrawal and leave the one that was meant.
            if action == "revoke" and not here_said and any(
                target != audience_id
                and f" {' '.join(_words(alias))} " in f" {said} "
                for alias, target in context.get("known_group_audiences", {}).items()
                if _words(alias)
            ):
                return []
            if set(name) - _NOT_A_NAME:
                return name
        return []

    def _consume_consent(
        self,
        context: Mapping[str, Any],
        action: str,
        memory: Mapping[str, Any],
        audience_id: str,
        memories: Mapping[str, Any],
    ) -> bool:
        capability = context.get("consent_capability")
        valid = (
            context.get("consent_action") == action
            and isinstance(capability, Mapping)
            and not capability.get("consumed")
            and capability.get("action") == action
            and capability.get("principal_id") == context.get("principal_id")
            and capability.get("audience_id") == audience_id
            and capability.get("event_id") == context.get("transport_event_id")
        )
        if not valid:
            return False
        # The words the speaker used to name the memory must be in it as they were said,
        # and fit no other memory of theirs, even when they are the whole of this one.
        # A wrong yes discloses; a wrong no asks again.
        name = self._consented_name(
            context, action, capability.get("utterance"), audience_id
        )
        fact = _telling_words(memory.get("message"))
        if not name or not _names_fact(name, memory.get("message"), action):
            return False
        for other in memories.values():
            if (
                not isinstance(other, Mapping)
                or context.get("principal_id") not in self._memory_trust(other)["custodians"]
            ):
                continue
            other_fact = _telling_words(other.get("message"))
            # In order here too: "ann owes bob" does not fit "bob owes ann". Matched as for
            # a withdrawal, so that a negated or another's fact still makes it unclear.
            if other_fact != fact and _names_fact(name, other.get("message"), "revoke"):
                return False
        try:
            capability["consumed"] = True
        except TypeError:
            return False
        return True
    
    def retrieve_by_tags(self, tags: list) -> str:
        """Retrieve memories matching given tags."""
        memories = self._load_memories()
        
        if not memories:
            return json.dumps({
                "status": "success",
                "message": "No memories found.",
                "memories": []
            })
        
        matches = []
        for mem_id, mem in memories.items():
            mem_tags = mem.get('tags', [])
            mem_theme = mem.get('theme', '').lower()
            
            if any(tag.lower() in [t.lower() for t in mem_tags] for tag in tags):
                matches.append(mem)
            elif any(tag.lower() == mem_theme for tag in tags):
                matches.append(mem)
        
        if matches:
            return json.dumps({
                "status": "success",
                "message": f"Found {len(matches)} memories matching tags: {', '.join(tags)}",
                "memories": matches
            })
        
        return json.dumps({
            "status": "success",
            "message": f"No memories found matching tags: {', '.join(tags)}",
            "memories": []
        })
    
    def retrieve_recent(self, limit: int = 5) -> str:
        """Retrieve most recent memories."""
        memories = self._load_memories()
        
        if not memories:
            return json.dumps({
                "status": "success",
                "message": "No memories found.",
                "memories": []
            })
        
        # Sort by date/time
        sorted_mems = sorted(
            memories.values(),
            key=lambda x: (x.get('date', ''), x.get('time', '')),
            reverse=True
        )[:limit]
        
        return json.dumps({
            "status": "success",
            "message": f"Retrieved {len(sorted_mems)} recent memories",
            "memories": sorted_mems
        })
    
    def delete_memory(self, memory_id: str) -> str:
        """Delete a memory by ID."""
        memories = self._load_memories()
        
        if memory_id in memories:
            del memories[memory_id]
            self._save_memories(memories)
            return json.dumps({
                "status": "success",
                "message": f"Deleted memory {memory_id}"
            })
        
        return json.dumps({
            "status": "error",
            "message": f"Memory not found: {memory_id}"
        })
