#!/usr/bin/env python3
"""Make the self-building card: the newest `body.grail` frame of the genus, enclosed in a RAR card (RAR's CARDS.md, version 2).

  cards/build.py <checkout of kody-w/RAR> <body.tar.xz> [YYYY-MM-DD]

RAR's own code makes and checks the card. The same frame, body, agent, face and day make the same bytes.
"""
import hashlib
import importlib.util
import json
import sys
from pathlib import Path

here = Path(__file__).resolve().parent
rar = Path(sys.argv[1]).resolve()
spec = importlib.util.spec_from_file_location("rar_card", rar / "cards" / "rar_card.py")
cards = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cards)

genus = sorted((here.parent / "docs" / "lineages" / "genus").glob("*.json"), key=lambda p: int(p.stem))
frame = [p.read_text(encoding="utf-8") for p in genus if json.loads(p.read_text(encoding="utf-8"))["kind"] == "body.grail"][-1]
if "'''" in frame:
    raise SystemExit("the frame holds ''' and cannot sit in the agent as it is")
source = (here / "self_building_agent.py").read_text(encoding="utf-8")
if source.count("@@FRAME@@") != 1:
    raise SystemExit("the agent has no single place for the frame")
sys.path.insert(0, str(rar))
from tools.stamp_ticket import stamp_source  # noqa: E402  RAR's own loading header, so that card and catalog hold the same bytes
agent = stamp_source(source.replace("@@FRAME@@", frame.strip()).encode("utf-8"),
                     {"name": "@kody-w/self_building_agent", "_file": "agents/@kody-w/self_building_agent.py"})
files = {"self_building_agent.py": agent,
         "frame.json": frame.encode("utf-8"), "face.json": (here / "face.json").read_bytes()}
body, named = Path(sys.argv[2]).read_bytes(), json.loads(frame)["payload"]["body"]
if hashlib.sha256(body).hexdigest() != named["sha256"]:
    raise SystemExit("that is not the body the frame names")
files[named["file"]] = body
cards.check_face(json.loads(files["face.json"]))
card = cards.mint("Self Building", "Starts self-building from any RAPP frame. Hand it to any AI, or load it into a Brainstem or "
                  "OpenRappter, and say: start self-building from this.", "Kody Wildfeuer", files,
                  made=sys.argv[3] if len(sys.argv) > 3 else json.loads(frame)["utc"][:10])
out = here / "self-building.card.html"
out.write_bytes(cards.cartridge((rar / "cards" / "index.html").read_text(encoding="utf-8"), card, files))
print(f"{out.name}: {out.stat().st_size} bytes\n{card['chant']}")
