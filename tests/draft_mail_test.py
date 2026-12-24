"""DraftMail: a whole mail, marked as not sent, with only files that were handed over or made here.
    python3 tests/draft_mail_test.py
"""
import base64, email, email.policy, json, os, sys, tempfile, types
sys.dont_write_bytecode = True
top = os.path.realpath(tempfile.mkdtemp()); os.environ["OPENRAPPTER_HOME"] = top
base = types.ModuleType("basic_agent"); base.BasicAgent = type("BasicAgent", (), {"__init__": lambda self, name=None, metadata=None: None})
sys.modules["basic_agent"] = base
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "agents"))
import draft_mail_agent as D
me = os.path.join(top, "mind", "homes", "me-1"); lies = os.path.join(top, "given", "filled")
os.makedirs(me); os.makedirs(lies); os.chdir(me)
for f, w in ((lies + "/Letter.docx", "L"), (top + "/lease.pdf", "P"), (top + "/rexs.pdf", "R")): open(f, "w").write(w)
json.dump([{"to": "me-1", "path": top + "/lease.pdf"}, {"to": "rex-1", "path": top + "/rexs.pdf"}], open(os.path.join(top, "mind", "given.json"), "w"))
make = lambda **k: json.loads(D.DraftMailAgent().perform(**k))
def mail(name): return email.message_from_bytes(open(os.path.join(lies, name), "rb").read(), policy=email.policy.default)

r = make(to=["Sam Ortiz <sam@example.com>"], cc="ann@example.com; cy@example.com", subject="Re: Friday,\n é?", text="Hi Sam,\n\nFriday is fine.\n\nAda", files=["letter.docx", "lease.pdf"])
assert r["made"] == "Mail Re Friday é.eml", r
m = mail(r["made"]); assert m["X-Unsent"] == "1" and m["To"] == "sam@example.com" and m["Cc"] == "ann@example.com, cy@example.com" and m["Subject"] == "Re: Friday, é?"
assert m.get_body().get_content().replace("\r", "").strip() == "Hi Sam,\n\nFriday is fine.\n\nAda" and [a.get_filename() for a in m.iter_attachments()] == ["Letter.docx", "lease.pdf"]
v = json.loads(base64.b64decode("".join(m["X-OpenRappter-Mail"].split()))); assert v["to"] == ["sam@example.com"] and v["files"] == [os.path.join(lies, "Letter.docx"), top + "/lease.pdf"]
r = make(subject="Hello", text="x"); assert "no address" in r and mail(r["made"])["To"] is None and make(subject="Hello", text="x")["made"] == "Mail Hello 2.eml"
# No header can be slipped in, no address made of two, and no file of anybody else.
r = make(to=["ann@example.com"], subject="S\r\nBcc: max@example.com", text="x"); assert mail(r["made"])["Bcc"] is None
for bad in (dict(to=["Sam"]), dict(to=["ann@example.com\r\nBcc: max@example.com"]), dict(files=["rexs.pdf"]), dict(files=["/etc/hosts"]), dict(files=["Mail Hello.eml"])):
    assert make(**{"subject": "S", "text": "x", **bad})["status"] == "error", bad
assert make(subject="S", text=" ")["status"] == "error"
print("a mail is written and never sent, all right")
