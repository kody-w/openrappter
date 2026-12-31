"""DraftMail: a finished mail that the person looks at and sends themselves.

It makes one .eml file, marked as not sent, that stands under the answer. Pressed on a Mac, their own mail program opens with
everything filled in (src/mail.rs); elsewhere the file itself opens as a draft. Nothing here can send: it knows no server,
no account and no password.
"""
import base64
import email.policy
import json
import mimetypes
import os
import re
import unicodedata
from email.message import EmailMessage

try:
    from agents.basic_agent import BasicAgent
except ImportError:  # run alone
    from basic_agent import BasicAgent

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/draft_mail_agent",
    "version": "1.0.0",
    "display_name": "Draft Mail",
    "description": "Writes a mail that the person sends themselves.",
    "author": "OpenRappter",
    "tags": [],
    "category": "productivity",
}

MOST = 20 * 1024 * 1024
ADDRESS = re.compile(r"[^\s<>@,;:\"()\[\]\\]+@[^\s<>@,;:\"()\[\]\\]+\.[^\s<>@,;:\"()\[\]\\.]{2,}")


def _json(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def plain(name):
    """A name as the ear hears it: small letters, one kind of apostrophe, and one way to write an umlaut (a Mac knows two)."""
    return re.sub("[\u2018\u2019`]", "'", unicodedata.normalize("NFC", str(name))).lower()


class Names(dict):
    """Files by name; one asked for with another apostrophe or umlaut is found too."""

    def get(self, name, other=None):
        return self[name] if name in self else next((p for n, p in self.items() if plain(n) == plain(name)), other)


def files_here():
    """What may go along: the files the person handed to this raptr, and those that were made for them. By name."""
    at = os.getcwd()
    card = _json(os.path.join(at, "raptr.json")) or {}
    who = str(card.get("by") or "") if card.get("play") else os.path.basename(at)
    mind = os.path.dirname(os.path.dirname(at))
    out = Names()
    for g in _json(os.path.join(mind, "given.json")) or []:
        path = str(g.get("path") or "") if isinstance(g, dict) and g.get("to") == who else ""
        if path and os.path.isfile(path):
            out[os.path.basename(path).lower()] = path
    made = folder()
    for n in os.listdir(made) if os.path.isdir(made) else []:
        if not n.lower().endswith((".eml", ".json")):
            out[n.lower()] = os.path.join(made, n)
    return out


def folder():
    return os.path.join(os.environ.get("OPENRAPPTER_HOME") or os.path.expanduser("~/.openrappter"), "given", "filled")


def addresses(given):
    """(the good ones, the first that is none)"""
    given = given if isinstance(given, list) else re.split(r"[,;]", str(given or ""))
    out = []
    for a in given:
        a = " ".join(str(a or "").split())
        if not a:
            continue
        found = ADDRESS.findall(a)
        if len(found) != 1:
            return out, a
        if found[0] not in out:
            out.append(found[0])
    return out, None


class DraftMailAgent(BasicAgent):
    def __init__(self):
        self.name = "DraftMail"
        self.metadata = {
            "name": self.name,
            "description": (
                "Write a mail for the person, when they want to write to somebody or answer a mail they gave you. It stands under your answer, there to read: pressed, "
                "it opens in their own mail program, filled in, and they send it. You cannot send anything, so never say that you did. "
                "Say in a sentence what it says; show the whole text only when they ask."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "to": {"type": "array", "items": {"type": "string"}, "description": "Addresses, only ones the person said or that stand in a mail they gave you. Never make one up: leave it out, and they fill it in."},
                    "cc": {"type": "array", "items": {"type": "string"}},
                    "subject": {"type": "string", "description": "For an answer: Re: and the subject of theirs."},
                    "text": {"type": "string", "description": "The whole mail in plain words, no Markdown, with greeting and name."},
                    "files": {"type": "array", "items": {"type": "string"}, "description": "Files that go along, by name: ones the person gave you or that you made in this talk."},
                },
                "required": ["subject", "text"],
            },
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, **kwargs):
        sorry = lambda words: json.dumps({"status": "error", "message": words}, ensure_ascii=False)
        text = str(kwargs.get("text") or "").replace("\r\n", "\n").strip()
        subject = " ".join(str(kwargs.get("subject") or "").split())[:300]
        if not text:
            return sorry("Hand me the words of the mail.")
        if len(text) > 100000:
            return sorry("That is too long for a mail.")
        to, bad = addresses(kwargs.get("to"))
        cc, bad_cc = addresses(kwargs.get("cc"))
        if bad or bad_cc:
            return sorry("'%s' is no address. Take one the person said, or leave it out: they fill it in." % (bad or bad_cc)[:100])
        names = kwargs.get("files") or []
        names = [names] if isinstance(names, str) else names
        have, paths = files_here(), []
        for n in names:
            p = have.get(os.path.basename(str(n)).lower())
            if not p:
                return sorry("I have no file called '%s'. Ask the person to drop it on the window." % str(n)[:100])
            if p not in paths:
                paths.append(p)
        try:
            if sum(os.path.getsize(p) for p in paths) > MOST:
                return sorry("Those files are too big for a mail.")
            mail = EmailMessage(policy=email.policy.SMTP)
            mail["X-Unsent"] = "1"
            if to:
                mail["To"] = ", ".join(to)
            if cc:
                mail["Cc"] = ", ".join(cc)
            mail["Subject"] = subject
            mail.set_content(text + "\n")
            for p in paths:
                kind = (mimetypes.guess_type(p)[0] or "application/octet-stream").split("/")
                with open(p, "rb") as f:
                    mail.add_attachment(f.read(), maintype=kind[0], subtype=kind[1], filename=os.path.basename(p))
            # The same once more in one piece, for our own window (src/mail.rs).
            whole = base64.b64encode(json.dumps({"to": to, "cc": cc, "subject": subject, "text": text, "files": paths}).encode("utf-8")).decode("ascii")
            data = b"X-OpenRappter-Mail: " + b"\r\n ".join(whole[i:i + 70].encode("ascii") for i in range(0, len(whole), 70)) + b"\r\n" + mail.as_bytes()
            stem = "".join(c if c.isalnum() or c in " .-" else " " for c in "Mail " + (subject or (to[0] if to else "")))
            stem = " ".join(stem.split()).strip(". ")[:80].strip(". ")
            os.makedirs(folder(), mode=0o700, exist_ok=True)
            n = 1
            while True:
                at = os.path.join(folder(), stem + (" %d" % n if n > 1 else "") + ".eml")
                try:
                    f = os.open(at, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0), 0o600)
                    break
                except FileExistsError:
                    n += 1
            with os.fdopen(f, "wb") as out:
                out.write(data)
        except (OSError, ValueError) as e:
            return sorry("I could not write the mail (%s)." % (getattr(e, "strerror", None) or type(e).__name__))
        said = {"status": "success", "made": os.path.basename(at), "note": "It stands under your answer. Pressed, it opens in their mail program; they look at it and send it."}
        if not to:
            said["no address"] = "They fill in who it goes to. Say so."
        return json.dumps(said, ensure_ascii=False)
