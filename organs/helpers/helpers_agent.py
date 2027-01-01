"""Helpers: several helpers look into different questions at the same time, on this computer, and bring their answers back.

"Find out where each of these three errors comes from", "read all four folders and tell me what each is for". Each helper is
`raptr -p --look`: it reads and searches, and cannot change anything; raptr holds that, not the helper's good will.
Lead does the same with the person's other computers. Standard library only.
"""
import json
import os
import re
import shutil
import subprocess
import threading
import time

try:
    from agents.basic_agent import BasicAgent
except ImportError:  # run alone
    from basic_agent import BasicAgent

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/helpers_agent",
    "version": "1.0.0",
    "display_name": "Helpers",
    "description": "Several helpers look into different questions at the same time and bring their answers back. They change nothing.",
    "author": "OpenRappter",
    "tags": [],
    "category": "productivity",
}

AT_ONCE = 4
MOST = 8
LONGEST = 100  # seconds, for all of them together


def raptr():
    beside = os.path.join(os.path.expanduser("~"), ".local", "bin", "raptr")
    return os.environ.get("OPENRAPPTER_RAPTR") or shutil.which("raptr") or (beside if os.path.exists(beside) else None)


class HelpersAgent(BasicAgent):
    def __init__(self):
        self.name = "Helpers"
        self.metadata = {
            "name": self.name,
            "description": (
                "Several helpers look into different questions at the same time, each with a fresh head, and bring their answers back. "
                "Use it when there are two or more separate things to find out that each need much reading, like what each of several folders does, or where several errors come from. "
                "They read files, search and read web pages, and can change nothing: what has to be changed you do yourself afterwards. "
                "Not for one question, and not for what one command of yours can show."),
            "parameters": {
                "type": "object",
                "properties": {
                    "questions": {"type": "array", "items": {"type": "string"}, "description": (
                        "Two to eight. Each whole, with every name and path it needs and what shall come back, because a helper sees nothing of this talk.")},
                },
                "required": ["questions"],
            },
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, **kwargs):
        questions = [q.strip() for q in (kwargs.get("questions") or []) if isinstance(q, str) and q.strip()]
        if not questions:
            return json.dumps({"status": "error", "message": "Say what the helpers shall find out."})
        if len(questions) > MOST:
            return json.dumps({"status": "error", "message": "At most %d questions at once. None was asked." % MOST})
        program, folder = raptr(), os.environ.get("OPENRAPPTER_FOLDER")
        if not program:
            return json.dumps({"status": "error", "message": "The helpers are raptr itself, and it is not on this computer."})
        if not folder or not os.path.isdir(folder):
            return json.dumps({"status": "error", "message": "The helpers work in the folder somebody works in at the terminal. There is none here."})
        answers, free, until = [None] * len(questions), threading.Semaphore(AT_ONCE), time.monotonic() + LONGEST

        def ask(at):
            with free:
                answers[at] = self.one(program, folder, questions[at], until - time.monotonic())

        helpers = [threading.Thread(target=ask, args=(at,)) for at in range(len(questions))]
        for helper in helpers:
            helper.start()
        for helper in helpers:
            helper.join()
        good = [a for a in answers if a["status"] == "success"]
        return json.dumps({"status": "success" if good else "error", "message": "%d of %d helpers answered." % (len(good), len(answers)), "answers": answers}, ensure_ascii=False)

    @staticmethod
    def one(program, folder, question, left):
        told = {"question": question, "status": "error"}
        if left < 1:
            return dict(told, answer="There was no time left for it.")
        args = [program, "-p", "--look", "--json"]
        model = os.environ.get("OPENRAPPTER_THINKER")
        if model and re.fullmatch(r"[\w.:/-]+", model):
            args += ["-m", model]
        try:
            # The question goes in as text. As an argument, one word of it could be a command of raptr, or of a shell on Windows.
            helper = subprocess.Popen(args, cwd=folder, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        except OSError as error:
            return dict(told, answer="It could not be started: %s" % error)
        try:
            out, wrong = helper.communicate(question.encode("utf-8", "replace"), timeout=left)
        except subprocess.TimeoutExpired:
            helper.terminate()  # It ends the AI it thinks with, too.
            try:
                helper.communicate(timeout=3)
            except subprocess.TimeoutExpired:
                helper.kill()
                helper.communicate()
            return dict(told, answer="It took too long and was stopped.")
        try:
            said = json.loads(out.decode("utf-8", "replace").strip().splitlines()[-1])
        except (ValueError, IndexError):
            return dict(told, answer=(wrong.decode("utf-8", "replace").strip() or "It gave no answer.")[-500:])
        return dict(told, status=said.get("status", "error"), answer=str(said.get("answer") or said.get("message") or "")[:6000])
