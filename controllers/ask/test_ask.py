"""Ask checks in a home of their own. Prints N of M; exits 1 unless all pass."""
import importlib.util, os, sys, tempfile
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
home = tempfile.mkdtemp(prefix="ask-home-"); os.environ["OPENRAPPTER_HOME"] = home; os.environ["OPENRAPPTER_OFFLINE"] = "1"
s = importlib.util.spec_from_file_location("ask_t", os.path.join(HERE, "ask_agent.py")); m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
res = {}
res["1 file names read as words"] = m.readable("Report_2026-01-02 (3).pdf") == "Report"
r = m.AskAgent().perform("tick"); page = open(os.path.join(home, "ask", "home.html")).read()
res["2 the resting page is written with one-tap tiles"] = r["ok"] and page.count("onclick=\"ask(") == r["tiles"] + r["actions"] and r["tiles"] >= 5
res["2b the old menu's actions are one tap each, check-in shown as it is"] = all(f'ask("{w}")'.replace('"', "&quot;") in page for w in ["Quit OpenRappter", "Your helpers", "Turn on morning check-in"])
open(os.path.join(home, "settings.json"), "w").write('{"checkinOn": true}'); open(os.path.join(home, "quiet.json"), "w").write('{"quiet": true}')
labels = [w for _, w in m.actions()]
res["no paid activation on the Ask home"] = "Unlock more" not in labels and "Unlock more" not in page
res["2c check-in offers the opposite, and quiet offers pop-ups again"] = "Turn off morning check-in" in labels and "Let cards pop up again" in labels
os.makedirs(os.path.join(home, "glance")); open(os.path.join(home, "glance", "glance.py"), "w").write("import sys; sys.exit(1)")
open(os.path.join(home, "ask", "home.html"), "w").write("OLD")
r = m.AskAgent().perform("tick")
res["3 a page that fails the glance check never replaces the old one"] = not r["ok"] and open(os.path.join(home, "ask", "home.html")).read() == "OLD"
ok = sum(res.values())
for k, v in res.items(): print(("PASS " if v else "FAIL ") + k)
print(f"{ok} of {len(res)}"); sys.exit(0 if ok == len(res) else 1)
