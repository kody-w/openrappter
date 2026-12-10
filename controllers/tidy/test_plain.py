"""The map never shows a raw app ID: each becomes plain words, and the result passes the plain-words check."""
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE); sys.path.insert(0, os.path.join(HERE, "..", "teach"))
import lungs, ergonomics
n = 0
def ok(c, m):
    global n
    assert c, m
    n += 1
for raw in ["com.apple.mail", "group.com.apple.notes", "org.mozilla.firefox", "9A38EA-CB68-4284-99BA-9691F4B2E818"]:
    ok(not ergonomics.RAW_ID.search(lungs.plain_place(raw)), raw)
for keep in ["agentx", "omarchy-4.0.2.iso", "Documents", ".copilot"]:
    ok(lungs.plain_place(keep) == keep, keep)
line = "28.0 gigabytes of it is system space I can't look into without your password, such as %s." % lungs.plain_place("com.apple.mail")
ok(ergonomics.check(line)["ok"], line)
print("%d of 9 checks pass" % n)
