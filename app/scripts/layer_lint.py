#!/usr/bin/env python3
"""Layer lint (LAYERS.md rule 1): OpenRappter reaches the layers below only through their published interfaces.

A. No Brainstem path or port outside the one client module (src/brainstem.rs) in OpenRappter's Rust source.
B. No patching the Brainstem: nothing in the repo writes into the Brainstem's own files (only its agents/ folder and
   the kept data, both through src/brainstem.rs), and no patch file targets it.
C. No reaching into RarKeeper's state: only src/keeper.rs names the keeper program, and nothing reads ~/.rar-keeper.

Exit 0 clean, 1 with one line per finding.
"""
import os, pathlib, re, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
CLIENT = {"src/brainstem.rs"}
KEEPER = {"src/keeper.rs"}

BRAINSTEM_PATHS = [r"rapp_brainstem", r"\.brainstem[/\"]", r"\.brainstem_data", r'join\("kernel"\)', r'"kernel/', r"\b7071\b", r"\b18790\b"]
KEEPER_STATE = [r"\.rar-keeper[/\"]", r"rar-keeper/needs\.json", r'"needs\.json"']
WRITES = re.compile(r"(fs::write|File::create|OpenOptions|sed -i|>\s*\S*brainstem\.py|cp .*brainstem\.py|git apply|patch -p)")


def code_lines(path):
    """Rust source lines with // comments and doc comments removed (strings kept)."""
    for n, line in enumerate(path.read_text(errors="replace").splitlines(), 1):
        s = line.strip()
        if s.startswith("//"):
            continue
        # cut a trailing // comment that is not inside a string
        out, in_str, i = [], False, 0
        while i < len(line):
            c = line[i]
            if c == '"' and (i == 0 or line[i - 1] != "\\"):
                in_str = not in_str
            if not in_str and line.startswith("//", i):
                break
            out.append(c)
            i += 1
        yield n, "".join(out)


SKIP_DIRS = {"target", ".git", "vendor", "node_modules"}


def _files(root):
    """Every file under root, never entering build output (other runs create and delete files there meanwhile)."""
    for d, dirs, files in os.walk(root):
        dirs[:] = [x for x in dirs if x not in SKIP_DIRS]
        for name in files:
            yield pathlib.Path(d) / name


def check(root=ROOT):
    found = []
    src = root / "src"
    for f in sorted(src.rglob("*.rs")):
        rel = f.relative_to(root).as_posix()
        for n, line in code_lines(f):
            if rel not in CLIENT:
                for pat in BRAINSTEM_PATHS:
                    if re.search(pat, line):
                        found.append(f"{rel}:{n}: Brainstem path or port outside src/brainstem.rs ({pat}): {line.strip()[:120]}")
            if rel not in KEEPER:
                for pat in KEEPER_STATE:
                    if re.search(pat, line):
                        found.append(f"{rel}:{n}: reaches into the keeper's own state ({pat}); use src/keeper.rs")
                if re.search(r'"rar-keeper"', line):
                    found.append(f"{rel}:{n}: names the keeper program outside src/keeper.rs")
    # B: nothing patches the Brainstem.
    for f in sorted(_files(root)):
        rel = f.relative_to(root).as_posix()
        if f.suffix in (".patch", ".diff") and "rapp_brainstem" in f.read_text(errors="replace"):
            found.append(f"{rel}: a patch file that targets the Brainstem")
        if f.suffix in (".rs", ".py", ".sh", ".ps1") and rel not in CLIENT and not rel.startswith("tests/") and rel != "scripts/layer_lint.py":
            for n, line in enumerate(f.read_text(errors="replace").splitlines(), 1):
                if ("brainstem.py" in line or "rapp_brainstem/" in line) and WRITES.search(line) and "agents" not in line:
                    found.append(f"{rel}:{n}: writes into the Brainstem's own files: {line.strip()[:120]}")
    return found


if __name__ == "__main__":
    root = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT
    bad = check(root)
    for b in bad:
        print(b)
    print(f"layer lint: {'clean' if not bad else str(len(bad)) + ' finding(s)'}")
    sys.exit(1 if bad else 0)
