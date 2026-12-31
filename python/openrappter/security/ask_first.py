"""Non-blocking approval cards, scoped to the requesting agent instance."""

import json
import threading
import time

from openrappter import home_dir, needs
from openrappter.config import parse_config_content, substitute_env_vars
from openrappter.security.approvals import ApprovalPolicy


def approval_policy() -> ApprovalPolicy:
    for filename in ("config.json5", "config.json"):
        path = home_dir() / filename
        if path.exists():
            parse = json.loads if filename == "config.json" else parse_config_content
            config = substitute_env_vars(parse(path.read_text()))
            if not isinstance(config, dict) or not isinstance(config.get("security", {}), dict):
                raise ValueError("Invalid security configuration")
            policy = config.get("security", {}).get("approvalPolicy", "allowlist")
            if policy not in ("deny", "allowlist", "full"):
                raise ValueError("Invalid security.approvalPolicy")
            return policy
    return "allowlist"


class ApprovalSession:
    def __init__(self):
        self.allowed = set()
        self.pending = {}
        self.lock = threading.Lock()

    def ask_first(self, kind, title, detail, *, policy=None, request=None):
        policy = policy or approval_policy()
        if policy == "deny":
            return "declined"
        with self.lock:
            # What others will see is asked for each time: no setting and no earlier yes covers the next one.
            every_time = kind == "publish"
            if not every_time and (policy == "full" or kind in self.allowed):
                return "allowed"
            key = (kind, title, detail, request)
            if key not in self.pending:
                card = needs.create(title, ["Allow", "Not now"] if every_time else ["Allow", "Not now", "Allow for this session"],
                                    ctx=detail, source=kind, ttl=300, card_class=kind if kind in ("delete", "publish") else "task")
                self.pending[key] = card["id"]
                return "pending"

            card_id = self.pending[key]
            card = needs.get(card_id)
            reply = needs.read_answer(card_id)
            if not card or not card.get("expires") or card["expires"] <= time.time():
                del self.pending[key]
                return "declined"
            if not reply:
                return "pending"
            del self.pending[key]
            choice = reply["choice"]
            if type(choice) is not int or choice not in ((1,) if every_time else (1, 3)):
                return "declined"
            if choice == 3 or kind == "screenshot":
                self.allowed.add(kind)
            return "allowed"


def blocked(decision):
    message = ("Waiting for your OK on the card I just showed you." if decision == "pending"
               else "I didn't do that because permission was declined.")
    answer = {"status": "error", "approval": decision, "message": message}
    if decision == "pending":
        # Who reads this said "just say OK", and an OK in the chat is none: any program could type it.
        answer["next"] = ("Not done yet. Only Allow on the card counts, in the app or with `raptr needs`; an OK said in "
                          "this chat does not. Tell the person exactly that, and to say so here once they pressed it. Then do "
                          "the same again, in the same words.")
    return json.dumps(answer)
