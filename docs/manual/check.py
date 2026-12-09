#!/usr/bin/env python3
"""Check the training manual: every task is a click-through (steps with exactly one hotspot each, then a "You see"
frame), step text never sends people to Terminal, sentences are short, and no forbidden words appear."""
import json, re, sys
from html.parser import HTMLParser
from pathlib import Path

PAGE = Path(__file__).with_name("index.html")
MAX_WORDS = 30
FORBIDDEN = ["contractor", "synapse", "premium", "paid", "unlock", "private repo", "keeper"]
NO_COMMANDS = [r"\bterminal\b", r"\bcommand line\b", r"--[a-z]", r"\bopenrappter\s+--", r"\btype (a|the) command\b", r"\bcd\b", r"\./"]
CREDIT = "Made by AI agents for RapterBox LLC, on behalf of K. Wildfeuer"


class Static(HTMLParser):
    """Visible text outside scripts, by block, and the footer."""
    def __init__(self):
        super().__init__(); self.texts, self.footer, self.buf, self.skip, self.in_footer = [], "", "", 0, False
    def handle_starttag(self, tag, a):
        if tag in ("script", "style"): self.skip += 1
        if tag == "footer": self.in_footer = True
        if tag in ("p", "li", "td", "dd", "dt"): self.buf = ""
    def handle_endtag(self, tag):
        if tag in ("script", "style"): self.skip -= 1
        if tag == "footer": self.in_footer = False
        if tag in ("p", "li", "td", "dd", "dt") and self.buf.strip() and not self.in_footer: self.texts.append(self.buf.strip())
    def handle_data(self, d):
        if self.skip: return
        if self.in_footer: self.footer += d
        self.buf += d


def sentences(t):
    return [s for s in re.split(r"(?<=[.!?])\s+(?=[A-Z\"])", t) if s.strip()]


def main():
    html = PAGE.read_text()
    m = re.search(r'<script type="application/json" id="tasks">(.*?)</script>', html, re.S)
    tasks = json.loads(m.group(1))
    page = Static(); page.feed(html)
    errors, counts, longest, steps = [], [], (0, ""), 0
    texts = list(page.texts)
    for t in tasks:
        if not t.get("steps"): errors.append(f"{t['id']}: no steps")
        for i, s in enumerate(t.get("steps", []), 1):
            steps += 1
            hot = s.get("hot")
            if not isinstance(hot, str) or not hot: errors.append(f"{t['id']} step {i}: needs exactly one hotspot")
            if f'data-h="{hot}"' not in html and f"data-h=\"${{" not in html: errors.append(f"{t['id']} step {i}: hotspot {hot} is not drawn")
            low = s["text"].lower()
            for pat in NO_COMMANDS:
                if re.search(pat, low): errors.append(f"{t['id']} step {i}: sends people to a command: {s['text']}")
            if re.search(r"\bAI\b", s["text"]): errors.append(f"{t['id']} step {i}: 'AI' in step text")
            texts.append(s["text"])
        ys = t.get("yousee") or {}
        if not ys.get("text") or not ys.get("scene"): errors.append(f"{t['id']}: no 'You see' frame")
        texts += [t["title"], t["goal"], t["before"], ys.get("text", ""), t.get("caution", "")]
    for t in filter(None, texts):
        for w in FORBIDDEN:
            if re.search(rf"\b{re.escape(w)}\b", t.lower()): errors.append(f"forbidden word '{w}': {t}")
        if re.search(r"\bAI\b", t): errors.append(f"'AI' in text: {t}")
        for s in sentences(t):
            n = len(s.split()); counts.append(n)
            if n > longest[0]: longest = (n, s)
            if n > MAX_WORDS: errors.append(f"{n} words: {s}")
    if page.footer.strip() != CREDIT: errors.append(f"credit line wrong: {page.footer.strip()!r}")
    if "contractor" in html.lower(): errors.append("'contractor' appears in the page")
    if re.search(r"(src|href)=\"https?:", html) or "@import" in html or "url(http" in html: errors.append("the page loads something from outside")
    avg = sum(counts) / len(counts)
    print(f"tasks: {len(tasks)}  steps: {steps}  sentences: {len(counts)}  average words: {avg:.1f}  longest: {longest[0]} ({longest[1]!r})")
    for e in errors: print("FAIL", e)
    print("PASS" if not errors else f"{len(errors)} problem(s)")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
