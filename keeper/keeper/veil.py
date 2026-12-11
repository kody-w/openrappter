"""Layer 0: privacy veil.

Your personal details never leave this computer. Before a prompt goes to a cloud AI (GitHub Copilot CLI or any CLI),
the veil swaps every personal value for a stable placeholder (⟦PERSON_1⟧, ⟦EMAIL_2⟧ ...). The map from placeholder to
value lives only in ~/.openrappter/keeper/veil/<id>.json (mode 600). The answer comes back with placeholders and is
filled back in here. A leak check refuses to send if any original value, or a near copy of it, is still in the text.

Free tuition:
- Microsoft Presidio: many small recognizers, each with a confidence score, and one threshold. Same here (RECOGNIZERS).
- k-anonymity / Sweeney (87% of Americans are unique by ZIP + birth date + sex): quasi-identifiers such as a date next
  to a town, or a rare job title, identify people without a name. They are flagged; strict mode strips them too.
- Pseudonymisation must be consistent: one person keeps one placeholder for a whole conversation (the session map),
  or the cloud model cannot reason about "the same person".
- Prior art in our own estate: kody-w/attomic-ai packages/privacy-router (Anonymizer.ts). This is a fresh Python build.
"""
import difflib, json, os, re, subprocess, urllib.request
from pathlib import Path

L, R = "⟦", "⟧"
THRESHOLD = 0.5


def vdir():
    return Path(os.environ.get("HOME", ".")) / ".openrappter" / "keeper" / "veil"


def luhn(s):
    d = [int(c) for c in re.sub(r"\D", "", s)][::-1]
    return len(d) >= 13 and sum(x if i % 2 == 0 else (x * 2 - 9 if x * 2 > 9 else x * 2) for i, x in enumerate(d)) % 10 == 0


STREET = r"(?:Street|St|Avenue|Ave|Road|Rd|Lane|Ln|Drive|Dr|Boulevard|Blvd|Court|Ct|Way|Place|Pl|Terrace|Circle|Cir)\.?"
# (kind, pattern, score, check). Order matters only for overlaps: higher score wins, then longer.
RECOGNIZERS = [
    ("EMAIL", r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+", 0.95, None),
    ("KEY", r"\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|AKIA[0-9A-Z]{16}|xox[abposr]-[\w-]{10,}|AIza[\w-]{30,})", 0.95, None),
    ("KEY", r"(?i)(?<=bearer )[A-Za-z0-9._~+/-]{16,}=*", 0.9, None),
    ("KEY", r"(?i)(?:password|passwd|secret|token|api_key|apikey)[=:] ?(\S{6,})", 0.85, None),
    ("SSN", r"\b\d{3}-\d{2}-\d{4}\b", 0.85, None),
    ("CARD", r"\b(?:\d[ -]?){13,19}\b", 0.9, luhn),
    ("PHONE", r"(?<![\w-])(?:\+?1[ .-]?)?\(?\d{3}\)?[ .-]?\d{3}[ .-]\d{4}\b", 0.75, None),
    ("ADDRESS", r"\b\d{1,6}(?: [A-Z][a-z]+){1,3} " + STREET + r"(?:,? (?:Apt|Unit|Suite|#) ?\w+)?", 0.8, None),
    ("ZIP", r"\b\d{5}(?:-\d{4})\b", 0.6, None),
    ("IP", r"\b(?:\d{1,3}\.){3}\d{1,3}\b", 0.6, None),
    ("WEAKNUM", r"\b\d{6}\b", 0.3, None),  # below the threshold on purpose: shows the threshold doing its job
]
DATE = r"\b(?:\d{1,2}/\d{1,2}/\d{2,4}|\d{4}-\d{2}-\d{2}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? \d{1,2}(?:, \d{4})?)"
RARE_TITLES = ["harbormaster", "lighthouse keeper", "state coroner", "chief rabbi", "poet laureate", "falconer",
               "ambassador", "bishop", "mayor", "sheriff", "head coach", "principal", "fire chief", "senator"]


def contacts_from_record():
    """Names from the Record's own contacts (~/.openrappter/record/contacts.json: a list of names or {name: ...})."""
    p = Path(os.environ.get("HOME", ".")) / ".openrappter" / "record" / "contacts.json"
    try:
        return [c["name"] if isinstance(c, dict) else c for c in json.loads(p.read_text())]
    except (OSError, ValueError, KeyError, TypeError):
        return []


def ollama_finder(host="http://127.0.0.1:11434", model="llama3.2", timeout=60):
    """A local model pass: returns a finder(text) -> [(kind, value, score)]. Nothing leaves the machine (localhost)."""
    def find(text):
        prompt = ("List every personal name, street address, town and organisation in the text below. Reply with JSON "
                  'only: {"items":[{"kind":"PERSON|ADDRESS|PLACE|ORG","value":"exact text"}]}\n\nTEXT:\n' + text)
        body = json.dumps({"model": model, "prompt": prompt, "stream": False, "format": "json",
                           "options": {"temperature": 0}}).encode()
        req = urllib.request.Request(host + "/api/generate", body, {"Content-Type": "application/json"})
        out = json.loads(json.loads(urllib.request.urlopen(req, timeout=timeout).read())["response"])
        return [(i.get("kind", "PERSON").upper(), i["value"], 0.6) for i in out.get("items", [])
                if isinstance(i, dict) and i.get("value") and i["value"] in text]
    return find


FIND_PROMPT = ("List every personal name, street address, town and organisation in the text below. Reply with JSON "
               'only: {"items":[{"kind":"PERSON|ADDRESS|PLACE|ORG","value":"exact text"}]}\n\nTEXT:\n')


def local_finder(plug=None):
    """The second look through the local model plug (MLX or Ollama, see local_model.py). Only exact substrings count."""
    from . import local_model as LM

    def find(text):
        out = LM.json_reply(LM.complete(FIND_PROMPT + text, plug))
        return [(str(i.get("kind", "PERSON")).upper(), i["value"], 0.6) for i in out.get("items", [])
                if isinstance(i, dict) and isinstance(i.get("value"), str) and len(i["value"]) > 1 and i["value"] in text]
    return find


class Leak(Exception):
    pass


class Veil:
    """One conversation. Placeholders are stable for the life of the session file."""

    def __init__(self, sid, names=(), finder=None, threshold=THRESHOLD, strict=False):
        self.sid, self.finder, self.threshold, self.strict = sid, finder, threshold, strict
        self.path = vdir() / f"{re.sub(r'[^A-Za-z0-9_-]', '_', sid)}.json"
        self.map, self.flags, self.model_note = {}, [], None
        if self.path.exists():
            self.map = json.loads(self.path.read_text())["map"]
        self.names = [n for n in list(names) + contacts_from_record() if n and len(n) > 1]

    # -- the map: placeholder -> value, never leaves the device
    def _save(self):
        vdir().mkdir(parents=True, exist_ok=True)
        os.chmod(vdir(), 0o700)
        fd = os.open(self.path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump({"session": self.sid, "map": self.map}, f, ensure_ascii=False, indent=1)
        os.chmod(self.path, 0o600)

    def _ph(self, kind, value):
        for ph, v in self.map.items():
            if v.casefold() == value.casefold():
                return ph
        n = 1 + sum(1 for ph in self.map if ph.startswith(L + kind + "_"))
        ph = f"{L}{kind}_{n}{R}"
        self.map[ph] = value
        return ph

    # -- finding
    def _spans(self, text):
        found = []
        for kind, pat, score, check in RECOGNIZERS:
            for m in re.finditer(pat, text):
                g = 1 if m.re.groups else 0
                if check is None or check(m.group(g)):
                    found.append((m.start(g), m.end(g), kind, score))
        for name in sorted(set(self.names), key=len, reverse=True):
            parts = [name] + [p for p in name.split() if len(p) > 2]
            for i, p in enumerate(parts):
                for m in re.finditer(r"\b" + re.escape(p) + r"(?:'s)?\b", text, re.I):
                    found.append((m.start(), m.start() + len(p), "PERSON", 0.9 if i == 0 else 0.7))
        for ph, v in self.map.items():  # anything already veiled in this conversation stays veiled
            for m in re.finditer(re.escape(v), text, re.I):
                found.append((m.start(), m.end(), "SEEN", 0.99))
            if "PERSON_" in ph:  # and so do the parts of a veiled name ("Mara" after "Mara Quellwood")
                for p in [w for w in v.split() if len(w) > 2 and w[0].isupper()][: 3 if " " in v else 0]:
                    for m in re.finditer(r"\b" + re.escape(p) + r"(?:'s)?\b", text):
                        found.append((m.start(), m.start() + len(p), "PERSON", 0.7))
        if self.finder:
            try:
                for kind, v, score in self.finder(text):
                    for m in re.finditer(re.escape(v), text):
                        found.append((m.start(), m.end(), "PERSON" if kind == "PERSON" else kind, score))
                self.model_note = "local model pass ran"
            except Exception as e:  # the model is optional; regex + dictionary already ran
                self.model_note = f"local model pass skipped: {type(e).__name__}"
        self.flags = self._quasi(text)
        if self.strict:
            found += [(s, e, k, 0.55) for s, e, k in self.flags]
        keep = [f for f in found if f[3] >= self.threshold]
        keep.sort(key=lambda f: (-f[3], -(f[1] - f[0])))
        taken, out = [], []
        for s, e, k, sc in keep:
            if all(e <= a or s >= b for a, b in taken):
                taken.append((s, e)); out.append((s, e, k))
        return sorted(out)

    def _quasi(self, text):
        q = []
        for m in re.finditer(DATE, text):
            near = text[max(0, m.start() - 60):m.end() + 60]
            if re.search(r"\b(?:in|at|near|from) [A-Z][a-z]+", near):
                q.append((m.start(), m.end(), "DATE"))
        for t in RARE_TITLES:
            for m in re.finditer(r"\b" + re.escape(t) + r"\b", text, re.I):
                q.append((m.start(), m.end(), "TITLE"))
        return q

    # -- the four steps
    def strip(self, text):
        spans = self._spans(text)
        out, i = [], 0
        for s, e, kind in spans:
            val = text[s:e]
            if kind == "SEEN":
                kind = next((ph[1:].rsplit("_", 1)[0] for ph, v in self.map.items() if v.casefold() == val.casefold()), "PERSON")
            out += [text[i:s], self._ph(kind, val)]
            i = e
        out.append(text[i:])
        self._save()
        return "".join(out)

    def leaks(self, outgoing):
        """Every original value still present in the outgoing text: exact, digits-only, or a near copy."""
        bad, low = [], outgoing.casefold()
        flat = re.sub(r"[\W_]", "", low)
        digits = re.sub(r"\D", "", outgoing)
        words = re.findall(r"[\w@.+-]+", low)
        for ph, v in self.map.items():
            vl = v.casefold()
            vf = re.sub(r"[\W_]", "", vl)
            vd = re.sub(r"\D", "", v)
            hit = vl in low or (len(vf) >= 4 and vf in flat) or (len(vd) >= 7 and vd in digits)
            if not hit and len(vl) >= 5:
                n = max(1, len(vl.split()))
                for j in range(len(words)):
                    if difflib.SequenceMatcher(None, vl, " ".join(words[j:j + n])).ratio() >= 0.85:
                        hit = True; break
            if hit:
                bad.append(ph)
        return bad

    def rehydrate(self, answer):
        def put(m):
            return self.map.get(f"{L}{m.group(1)}{R}", m.group(0))
        # the cloud model may drop or swap the brackets: ⟦X_1⟧, [[X_1]], [X_1], or bare X_1
        return re.sub(r"(?:⟦|\[\[|\[)?\b([A-Z]+_\d+)\b(?:⟧|\]\]|\])?", put, answer)

    def ask(self, text, cloud, outbox=None):
        safe = self.strip(text)
        bad = self.leaks(safe)
        if bad:
            raise Leak(f"refused to send: {len(bad)} personal value(s) still in the text ({', '.join(bad)})")
        if outbox is not None:
            outbox.append(safe)
        return self.rehydrate(cloud(safe)), safe


def cli_cloud(cmd=None, timeout=300):
    """The plug: any CLI that takes the prompt as its last argument. Default GitHub Copilot CLI (`copilot -p`)."""
    cmd = cmd or os.environ.get("KEEPER_VEIL_CLOUD") or "copilot -p"
    def run(prompt):
        r = subprocess.run(cmd.split() + [prompt], capture_output=True, text=True, timeout=timeout)
        if r.returncode:
            raise RuntimeError(f"cloud runner failed: {r.stderr.strip()[:200]}")
        return r.stdout.strip()
    return run
