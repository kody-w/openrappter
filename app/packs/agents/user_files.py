"""Reading the person's own files: to-do lists, notes, style preferences and spreadsheets.

Standard library only, deterministic, no model: every pack's first run works on what the person points it at.
The to-do and style rules follow the verified frame tasks todo_import_day_plan and notes_glossary_style_apply.
"""
import csv
import datetime as dt
import io
import os
import re
from decimal import ROUND_HALF_UP, Decimal

WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
TEXT_EXT = (".md", ".markdown", ".txt")


# ---------------- to-do lists ----------------

def resolve_date(tok, ref):
    t = tok.strip().lower()
    if t == "today":
        return ref
    if t == "tomorrow":
        return ref + dt.timedelta(days=1)
    if t == "yesterday":
        return ref - dt.timedelta(days=1)
    for i, name in enumerate(WEEKDAYS):
        if t == name or t == name[:3]:
            return ref + dt.timedelta(days=(i - ref.weekday()) % 7)
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", t):
        try:
            return dt.date.fromisoformat(t)
        except ValueError:
            return None
    return None


_BULLET = re.compile(r"^(?:[-*+]|\d+[.)])\s+")


def parse_line(line, ref):
    s = line.lstrip("\ufeff").strip()
    s = _BULLET.sub("", s)
    if not s or s.startswith("#"):
        return None
    done = False
    m = re.match(r"^\[([ xX])\]\s*", s)
    if m:
        done, s = m.group(1) in "xX", s[m.end():]
    title, date, prio = [], None, 0
    for tok in s.split():
        if set(tok) == {"!"}:
            prio += len(tok)
            continue
        if date is None:
            d = resolve_date(tok.rstrip(",;"), ref)
            if d is not None:
                date = d
                continue
        title.append(tok)
    if not title:
        return None
    return {"title": " ".join(title), "date": date, "priority": prio, "done": done}


def items(text, ref):
    return [p for p in (parse_line(l, ref) for l in re.split(r"\r\n|\r|\n", text)) if p]


def plan_items(text, ref, target):
    keep = [i for i in items(text, ref) if not i["done"] and (
        (i["date"] is not None and i["date"] <= target) or (i["date"] is None and target == ref))]
    return sorted(keep, key=lambda i: -i["priority"])


def plan(text, ref, target):
    return [i["title"] for i in plan_items(text, ref, target)]


# ---------------- style preferences from notes ----------------

def _case_like(src, rep):
    if len(src) > 1 and src.isupper():
        return rep.upper()
    if src[:1].isupper():
        return rep[:1].upper() + rep[1:]
    return rep


def replace_terms(text, prefs):
    if not prefs or not text:
        return text
    keys = sorted(prefs, key=len, reverse=True)
    rx = re.compile(r"(?<!\w)(" + "|".join(re.escape(k) for k in keys) + r")(?!\w)", re.I)
    return rx.sub(lambda m: _case_like(m.group(0), prefs[m.group(0).lower()]), text)


_UNITS = {"mile": ("km", Decimal("1.609344")), "miles": ("km", Decimal("1.609344")), "mi": ("km", Decimal("1.609344")),
          "lb": ("kg", Decimal("0.45359237")), "lbs": ("kg", Decimal("0.45359237")),
          "pound": ("kg", Decimal("0.45359237")), "pounds": ("kg", Decimal("0.45359237"))}
_NUM_UNIT = re.compile(r"(?<![\w.,])(-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|-?\d+(?:\.\d+)?)\s?(°F|miles|mile|mi|lbs|lb|pounds|pound)(?!\w)")


def convert_units(text):
    def sub(m):
        n, unit = Decimal(m.group(1).replace(",", "")), m.group(2)
        if unit == "°F":
            v = ((n - 32) * 5 / 9).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
            out = "0" if v == 0 else str(v)
            return f"{out} °C"
        name, f = _UNITS[unit]
        v = (n * f).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)
        out = str(v)
        if v == 0:
            out = "0.0"
        return f"{out} {name}"
    return _NUM_UNIT.sub(sub, text)


_FORMAL = {"du": "Sie", "dich": "Sie", "dir": "Ihnen", "dein": "Ihr", "deine": "Ihre", "deinen": "Ihren",
           "deinem": "Ihrem", "deiner": "Ihrer", "deines": "Ihres"}


def formalize(text):
    rx = re.compile(r"(?<!\w)(" + "|".join(sorted(_FORMAL, key=len, reverse=True)) + r")(?!\w)", re.I)
    return rx.sub(lambda m: _FORMAL[m.group(0).lower()].upper() if len(m.group(0)) > 1 and m.group(0).isupper()
                  else _FORMAL[m.group(0).lower()], text)


_USE = re.compile(r"""(?:always\s+)?(?:use|say|write)\s+["'‘’“”]?([\w+\- ]{1,40}?)["'‘’“”]?\s*,?\s+(?:never|not|instead of)\s+["'‘’“”]?([\w+\- ]{1,40}?)["'‘’“”]?(?=[\s.,;:)]|$)""", re.I)


def style_prefs(text):
    """Style rules a person writes in plain words: "always use 'customer' never 'client'", "use metric units",
    "formal" / "usted" / "Sie". Returns {"terms": {old: new}, "metric": bool, "formal": bool}."""
    terms = {}
    for m in _USE.finditer(text):
        new, old = m.group(1).strip(), m.group(2).strip()
        if new and old and new.lower() != old.lower():
            terms[old.lower()] = new
    low = text.lower()
    return {"terms": terms, "metric": bool(re.search(r"\bmetric\b", low)),
            "formal": bool(re.search(r"\bformal\b|\busted\b|\bsiezen\b", low))}


def apply_style(text, prefs):
    out = replace_terms(text, prefs.get("terms") or {})
    if prefs.get("metric"):
        out = convert_units(out)
    if prefs.get("formal"):
        out = formalize(out)
    return out


# ---------------- files ----------------

def text_files(path, ext=TEXT_EXT, limit=2000):
    """The person's readable files under path (a file or a folder), skipping hidden and build folders."""
    path = os.path.abspath(os.path.expanduser(path))
    if os.path.isfile(path):
        return [path]
    out = []
    for d, dirs, names in os.walk(path):
        dirs[:] = sorted(x for x in dirs if not x.startswith(".") and x not in ("node_modules", "__pycache__", "venv", ".venv", "homes"))
        for n in sorted(names):
            if n.lower().endswith(ext) and not n.startswith("."):
                out.append(os.path.join(d, n))
                if len(out) >= limit:
                    return out
    return out


def read(path):
    with open(path, encoding="utf-8-sig", errors="replace") as f:
        return f.read()


TODO_NAME = re.compile(r"todo|to-do|tasks?|errands?|chores?|today|list|plan", re.I)


_ASK = re.compile(r"^(?:todo|to-do|to do|task|action)\s*[:\-]\s*|^(?:i\s+)?(?:need to|have to|must|should|remember to|"
                  r"don'?t forget to|got to|gotta|please|pls)\s+", re.I)
_VERBS = set("""call email e-mail text phone ring pay book fix buy send renew clean review file return order schedule water
pick finish write ask check cancel submit back sign print post update prepare plan mail drop collect reply book
register apply chase follow invite confirm arrange organise organize move wash tidy replace install charge
""".split())
_DUE = r"(?:today|tomorrow|(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*|\d{4}-\d{2}-\d{2})"


def _clean(s):
    """(checkbox match, the task without 'TODO:'/'need to'/'on'-before-a-date/trailing dots, whether it asked)."""
    box = re.match(r"^\[([ xX])\]\s*", s)
    body = s[box.end():] if box else s
    asked = _ASK.match(body)
    body = body[asked.end():] if asked else body
    body = re.sub(r"\s+(?:on|by|before|due)\s+(?=" + _DUE + r"\b)", " ", body, flags=re.I)
    body = re.sub(r"(?<=[\w!])[.;,]+(?=\s|$)", "", body).strip()
    return box, body, bool(asked)


def clean_list(text):
    """A to-do file you point at, line by line: every line stays a task, minus 'TODO:', 'Need to' and trailing dots."""
    out = []
    for line in re.split(r"\r\n|\r|\n", text):
        m = re.match(r"^(\s*(?:[-*+]|\d+[.)])?\s*)(.*)$", line.lstrip("\ufeff"))
        s = m.group(2).strip()
        if not s or s.startswith("#"):
            out.append(line)
            continue
        box, body, _ = _clean(s)
        out.append(m.group(1) + (f"[{box.group(1)}] " if box else "") + body)
    return "\n".join(out)


def note_tasks(text):
    """The to-do lines inside free-form notes: checkboxes, 'TODO:', 'need to / remember to ...' and lines that start
    with an action verb. Diary lines ('Team lunch was fine.') are left out, and a task written many times is kept
    once."""
    out, seen = [], set()
    for line in re.split(r"\r\n|\r|\n", text):
        s = _BULLET.sub("", line.lstrip("\ufeff").strip())
        if not s or s.startswith("#"):
            continue
        box, body, asked = _clean(s)
        first = (body.split() or [""])[0].lower().strip(",.:;")
        if not body or not (box or asked or first in _VERBS):
            continue
        key = re.sub(r"\W+", " ", body.lower()).strip()
        if key in seen:
            continue
        seen.add(key)
        out.append((f"[{box.group(1)}] " if box else "") + body)
    return "\n".join(out)


def todo_text(path):
    """All to-do lines found under path: a file you point at is read whole; in a folder, files whose name looks like
    a list come first, else the to-do lines found inside your notes (note_tasks)."""
    files = text_files(path)
    named = [f for f in files if TODO_NAME.search(os.path.basename(f))]
    if named or os.path.isfile(os.path.expanduser(path)):
        return clean_list("\n".join(read(f) for f in (named or files)))
    return note_tasks("\n".join(read(f) for f in files))


# ---------------- spreadsheets ----------------

_MONEY = re.compile(r"^\(?-?[$€£¥]?\s*-?[\d.,]*\d\s*[$€£¥]?\)?%?$")


def number(cell):
    """A money or number cell as Decimal: $1,234.50, (12.00) for a refund, and European 1.234,56 or 12,5."""
    s = (cell or "").strip()
    if not s or not _MONEY.match(s.replace(" ", "").replace("\u00a0", "")):
        return None
    neg = s.startswith("(") and s.endswith(")") or s.startswith("-") or "-" in s[:3]
    digits = re.sub(r"[^\d.,]", "", s)
    if "," in digits and "." in digits:
        dec = "," if digits.rfind(",") > digits.rfind(".") else "."
    elif "," in digits:
        dec = "," if digits.count(",") == 1 and len(digits) - digits.rfind(",") - 1 != 3 else ""
    else:
        dec = "." if digits.count(".") == 1 else ""
    whole = digits.replace(",", "").replace(".", "") if not dec else None
    if dec:
        i = digits.rfind(dec)
        whole = digits[:i].replace(",", "").replace(".", "") + "." + digits[i + 1:]
    if not whole or whole == ".":
        return None
    v = Decimal(whole)
    return -v if neg else v


def _is_number(c):
    return number(c) is not None


def read_csv(path):
    """Rows as dicts. Title lines an export puts above the header are skipped: the header is the first row as wide
    as the table whose cells are mostly words. A header repeated mid-file is dropped."""
    raw = read(path)
    try:
        dialect = csv.Sniffer().sniff(raw[:4096], delimiters=",;\t|")
    except csv.Error:
        dialect = csv.excel
    rows = [r for r in csv.reader(io.StringIO(raw), dialect) if any(c.strip() for c in r)]
    if not rows:
        return [], []
    width = max(sum(1 for c in r if c.strip()) for r in rows[:50])
    start = next((i for i, r in enumerate(rows[:20]) if sum(1 for c in r if c.strip()) == width
                  and sum(_is_number(c) for c in r if c.strip()) * 2 < width), 0)
    rows = rows[start:]
    head = [h.strip() or f"column {i + 1}" for i, h in enumerate(rows[0])]
    body = []
    for r in rows[1:]:
        if [c.strip().lower() for c in r] == [h.lower() for h in head]:
            continue  # a header repeated mid-file
        body.append({h: (r[i].strip() if i < len(r) else "") for i, h in enumerate(head)})
    return head, body


ID_COLUMN = re.compile(r"(^|\b)(id|no|nr|num|number|zip|postcode|postal|phone|year|code|ref|sku)(\b|$)|#", re.I)


def summarize_csv(path, top=5):
    """Exact totals for each number column and the biggest groups for the first text column; nothing sampled."""
    head, rows = read_csv(path)
    nums, texts = {}, []
    for h in head:
        vals = [number(r[h]) for r in rows]
        filled = [r[h] for r in rows if r[h]]
        good = [v for v in vals if v is not None]
        if filled and len(good) >= 0.8 * len(filled) and ID_COLUMN.search(h):
            continue  # an order number or ID: adding them up means nothing
        if filled and len(good) >= 0.8 * len(filled):
            nums[h] = {"total": sum(good, Decimal(0)), "count": len(good), "blank_or_bad": len(rows) - len(good)}
        elif filled:
            texts.append(h)
    group = None
    CATEGORY = re.compile(r"region|categor|type|kind|state|country|city|department|dept|team|product|segment|channel|status|store|area", re.I)
    texts = sorted(texts, key=lambda h: not CATEGORY.search(h))
    key = next((h for h in texts if 1 < len({r[h].strip().lower() for r in rows if r[h]}) <= max(2, len(rows) // 3)), None)
    if key and nums:
        col = next(iter(nums))
        g = {}
        for r in rows:
            v = number(r[col])
            if v is not None:
                k = r[key].strip() or "(blank)"
                k = next((x for x in g if x.lower() == k.lower()), k)
                g[k] = g.get(k, Decimal(0)) + v
        group = {"by": key, "of": col, "top": sorted(g.items(), key=lambda kv: -kv[1])[:top]}
    return {"file": os.path.basename(path), "rows": len(rows), "columns": head, "numbers": nums, "group": group}


# ---------------- questions about a spreadsheet ----------------

MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october",
          "november", "december"]


def _sing(w):
    return w[:-1] if len(w) > 3 and w.endswith("s") and not w.endswith("ss") else w


def answer_csv(path, question):
    """Plain questions over one table, exactly: 'how much did I sell' (a total), 'total cake sales' (a total over the
    rows naming cake), 'more cake or bread?' (two totals compared), 'in November' / 'last month' (a month filter on
    the date column; 'last month' is the latest month in the file). Returns the sentence and the numbers behind it."""
    head, rows = read_csv(path)
    q = question.lower()
    qw = {_sing(w) for w in re.findall(r"[a-z][a-z'-]+", q)}
    nums = [h for h in head if not ID_COLUMN.search(h) and rows and
            sum(number(r[h]) is not None for r in rows) >= 0.8 * max(1, sum(bool(r[h]) for r in rows))]
    if not nums:
        return {"sentence": "I found no number column to add up.", "rows": len(rows)}
    col = next((h for h in nums if re.search(r"amount|total|sales|revenue|price|value|sum|paid|cost", h, re.I)), nums[0])
    date_col = next((h for h in head if re.search(r"date|day|when|month", h, re.I)), None)
    scope = rows
    label = []
    if date_col:
        month = next((i + 1 for i, m in enumerate(MONTHS) if m in q or re.search(rf"\b{m[:3]}\b", q)), None)
        dates = [r[date_col][:7] for r in rows if re.match(r"\d{4}-\d{2}", r[date_col] or "")]
        if month is None and "last month" in q and dates:
            ym = max(dates)
        elif month is not None:
            ym = next((d for d in sorted(set(dates), reverse=True) if int(d[5:7]) == month), None)
        else:
            ym = None
        if ym:
            scope = [r for r in rows if (r[date_col] or "").startswith(ym)]
            label.append(f"{MONTHS[int(ym[5:7]) - 1].title()} {ym[:4]}")
    texts = [h for h in head if h not in nums and h != date_col]
    values = {}
    for h in texts:
        for r in scope:
            v = (r[h] or "").strip()
            if v and _sing(v.lower()) in qw:
                values.setdefault(_sing(v.lower()), (h, v))
    def total(rs):
        return sum((number(r[col]) or Decimal(0) for r in rs), Decimal(0)), len(rs)
    if len(values) >= 2 and re.search(r"\bor\b|\bvs\b|versus|more|less|compare", q):
        parts = []
        for k, (h, v) in list(values.items())[:2]:
            t, n = total([r for r in scope if _sing((r[h] or "").strip().lower()) == k])
            parts.append((v, t, n))
        (a, ta, na), (b, tb, nb) = parts
        win = a if ta >= tb else b
        sentence = (f"{a} {ta:,.2f} ({na} rows) vs {b} {tb:,.2f} ({nb} rows)" + (f" in {label[0]}" if label else "")
                    + f": {win} is more by {abs(ta - tb):,.2f}.")
        return {"sentence": sentence, "totals": {a: str(ta), b: str(tb)}, "column": col}
    for k, (h, v) in values.items():
        scope = [r for r in scope if _sing((r[h] or "").strip().lower()) == k]
        label.insert(0, v)
    t, n = total(scope)
    # name the filter and how many rows it kept, so the answer shows what it added up
    sentence = (f"{', '.join(label)}: {n} of {len(rows)} rows, total {col} {t:,.2f}." if label
                else f"Total {col}: {t:,.2f} over {n} row{'s' if n != 1 else ''}.")
    return {"sentence": sentence, "total": str(t), "rows": n, "column": col}
