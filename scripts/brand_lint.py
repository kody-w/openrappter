#!/usr/bin/env python3
"""Brand lint (brand/FAMILY.md, brand/BRAND.md). Fails the build on user-facing text or code that would rebrand or
restyle a layer below (RAPP, Brainstem, RarKeeper), put the rappter's personality into the Brainstem, or drop the
family saying from the places it must come first.

Checked: string literals in src/**/*.rs, ui/*.html, README.md, brand/*.md, rappter/, install.sh, install.ps1,
contracts/*.json. Exit 0 clean, 1 with one line per finding.
"""
import pathlib, re, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SAYING = "Your AI lives on."

# Names are written one way (FAMILY.md §2, each product's BRAND.md).
MISNAMES = [r"\bBrainStem\b", r"\bBrain Stem\b", r"\bbrain-stem\b", r"\bRAR Keeper\b", r"\bRarkeeper\b", r"\bRK\b(?= (?:says|keeps|files))",
            r"\bOpen Rappter\b", r"\bOpenrappter\b", r"\bRapp\b(?! Store)"]
# OpenRappter never claims, renames or restyles the person's Brainstem (FAMILY.md §4: credit it, never restyle it).
REBRAND = [r"OpenRappter(?:'s)? Brainstem", r"Brainstem by OpenRappter", r"OpenRappter (?:kernel|engine)\b",
           r"\b(?:my|its|the creature's|creature's) own Brainstem\b", r"\bpowered by OpenRappter\b"]
# Code that would restyle the Brainstem's own pages or put a personality into it.
RESTYLE_CODE = [r'join\("index\.html"\)', r'join\("static"\)', r"\.css\"\)", r'"soul\.md"']
RESTYLE_ALLOWED = {"src/rappter.rs"}  # the rappter's own soul file lives in OpenRappter's home


def literals(text):
    """String literals in Rust source (comments skipped)."""
    for n, line in enumerate(text.splitlines(), 1):
        code = line.split("//")[0] if not line.strip().startswith("//") else ""
        for m in re.finditer(r'"((?:[^"\\]|\\.)*)"', code):
            yield n, m.group(1)


def user_text(root):
    for f in sorted((root / "src").rglob("*.rs")):
        for n, s in literals(f.read_text(errors="replace")):
            yield f.relative_to(root).as_posix(), n, s
    globs = ["ui/*.html", "README.md", "brand/*.md", "rappter/**/*", "install.sh", "install.ps1", "contracts/*.json"]
    for g in globs:
        for f in sorted(root.glob(g)):
            if f.is_file():
                for n, line in enumerate(f.read_text(errors="replace").splitlines(), 1):
                    yield f.relative_to(root).as_posix(), n, line


def check(root=ROOT):
    found = []
    for rel, n, s in user_text(root):
        if rel in ("brand/FAMILY.md",) or s.lstrip().startswith("- **Never:**"):
            continue  # the rules themselves quote the wrong forms on purpose
        for pat in MISNAMES + REBRAND:
            if re.search(pat, s):
                found.append(f"{rel}:{n}: {pat!r} in {s.strip()[:100]!r}")
    for f in sorted((root / "src").rglob("*.rs")):
        rel = f.relative_to(root).as_posix()
        if rel in RESTYLE_ALLOWED:
            continue
        for n, line in enumerate(f.read_text(errors="replace").splitlines(), 1):
            # Only the Brainstem's own folder is protected here (OpenRappter's own rooms may have souls of their own).
            if line.strip().startswith("//") or (rel != "src/brainstem.rs" and "brainstem::" not in line):
                continue
            # The kernel copy takes the Brainstem's files unchanged; that one line says so.
            if rel == "src/brainstem.rs" and line.rstrip().endswith("// brand-lint: copied byte for byte"):
                continue
            for pat in RESTYLE_CODE:
                if re.search(pat, line):
                    found.append(f"{rel}:{n}: would restyle the Brainstem or put a personality into it ({pat})")
    # The saying comes first where people meet the product.
    readme = (root / "README.md").read_text(errors="replace").splitlines()
    first = next((l for l in readme if l.strip() and not l.startswith("<!--")), "")
    if SAYING not in first and SAYING not in "\n".join(readme[:3]):
        found.append(f"README.md: the top line must carry the family saying ({SAYING!r})")
    for f in ("brand/BRAND.md", "brand/STACK.md"):
        p = root / f
        if p.exists() and SAYING not in "\n".join(p.read_text().splitlines()[:4]):
            found.append(f"{f}: the family saying must come first")
    for f in ("install.sh", "install.ps1"):
        p = root / f
        if p.exists() and SAYING not in p.read_text():
            found.append(f"{f}: the final message must carry the family saying")
    return found


if __name__ == "__main__":
    bad = check(pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT)
    for b in bad:
        print(b)
    print(f"brand lint: {'clean' if not bad else str(len(bad)) + ' finding(s)'}")
    sys.exit(1 if bad else 0)
