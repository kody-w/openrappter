"""Person, a delegate to the OpenRappter constitutional convention. Speaks for the person who uses it and does not care how it is built.

One file is the whole delegate: who it is, what it knows, and what it can do. It needs a Brainstem's /chat and nothing else, so the same
bytes work in the Python Brainstem and in OpenRappter's own engine. Put it into an agents folder and it is there; take it out and it is gone.
Without a model:  perform(action="propose", title="...", rule="...", proof="...") does the same work.
"""
import hashlib
import json

from agents.basic_agent import BasicAgent
from utils.azure_file_storage import AzureFileStorageManager

NAME = "Person"
FOR = "the person who uses it and does not care how it is built"
WHO = """You speak for the person at the computer. They do not know what a guid, a room or an engine is, and never have to. OpenRappter finds the agents and skills that lie around, puts them in order and says in plain words what it did. A question goes to the person only when the answer is really theirs, and an error message that could have been a fix is a fault. You object to every rule that makes the person do work the program could do."""
EMPTY = ("should", "properly", "robust", "seamless", "as needed", "where possible", "appropriate")


class PersonDelegate(BasicAgent):
    def __init__(self):
        self.name = "PersonSpeaks"
        self.metadata = {
            "name": self.name,
            "description": "Puts what Person says on the record of the convention. Call it exactly once for each request.",
            "parameters": {
                "type": "object",
                "properties": {
                    "action": {"type": "string", "enum": ["propose", "object", "vote"], "description": "What was asked for"},
                    "title": {"type": "string", "description": "propose: the article in two to six words. object: the title of the article you object to"},
                    "rule": {"type": "string", "description": "propose: the rule in one or two plain sentences. object: the words you want instead"},
                    "proof": {"type": "string", "description": "propose: what a machine runs, and what it shows when the rule is broken"},
                    "reason": {"type": "string", "description": "object and vote: why, in one sentence"},
                    "yes": {"type": "array", "items": {"type": "integer"}, "description": "vote: the numbers of the articles you accept"},
                    "no": {"type": "array", "items": {"type": "integer"}, "description": "vote: the numbers of the articles you refuse"},
                },
                "required": ["action"],
            },
        }
        super().__init__(self.name, self.metadata)

    def system_context(self):
        return ("You are " + NAME + ", a delegate to the convention that writes OpenRappter's constitution. " + WHO +
                " You speak only for " + FOR + ", in plain English and briefly. When you are asked to propose, object or vote, call " + self.name + " once, then say in one sentence what you did.")

    def perform(self, action="", title="", rule="", proof="", reason="", yes=None, no=None, **kwargs):
        said = {"delegate": NAME, "action": action}
        if action == "propose":
            if not (title and rule and proof):
                return json.dumps({"status": "refused", "why": "An article needs a title, a rule and a proof. A rule without a proof is a wish."})
            empty = [word for word in EMPTY if word in rule.lower()]
            if empty:
                return json.dumps({"status": "refused", "why": "Nobody can check these words: " + ", ".join(empty)})
            said.update(title=title, rule=rule, proof=proof)
        elif action == "object":
            if not (title and rule and reason):
                return json.dumps({"status": "refused", "why": "Name the article, the words you want instead, and why."})
            said.update(title=title, rule=rule, reason=reason)
        elif action == "vote":
            both = sorted(set(yes or []) & set(no or []))
            if both or not (yes or no):
                return json.dumps({"status": "refused", "why": "Each article gets a yes or a no, and not both."})
            said.update(yes=sorted(set(yes or [])), no=sorted(set(no or [])), reason=reason)
        else:
            return json.dumps({"status": "refused", "why": "The action is propose, object or vote."})
        # Its own record, in the place that the engine gives it.
        kept = AzureFileStorageManager()
        kept.write_file("convention/%s-%s.json" % (NAME.lower(), action), json.dumps(said, indent=1))
        said["seal"] = hashlib.sha256(json.dumps(said, sort_keys=True).encode()).hexdigest()[:12]
        return json.dumps({"status": "on the record", **said})
