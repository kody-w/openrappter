"""Read one SwiftData snapshot. Never open Wingman's store for writing."""
import json
from pathlib import Path
import sqlite3
import sys

db = sqlite3.connect(Path(sys.argv[1]).resolve().as_uri() + "?mode=ro", uri=True)
db.execute("PRAGMA trusted_schema=OFF")
db.execute("BEGIN")
bots = []
for pk, uid, name, brain in db.execute("SELECT Z_PK, ZUUID, ZNAME, ZBRAINRAW FROM ZBOT"):
    provider = {"brainstem": "Brainstem", "grok": "Grok"}.get(brain.lower(), "Unavailable: " + brain)
    turns = []
    for author, text, at in db.execute(
        "SELECT ZAUTHORRAW, ZTEXT, ZCREATEDAT FROM ZMESSAGE WHERE ZBOT=? ORDER BY ZCREATEDAT,Z_PK", (pk,)
    ):
        turns.append({"role": {"me": "user", "bot": "assistant"}[author],
                      "content": text, "timestamp": str(at)})
    bots.append({"uuid": uid.hex() if isinstance(uid, bytes) else str(uid),
                 "title": name, "provider": provider, "session_id": "", "turns": turns})
print(json.dumps(bots))
