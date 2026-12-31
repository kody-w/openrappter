"""OpenRappter's host check for single-file HTML (rapp-html/1, SPEC section 5 "Host duties").

Runs beside the pinned reference reader (vendor/rapp-1). It only reads and writes bytes: nothing a page carries is
run, imported or installed here. One JSON object goes to stdout.

    look <file>                   what the file is: plain | container | app | refused, with what the card needs
    produce <in> <out> <title>    a plain page made an in-place application (one file to keep and pass on)
"""
import base64
import hashlib
import json
import re
import sys
from pathlib import Path

# Isolated Python (-I) leaves this folder off the path; only it is added, and it holds only the pinned tool.
sys.path.insert(0, str(Path(__file__).resolve().parent))
import rapp_html as H  # noqa: E402

TEXT_TYPES = ("text/", "application/json", "application/x-python", "text/x-python", "application/xml")
SHOW_MAX = 256 * 1024           # a carried file shown in the card at most this big
MEDIA_MAX = 2 * 1024 * 1024     # a picture, sound or film shown at most this big


def _file(path, octets):
    media = H.media_type(path)
    out = {"path": path, "media_type": media, "size": len(octets)}
    if (media.startswith(TEXT_TYPES) or path.endswith((".py", ".md", ".txt", ".json", ".agentcard", ".html"))) \
            and len(octets) <= SHOW_MAX:
        out["text"] = octets.decode("utf-8", "replace")
    elif media.startswith(("image/", "audio/", "video/")) and len(octets) <= MEDIA_MAX:
        out["b64"] = base64.b64encode(octets).decode("ascii")
    return out


def look(octets):
    fingerprint = hashlib.sha256(octets).hexdigest()
    has_container = H.MANIFEST_OPEN.encode() in octets or H.INPLACE_BEGIN.encode() in octets
    if not has_container:
        try:
            octets.decode("utf-8")
        except UnicodeDecodeError:
            return {"form": "refused", "why": "the page is not UTF-8", "fingerprint": fingerprint}
        return {"form": "plain", "fingerprint": fingerprint, "page_b64": base64.b64encode(octets).decode("ascii")}
    try:
        manifest, parts = H.read(octets)
        report = H.report(octets)
        app = H.application(octets)
    except H.Refused as exc:
        return {"form": "refused", "why": str(exc), "fingerprint": fingerprint}
    shown = []
    for part, files in zip(manifest["parts"], parts):
        entry = {"kind": part["kind"], "name": part["name"], "skipped": files is None, "files": []}
        if files is not None and part["kind"] != "orientation":
            entry["files"] = [_file(p, files[p]) for p in sorted(files)]
        shown.append(entry)
    out = {"form": "app" if app else "container", "fingerprint": fingerprint, "title": manifest["title"],
           "report": report, "parts": shown}
    if app:
        out.update({"page_b64": base64.b64encode(app["page"]).decode("ascii"), "page_hash": app["hash"],
                    "network": app["network"], "peers": app["peers"], "unused": app["unused"],
                    "undeclared": app["undeclared"], "in_place": app["in_place"], "app_id": app["id"],
                    "app_name": app["name"]})
    return out


def produce(octets, title):
    """Embed a plain page as an in-place application that uses no outside site. Sites it only names are listed
    as unused: in OpenRappter it runs with no network, so it never contacts them."""
    page, _ = H._split(octets)
    text = page.decode("utf-8")
    app_id = "answer_" + hashlib.sha256(page).hexdigest()[:12]
    name = re.sub(r"\s+", " ", title).strip()[:80] or "An answer"
    label = {"schema": H.APPLICATION_SCHEMA, "id": app_id, "name": name, "summary": name, "version": "1.0.0",
             "publisher": "@openrappter", "tags": ["rapplication"], "ui": "ui/index.html"}
    return H.embed(page, label, network=[], peers=False, unused=H.sites(page))


def main(argv):
    if len(argv) == 2 and argv[0] == "look":
        print(json.dumps(look(Path(argv[1]).read_bytes())))
        return 0
    if len(argv) == 4 and argv[0] == "produce":
        try:
            Path(argv[2]).write_bytes(produce(Path(argv[1]).read_bytes(), argv[3]))
        except (H.Refused, UnicodeDecodeError) as exc:
            print(json.dumps({"ok": False, "why": str(exc)}))
            return 1
        print(json.dumps({"ok": True}))
        return 0
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
