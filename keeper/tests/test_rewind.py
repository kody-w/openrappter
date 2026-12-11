"""Rewind proof, only ever in a fake temp HOME. Uses the open core's CLI (`--find --harness`) for the hash lists."""
import datetime as dt, hashlib, os, shutil, sys, tempfile, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from keeper import rewind as R

CORE = os.environ.get("KEEPER_CORE") or shutil.which("openrappter") or ""
DEV = Path(__file__).resolve().parents[2] / "target" / "debug" / "openrappter"
if not os.environ.get("KEEPER_CORE") and DEV.exists(): CORE = str(DEV)

def tree(p):
    return {str(f.relative_to(p)): hashlib.sha256(f.read_bytes()).hexdigest() for f in sorted(Path(p).rglob("*")) if f.is_file()}

VERSIONS = [
    {"CLAUDE.md": b"v1 rules\n", "skills/a/SKILL.md": b"skill a one\n"},
    {"CLAUDE.md": b"v2 rules, longer\n", "skills/a/SKILL.md": b"skill a two\n", "skills/a/notes.txt": b"n\n"},
    {"CLAUDE.md": b"v3\n", "skills/a/SKILL.md": b"skill a three\n", "skills/b/SKILL.md": b"skill b\n"},
]

class Rewind(unittest.TestCase):
    def setUp(self):
        self.real_home = os.environ["HOME"]
        self.home = Path(tempfile.mkdtemp())
        os.environ["HOME"] = str(self.home); os.environ["KEEPER_CORE"] = CORE
        os.environ.pop("KEEPER_REAL", None)

    def tearDown(self):
        os.environ["HOME"] = self.real_home

    def write(self, v):
        c = self.home / ".claude"
        if c.exists(): shutil.rmtree(c)
        for rel, b in v.items():
            p = c / rel; p.parent.mkdir(parents=True, exist_ok=True); p.write_bytes(b)

    def test_refuses_real_home(self):
        os.environ["HOME"] = self.real_home
        with self.assertRaises(SystemExit): R.guard()

    @unittest.skipUnless(CORE and Path(CORE).exists(), "core CLI not found")
    def test_three_versions_rewind_middle_then_undo(self):
        trees = []
        for i, v in enumerate(VERSIONS):
            self.write(v)
            trees.append(tree(self.home / ".claude"))
            R.snap("claude-code", now=dt.datetime(2026, 12, 1 + i, 12, tzinfo=dt.timezone.utc))
        self.assertTrue(all(e["mismatch"] == 0 for e in R.log()))  # our copies match the core's hash list
        r = R.rewind("claude-code", "2026-12-02")
        self.assertEqual(tree(self.home / ".claude"), trees[1])   # byte-identical to the middle version
        self.assertFalse((self.home / ".claude/skills/b").exists())
        R.undo_last("claude-code")
        self.assertEqual(tree(self.home / ".claude"), trees[2])   # the rewind undone, byte-identical
        self.assertTrue(r["undo"])

if __name__ == "__main__": unittest.main()
