#!/usr/bin/env python3
"""Check the training manual: short sentences, no forbidden words, every task has steps and a "You see" line."""
import re, sys
from html.parser import HTMLParser
from pathlib import Path

PAGE = Path(__file__).with_name("index.html")
MAX_WORDS = 30
FORBIDDEN = ["contractor", "synapse", "premium", "paid", "unlock", "private repo", "keeper"]


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.stack, self.texts, self.tasks, self.footer = [], [], [], ""
        self.buf, self.in_footer = "", False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "footer": self.in_footer = True
        if tag == "div" and "task" in (a.get("class") or "").split():
            self.tasks.append({"id": a.get("id"), "steps": 0, "yousee": False})
        if self.tasks and tag == "li" and self.stack and self.stack[-1] == "ol": self.tasks[-1]["steps"] += 1
        if self.tasks and tag == "p" and "yousee" in (a.get("class") or ""): self.tasks[-1]["yousee"] = True
        if tag in ("p", "li", "td", "dd", "h3"): self.buf = ""
        self.stack.append(tag)

    def handle_endtag(self, tag):
        if tag in ("p", "li", "td", "dd", "h3") and self.buf.strip():
            (self.texts if not self.in_footer else []).append((tag, self.buf.strip()))
        if tag == "footer": self.in_footer = False
        while self.stack and self.stack.pop() != tag: pass

    def handle_data(self, d):
        if self.in_footer: self.footer += d
        self.buf += d


def sentences(t):
    return [s for s in re.split(r"(?<=[.!?])\s+(?=[A-Z\"])", t) if s.strip()]


def main():
    p = Page(); p.feed(PAGE.read_text())
    errors, counts, longest = [], [], (0, "")
    for tag, t in p.texts:
        low = t.lower()
        for w in FORBIDDEN:
            if re.search(rf"\b{re.escape(w)}\b", low): errors.append(f"forbidden word '{w}': {t}")
        if re.search(r"\bAI\b", t): errors.append(f"'AI' in text: {t}")
        for s in sentences(t):
            n = len(s.split()); counts.append(n)
            if n > longest[0]: longest = (n, s)
            if n > MAX_WORDS: errors.append(f"{n} words: {s}")
    for task in p.tasks:
        if task["steps"] == 0: errors.append(f"task {task['id']} has no steps")
        if not task["yousee"]: errors.append(f"task {task['id']} has no 'You see' line")
    if p.footer.strip() != "Made by AI agents for RapterBox LLC, on behalf of K. Wildfeuer":
        errors.append(f"credit line wrong: {p.footer.strip()!r}")
    if "contractor" in PAGE.read_text().lower(): errors.append("'contractor' appears in the page")
    avg = sum(counts) / len(counts)
    print(f"tasks: {len(p.tasks)}  sentences: {len(counts)}  average words: {avg:.1f}  longest: {longest[0]} ({longest[1]!r})")
    for e in errors: print("FAIL", e)
    print("PASS" if not errors else f"{len(errors)} problem(s)")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
