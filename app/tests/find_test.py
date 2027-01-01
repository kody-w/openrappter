#!/usr/bin/env python3
"""Find (agents/find_agent.py): the right file first, its words as they stand, and what is private stays closed. No AI, made-up files, a home of its own."""
import json, os, sys, tempfile, types, zipfile
H = tempfile.mkdtemp(prefix="find-"); os.environ.update(HOME=H, USERPROFILE=H, OPENRAPPTER_HOME=H + "/.openrappter"); os.environ.pop("OPENRAPPTER_BIN", None)
R = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
b = types.ModuleType("basic_agent"); b.BasicAgent = type("BasicAgent", (), {"__init__": lambda s, name=None, metadata=None: None}); sys.modules["basic_agent"] = b
sys.path.insert(0, os.path.join(R, "agents")); import find_agent as f
real_index, f.by_index = f.by_index, lambda words: {}                                       # the Mac's own index knows nothing of a folder made just now
def put(n, s):
    p = os.path.join(H, n); os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8") as o: o.write(s)
def find(*w, **k): v = json.loads(f.FindAgent().perform(list(w), **k)); return v, [x["file"] for x in v.get("found", [])]

put("Documents/Clients/Hagen contract.txt", "Contract with Hagen\nNotice period: 6 weeks\n")
put("Documents/shopping.txt", "milk, notice board\n")
put("Documents/long.txt", "Minutes\n" + "nothing here\n" * 900 + "The boiler was mended by Ostrom in May.\n" + "nothing here\n" * 900)
for n in ("Documents/Hagen password.txt", "Documents/.cache/Hagen.txt", "Documents/node_modules/Hagen.txt", "Pictures/Hagen.txt", "Documents/id_rsa"): put(n, "Hagen notice")
with zipfile.ZipFile(os.path.join(H, "Documents/offer.docx"), "w") as z: z.writestr("word/document.xml", "<w:p><w:t>Offer for Lind &amp; Sons</w:t></w:p>")

v, names = find("Hagen", "notice"); assert names == ["Hagen contract.txt", "shopping.txt"], names
assert "Notice period: 6 weeks" in v["found"][0]["words"] and v["found"][0]["has"] == ["hagen", "notice"]
v, names = find("Ostrom"); assert names == ["long.txt"] and "mended by Ostrom in May" in v["found"][0]["words"] and len(v["found"][0]["words"]) < 700, v
v, names = find("Lind"); assert names == ["offer.docx"] and "Lind & Sons" in v["found"][0]["words"], v
v, names = find("Zanzibar"); assert not names and v["status"] == "success" and "say plainly where you looked" in v["message"]
assert find()[0]["status"] == "error"
# "anything I have to sort before new year" : the AI looked for fifteen words, "to do" was the fourteenth, and the to-do list was never found.
put("Desktop/to do.txt", "- order new blades\n"); many = ["deadline", "expires", "renew", "cancel", "31 December", "Dec 31", "2026-12-31", "12/31", "year end", "unpaid", "overdue", "invoice", "due", "to do", "todo"]
v, names = find(*many); assert names == ["to do.txt"] and "not_looked_for" not in v, v
v, names = find(*["zz%d" % n for n in range(40)], "blades"); assert not names and v["not_looked_for"] == ["blades"], v
# A link leads out of the named places, and the whole home is no named place.
if hasattr(os, "symlink") and os.name != "nt":
    put("Private/diary.txt", "Quokka at the lake"); put(".ssh/id_x", "Quokka")
    for n, to in (("holiday.txt", "Private/diary.txt"), ("notes2.txt", ".ssh/id_x"), ("more", "Private")): os.symlink(os.path.join(H, to), os.path.join(H, "Documents", n))
    os.symlink(H, os.path.join(H, "Dropbox")); os.symlink(os.path.join(H, ".ssh"), os.path.join(H, "OneDrive")); assert find("Quokka")[1] == [] and [os.path.basename(p) for p in f.places()] == ["Documents", "Desktop"]
    os.remove(os.path.join(H, "Dropbox")); os.makedirs(os.path.join(H, "Library/CloudStorage/Dropbox")); os.symlink(os.path.join(H, "Library/CloudStorage/Dropbox"), os.path.join(H, "Dropbox"))
    put("Library/CloudStorage/Dropbox/far.txt", "Quokka tour"); assert find("Quokka")[1] == ["far.txt"], "a cloud folder that is a link itself"
    os.mkfifo(os.path.join(H, "Documents/pipe.txt"))
# What speaks of passwords, keys and logins in its name stays closed, a folder too, however the name is written.
import unicodedata
for n in ("keys.txt", "api key.txt", "apikey.json", "ssh-keys.md", "Kennwort.txt", "Kennw\u00f6rter.txt", "Contrase\u00f1as.txt", "Mot de passe.txt", "Zugangsdaten.txt", "Schl\u00fcssel.txt", "credentials.json", "service-account.json",
          "tokens.csv", "Logins.csv", "PIN codes.txt", "2FA backup codes.txt", "Passwords/list.txt", "My Keys/a.txt", unicodedata.normalize("NFD", "Schl\u00fcssel 2.txt")): put("Documents/" + n, "Wombat")
for n in ("passkeys.txt", "pincode.txt", "Logindaten.txt", "Pass words.txt", "pw.txt", "MyKeys.txt", "WifiKey.txt", "AuthKey.txt", "GoogleLogin.txt", "APIKey.txt", "KeePass export.csv", "bitwarden_export.json", "seed words.txt", "server.key"): put("Documents/" + n, "Wombat")
v = find("Wombat")[0]; assert not v["found"] and v["stayed_closed"] >= 30 and "stayed closed because" in v["message"], v
for n in ("Passw\u00f6rter.txt", "PASSW\u00d6RTER.docx", "Meine Passw\u00f6rter.xlsx", "Passwoerter.txt", "Pa\u00dfw\u00f6rter.txt", "Passw\u00f6rter", "Passwort.txt", "My Password list.txt", "Logins2026.csv", "keys2.txt", "secrets2.txt", "pw2.txt", "tokens2.csv",
          "2fa.txt", "AWS keys.txt", "openai key.txt", "keys-backup.txt", "bank pin.txt", "PIN Visa.txt", "1Password.csv"):
    assert f.private(n) and f.private(unicodedata.normalize("NFD", n)), n
# Everyday names that only hold such a word are open.
fine = ("Key figures 2026.txt", "Key points.md", "Answer key.txt", "Piano keys.txt", "Secretary minutes.txt", "Recovery plan knee.txt", "Passworth Ltd.txt", "Rosenhaus invoice.txt", "Eisenhauer contract.txt", "Enclave.txt", "Palabras clave.txt",
        "Schl\u00fcssel\u00fcbergabe Wohnung.txt", "Umlageschl\u00fcssel 2026.txt", "OTP Bank statement.txt", "MFA thesis.txt", "Pin board.txt", "log in the forest.txt", "Key Accounts/Hagen.txt", "Passport.txt", "Passage.txt", "Compass codes.txt", "Trespass keys.txt", "Customer Service Accounts 2026.txt", "Pinned notes.txt", "Turkeys 2.txt")
assert not [n for n in fine if f.private(os.path.basename(n)) or f.private(n.split("/")[0])], [n for n in fine if f.private(os.path.basename(n))]
assert not f.private("Talk.key", 400000) and f.private("server.key", 1700)
put("Documents/Key Accounts/Numbat.txt", "Numbat notice 6 weeks"); assert find("Numbat", "notice")[1][0] == "Numbat.txt"
put("Documents/harmless.txt", "Wombat\n-----BEGIN OPENSSH " + "PRIVATE KEY-----\nx"); put("Documents/keynote.txt", "Wombat talk"); put("Documents/monkeys.txt", "Wombat zoo"); assert sorted(find("Wombat")[1]) == ["keynote.txt", "monkeys.txt"], find("Wombat")[1]
# One broken or odd file stops nothing.
with open(os.path.join(H, "Documents/offer.docx"), "rb") as o: b = bytearray(o.read())
import time as clock; i = b.index(b"word/document.xml") + 17
with zipfile.ZipFile(os.path.join(H, "Documents/big.docx"), "w", zipfile.ZIP_DEFLATED) as z: z.writestr("word/document.xml", "<" * (3 << 20))
with zipfile.ZipFile(os.path.join(H, "Documents/bomb.docx"), "w", zipfile.ZIP_DEFLATED) as z: z.writestr("word/document.xml", b"\0" * (60 << 20))
with zipfile.ZipFile(os.path.join(H, "Documents/hurt.docx"), "w", zipfile.ZIP_DEFLATED) as z: z.writestr("word/document.xml", "Platypus " * 999)
with open(os.path.join(H, "Documents/hurt.docx"), "r+b") as o: o.seek(50); o.write(b"\xff" * 20)
put("Documents/a.html", "<" * (3 << 20)); put("Documents/b.html", "<script " * (3 << 17)); put("Documents/c.html", "<p>Platypus &amp; co</p><script>Echidna</script><STYLE>Echidna</style> end"); put("Documents/d.txt", "Platypus here")
t = clock.time(); v, names = find("Platypus"); assert sorted(names) == ["c.html", "d.txt"] and clock.time() - t < 6, (clock.time() - t, names)
assert "Platypus & co" in json.dumps(v) and "Echidna" not in json.dumps(v) and "not_all" not in v, v
for n in ("a.html", "b.html", "big.docx", "bomb.docx", "hurt.docx"): os.remove(os.path.join(H, "Documents", n))
with zipfile.ZipFile(os.path.join(H, "Documents/styles.odt"), "w") as z: z.writestr("content.xml", '<office:x><style:style style:name="ce1" style:parent-style-name="Default"/><text:p>Bilby 6 weeks</text:p></office:x>')
put("Documents/open.html", "<p>Bilby one</p><script>never ended"); put("Documents/many.html", "Bilby &#" + "9" * (3 << 20)); t = clock.time(); assert sorted(find("Bilby")[1]) == ["many.html", "open.html", "styles.odt"] and clock.time() - t < 6
for n in ("styles.odt", "open.html", "many.html"): os.remove(os.path.join(H, "Documents", n))
if hasattr(os, "symlink") and sys.platform == "darwin":
    os.remove(os.path.join(H, "Dropbox"))
    for to in (H.upper(), "/System/Volumes/Data" + os.path.realpath(H), "/System/Volumes/Data", "/"): os.symlink(to, os.path.join(H, "Dropbox")); assert "Dropbox" not in [os.path.basename(p) for p in f.places()], to; os.remove(os.path.join(H, "Dropbox"))
# The Mac's index is busy and says nothing: the files are read all the same, and soon.
import subprocess, time; was, plat = subprocess.run, sys.platform
def silent(*a, timeout=60, **k): time.sleep(timeout); raise subprocess.TimeoutExpired("mdfind", timeout)
f.by_index, f.SECS, subprocess.run, sys.platform = real_index, 2, silent, "darwin"; t = time.time()
v, names = find(*many, "Hagen"); subprocess.run, sys.platform = was, plat
assert time.time() - t < 3 and "to do.txt" in names and "order new blades" in json.dumps(v), (time.time() - t, v)
# A folder that doesn't answer: the others are read, and it is named.
f.by_index, real_walk = lambda words: {}, os.walk
def stuck(root, **k):
    if root.endswith("Desktop"): time.sleep(6)
    return real_walk(root, **k)
os.walk, t = stuck, time.time(); v, names = find("Hagen", "blades"); os.walk = real_walk
assert time.time() - t < 3 and names == ["Hagen contract.txt"] and [os.path.basename(x) for x in v["not_opened"]] == ["Desktop"], (time.time() - t, v)
print("ok")
