import json, os, tempfile, ergonomics as m
a = m.ErgonomicsAgent(); n = 0
def ok(c, msg):
    global n; assert c, msg; n += 1
ok(a.perform("check", text="You've used all your free AI for this month. I'll keep working with limited intelligence until Jan 1st unless you have me set up an on device model of your choice. I can still tell the time, remember things for you, and check your free space.")["ok"], "owner line passes")
ok(not a.perform("check", text="The quota was exceeded and the request was rejected by the server because the premium allowance which was configured for the account had been fully utilized and so nothing more could be done.")["ok"], "long passive line fails")
ok(any("passive" in f for f in a.perform("check", text="The file was saved.")["flags"]), "passive flagged")
ok(any("define" in f for f in a.perform("check", text="Your MCP server is ready.")["flags"]), "undefined term flagged")
ok(not any("define" in f for f in a.perform("check", text="Your MCP server (a helper that adds tools) is ready.")["flags"]), "defined term passes")
ok(any("order" in f for f in a.perform("check", text="1. Open it.\n3. Close it.\n2. Save it.", kind="steps")["flags"]), "steps out of order flagged")
ok(any('"use"' in f for f in a.perform("check", text="Utilize the button.")["flags"]), "simple word suggested")
d = tempfile.mkdtemp(); os.makedirs(os.path.join(d, "needs"))
json.dump({"text": "You're back to full. Your free AI for this month has reset."}, open(os.path.join(d, "needs", "a.json"), "w"))
json.dump({"text": "The request was rejected by the server because the configured premium allowance had been fully utilized for this billing period."}, open(os.path.join(d, "needs", "b.json"), "w"))
s = a.perform("scan", home=d)
ok(s["checked"] == 2 and s["passed"] == 1, s)
import ergonomics as _e
r = _e.check("28.0 gigabytes of it is system space I can't look into, such as com.apple.mail, group.com.apple.notes.")
ok(not r["ok"] and any("raw app ID" in f for f in r["flags"]), r)
ok(_e.check("28.0 gigabytes of it is system space I can't look into, such as an app's private storage, owned by the system.")["ok"], "plain words pass")
ok(_e.check("Can go: omarchy-4.0.2.iso 6.2 gigabytes.")["ok"], "a file name is not an app ID")
ok(_e.check("I told my cat I was stressed.")["ok"], "a feeling is not passive voice")
ok(not _e.check("The file was deleted by the tool.")["ok"], "real passive voice still fails")
print("%d of 13 checks pass" % n)
