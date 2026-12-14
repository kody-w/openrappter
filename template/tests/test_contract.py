"""Every agent has a valid manifest matching its path, perform() returns a string, it runs alone, and registry.json
is current."""
import importlib.util
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import build_registry  # noqa: E402

FILES = sorted((ROOT / "agents").glob("@*/*_agent.py"))


class Contract(unittest.TestCase):
    def test_agents(self):
        for p in FILES:
            with self.subTest(agent=p.name):
                m = build_registry.manifest(p)
                self.assertEqual(m["name"], f"{p.parent.name}/{p.stem}")
                spec = importlib.util.spec_from_file_location(p.stem, p)
                mod = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(mod)
                cls = next(v for k, v in vars(mod).items() if k.endswith("Agent") and isinstance(v, type) and k != "BasicAgent")
                self.assertIsInstance(cls().perform(action="no-such-action"), str)
                r = subprocess.run([sys.executable, "-I", str(p), "--help-not-an-action"], capture_output=True, timeout=120)
                self.assertEqual(r.returncode, 0, r.stderr.decode()[-300:])

    def test_registry_is_current(self):
        r = subprocess.run([sys.executable, str(ROOT / "build_registry.py"), "--check"], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout)


if __name__ == "__main__":
    unittest.main()
