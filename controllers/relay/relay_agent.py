"""Ask only the client the person connected in OpenRappter."""
import json
import os
from pathlib import Path
import subprocess
import tempfile

try:
    from agents.basic_agent import BasicAgent
except ImportError:
    class BasicAgent:
        def __init__(self, **kwargs):
            self.__dict__.update(kwargs)


HOME = Path(__file__).resolve().parents[2]
LOCAL_MODEL = """
import Foundation
import FoundationModels
guard SystemLanguageModel.default.availability == .available else { exit(2) }
let data = FileHandle.standardInput.readDataToEndOfFile()
if data.isEmpty { print("available"); exit(0) }
let session = LanguageModelSession(instructions: "Write the requested artifact directly. Do not repeat or summarize the request. Preserve exact technical names and numbers. Only use standard built-ins or commands given in context. Never claim to have run tools.")
do {
    let reply = try await session.respond(to: String(decoding: data, as: UTF8.self),
                                         options: GenerationOptions(sampling: .greedy))
    print(reply.content)
} catch { exit(3) }
"""


def on_device(action, text):
    if not isinstance(text, str) or len(text.encode()) > 60000:
        return {"ok": False}
    probe = action == "device-status"
    if not probe and not text.strip():
        return {"ok": False}
    try:
        if subprocess.run(["/usr/bin/xcode-select", "-p"], capture_output=True, timeout=5).returncode:
            return {"ok": False}
        result = subprocess.run(["/usr/bin/xcrun", "swift", "-e", LOCAL_MODEL],
                                cwd="/", input="" if probe else text, encoding="utf-8",
                                capture_output=True, timeout=90)
        if result.returncode == 0 and result.stdout.strip():
            if probe:
                return {"ok": result.stdout.strip() == "available"}
            return {"ok": True, "answered_by": "Apple Intelligence", "answer": result.stdout.strip()}
    except (OSError, subprocess.TimeoutExpired, UnicodeError):
        pass
    return {"ok": False, "line": "The on-device model is unavailable. Nothing left this Mac."}


ARGS = {
    "Claude Code": ["-p", "--no-session-persistence", "--tools", "", "--strict-mcp-config",
                    "--mcp-config", '{"mcpServers":{}}'],
    "Copilot CLI": ["-s", "--no-color", "--no-ask-user", "--no-custom-instructions",
                    "--disable-builtin-mcps", "--available-tools=none",
                    "--deny-tool=shell", "--deny-tool=write", "--deny-tool=read",
                    "--deny-tool=url", "--deny-tool=memory"],
    "Hermes Agent": ["chat", "--query-file", "-", "--quiet", "--toolsets", "none"],
}


class RelayAgent(BasicAgent):
    def __init__(self):
        super().__init__(name="relay", metadata={
            "name": "relay", "description": "Ask the assistant connected by the person in OpenRappter.",
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["status", "ask"]},
                "text": {"type": "string"}}}})

    def perform(self, action="status", text="", thread=None, **kw):
        if action in ("device-status", "device-chat"):
            return on_device(action, text)
        try:
            selected = json.loads((HOME / "settings.json").read_text(encoding="utf-8"))["relay"]
            name, program = selected["name"], Path(selected["program"])
            if name not in ARGS or not program.is_absolute() or not program.is_file():
                raise ValueError
        except (OSError, ValueError, KeyError, TypeError):
            return {"ok": action == "status", "connected": False, "line": "No assistant connected."}
        if action == "status":
            return {"ok": True, "connected": True, "line": f"{name} is connected."}
        if thread is not None and thread != selected.get("thread"):
            return {"ok": False, "line": "The connected assistant changed. Nothing sent."}
        # A saved conversation supplies its own context, never the shared composer cache.
        if action == "conversation" and thread and thread == selected.get("thread"):
            action, thread = "ask", None
        if action != "ask" or not isinstance(text, str) or not text.strip() or len(text.encode()) > 60000:
            return {"ok": False, "line": "I need one shorter question."}
        # Never use the ambient Brainstem history: it may belong to a different provider.
        history = []
        cache = HOME / "onboarding" / "relay-context.json"
        if thread:
            try:
                saved = json.loads(cache.read_text(encoding="utf-8"))
                if saved["thread"] == thread:
                    history = saved["turns"]
            except (OSError, KeyError, ValueError, TypeError):
                pass
        prompt = text
        if history:
            prompt = "Previous conversation:\n" + json.dumps(history, ensure_ascii=False) + "\nNew question:\n" + text
        try:
            with tempfile.TemporaryDirectory(prefix="rappter-relay-") as folder:
                result = subprocess.run([str(program), *ARGS[name]], input=prompt, cwd=folder,
                                        encoding="utf-8", capture_output=True, timeout=180)
            answer = result.stdout.strip()
            if result.returncode == 0 and answer:
                if thread:
                    history.append({"user": text[:3000], "assistant": answer[:3000]})
                    try:
                        with tempfile.NamedTemporaryFile(mode="w", dir=cache.parent, delete=False) as tmp:
                            json.dump({"thread": thread, "turns": history[-4:]}, tmp)
                        os.replace(tmp.name, cache)
                    except OSError:
                        pass
                return {"ok": True, "answered_by": name, "answer": answer}
        except (OSError, subprocess.TimeoutExpired, UnicodeError):
            pass
        return {"ok": False, "line": f"{name} didn't answer. I didn't send this to anyone else."}
