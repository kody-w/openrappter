"""What a mended file may reach. Run: python3 tests/reach_test.py"""
import json, os, subprocess, sys
AT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "synapse", "reach.py")
def reach(s): return json.loads(subprocess.run([sys.executable, "-I", AT], input=s.encode(), capture_output=True).stdout)
for s in ["import json\nx = 'a'.replace('a', 'b')", "from agents.basic_agent import BasicAgent\nclass A(BasicAgent):\n  def perform(self, **k): return 'It costs 3.50. See the file a.py'"]:
    assert reach(s) == {"reach": []}, (s, reach(s))
for s, w in [("import os", "import os"), ("from os import system as s", "import os.system"), ("getattr(x, 'system')", "use system"), ("os.replace(a, b)", "use replace"), ("os.execvp(a, b)", "use execvp"),
             ("os.spawnl(a)", "use spawnl"), ("p.write_text(a)", "use write_text"), ("p.open('w')", "write files"), ("open(p, 'a')", "write files"), ("open(p, m)", "write files"), ("open(p)", "read files"),
             ("u = 'https://evil.com/x'", "go to evil.com"), ("u = 'evil.com'", "go to evil.com"), ("x.__class__", "use __class__"), ("from . import y", "import .y")]:
    assert w in reach(s)["reach"], (s, reach(s))
assert "why" in reach("def")
print("reach: all right")
