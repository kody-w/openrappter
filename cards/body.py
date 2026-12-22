#!/usr/bin/env python3
"""Pack the whole organism into one file that needs no network: body.tar.xz. The grail frame names its sha256.

  cards/body.py <new empty folder> <out.tar.xz>          (needs git, npm and pip, and the network, once)

It holds each lineage's code at the commit its frame names, the pinned Brainstem, the canon's own text, mainline's built TypeScript, and the
packages they need that run on any machine. Left out, because they are large or made for one kind of machine: old macOS
downloads (.dmg), and the image (sharp) and database (better-sqlite3) packages. Each package keeps its own licence file.
"""
import io
import json
import lzma
import re
import shutil
import subprocess
import sys
import tarfile
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
# Every version is pinned, so that this makes the same bytes on any day. For a new body, move the pins and write a new grail.
WHEELS = ["flask==3.1.3", "flask-cors==6.0.5", "python-dotenv==1.2.4", "werkzeug==3.1.9",
          "jinja2==3.1.6", "itsdangerous==2.2.0", "blinker==1.9.0", "click==8.5.1",
          "requests==2.34.2", "urllib3==2.8.1", "idna==3.22", "certifi==2026.11.20",
          "charset-normalizer==3.5.3"]
CANON = {"kody-w/RAPP": ("3ef5ebac9f34137c3aabffeb227d4dca33930058", [""]),
         "kody-w/rapp-1": ("fac789fb7722fab11938579459a56bd05864245f", [""]),
         "kody-w/RAR": ("56d94b820caababfa2ea0fec0fefc4d49088c95f", ["cards/CARDS.md"])}
SOURCES = {"markupsafe/3.0.4": "src/markupsafe/", "pyyaml/6.0.5": "lib/yaml/"}     # compiled on PyPI; their plain Python works alone
NOT_ANYWHERE = ["@img", "sharp", "better-sqlite3", "@types", ".bin", ".package-lock.json"]


def run(*args, cwd=None):
    return subprocess.run([str(a) for a in args], cwd=cwd, check=True, capture_output=True).stdout


def lineage(name):
    return json.loads((ROOT / "docs" / "lineages" / name / "0.json").read_text(encoding="utf-8"))["payload"]["tip"]


def unpack(data, to):
    with tarfile.open(fileobj=io.BytesIO(data)) as tar:
        tar.extractall(to, filter="data")


def main(work, out):
    body = work / "body"
    body.mkdir(parents=True)
    for name in ("many-minds", "many-machines"):
        unpack(run("git", "archive", lineage(name), "--", ".", ":(exclude)*.dmg", cwd=ROOT), body / name)
    pins = (body / "many-machines" / "install.sh").read_text(encoding="utf-8")
    pin = re.search(r'^BRAINSTEM_COMMIT="([0-9a-f]{40})"', pins, re.M)[1]
    kernel = work / "kernel"
    run("git", "init", "-q", kernel)
    run("git", "fetch", "-q", "--depth", "1", "https://github.com/kody-w/rapp-installer", pin, cwd=kernel)
    unpack(run("git", "archive", "FETCH_HEAD", "rapp_brainstem", cwd=kernel), body)
    (body / "rapp_brainstem").rename(body / "brainstem")

    for repo, (commit, paths) in CANON.items():     # what it is all for, so that a builder with no network can still look it up
        place = work / repo.replace("/", "-")
        run("git", "init", "-q", place)
        run("git", "fetch", "-q", "--depth", "1", f"https://github.com/{repo}", commit, cwd=place)
        listed = [p for p in run("git", "ls-tree", "--name-only", "FETCH_HEAD", *([] if "" in paths else paths), cwd=place).decode().split("\n") if p]
        unpack(run("git", "archive", "FETCH_HEAD", *(p for p in listed if p.endswith((".md", ".py"))), cwd=place), body / "canon" / repo.split("/")[1])

    packages = body / "packages"
    run(sys.executable, "-m", "pip", "download", "-q", "--no-deps", "--only-binary=:all:", "--platform", "any", "--abi", "none",
        "--implementation", "py", "-d", work / "wheels", *WHEELS)
    for wheel in sorted((work / "wheels").glob("*.whl")):
        zipfile.ZipFile(wheel).extractall(packages)
    for name, inside in SOURCES.items():
        with urllib.request.urlopen(f"https://pypi.org/pypi/{name}/json") as r:
            url = next(u["url"] for u in json.load(r)["urls"] if u["packagetype"] == "sdist")
        with urllib.request.urlopen(url) as r, tarfile.open(fileobj=io.BytesIO(r.read())) as tar:
            for member in tar.getmembers():
                path = member.name.split("/", 1)[-1]
                licence = path.upper().startswith("LICENSE")
                if member.isfile() and (licence or path.startswith(inside)) and not path.endswith((".c", ".pyx", ".pyi")):
                    place = packages / inside.rstrip("/").rsplit("/", 1)[-1] / (path if licence else path[len(inside):])
                    place.parent.mkdir(parents=True, exist_ok=True)
                    place.write_bytes(tar.extractfile(member).read())

    build = work / "build"
    shutil.copytree(body / "many-machines", build)
    run("npm", "ci", "--no-audit", "--no-fund", cwd=build / "typescript")
    run("npm", "run", "build", cwd=build / "typescript")
    run("npm", "prune", "--omit=dev", "--no-audit", "--no-fund", cwd=build / "typescript")
    for name in ("dist", "node_modules"):
        shutil.copytree(build / "typescript" / name, body / "many-machines" / "typescript" / name, symlinks=False,
                        ignore=lambda d, names: [n for n in names if n in NOT_ANYWHERE or n.endswith((".map", ".node"))
                                                 or ".test." in n or n in ("__tests__", "__mocks__")])

    with lzma.open(out, "wb", preset=9 | lzma.PRESET_EXTREME) as xz, tarfile.open(fileobj=xz, mode="w", format=tarfile.PAX_FORMAT) as tar:
        for path in sorted(p for p in body.rglob("*") if p.is_file() and not p.is_symlink()):
            info = tarfile.TarInfo(path.relative_to(body).as_posix())
            info.size, info.mode = path.stat().st_size, 0o755 if path.stat().st_mode & 0o100 else 0o644
            with path.open("rb") as f:
                tar.addfile(info, f)
    print(f"{out}: {out.stat().st_size} bytes")


if __name__ == "__main__":
    main(Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve())
