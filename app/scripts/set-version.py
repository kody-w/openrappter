#!/usr/bin/env python3
"""Give the app the number of the package: one product has one number.   scripts/set-version.py [X.Y.Z]"""
import json, pathlib, re, sys

app = pathlib.Path(__file__).resolve().parent.parent
version = sys.argv[1] if len(sys.argv) > 1 else json.loads((app.parent / "typescript" / "package.json").read_text())["version"]
assert re.fullmatch(r"\d+\.\d+\.\d+(-[\w.]+)?", version), version
for name, pattern in (("Cargo.toml", r'(?m)\A((?:(?!^version = ).*\n)*version = ")[^"]+'), ("Cargo.lock", r'(name = "openrappter"\nversion = ")[^"]+')):
    file = app / name
    text, n = re.subn(pattern, lambda m: m.group(1) + version, file.read_text(encoding="utf-8"), count=1)
    assert n == 1, name
    file.write_bytes(text.encode("utf-8"))  # Python 3.9 of macOS knows no newline= here
print(version)
