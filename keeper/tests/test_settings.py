import json, os, sys, tempfile, unittest
from pathlib import Path
from unittest import mock
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from keeper import settings, twin


class Settings(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.file = os.path.join(self.tmp.name, "settings.json")
        self.env = mock.patch.dict(os.environ, {"KEEPER_SETTINGS": self.file}, clear=False)
        self.env.start()
        for k in settings.ENV.values():
            os.environ.pop(k, None)

    def tearDown(self):
        self.env.stop(); self.tmp.cleanup()

    def test_neutral_defaults(self):
        self.assertEqual(settings.stay_up(), os.path.expanduser("~/.openrappter/stay-up"))
        self.assertEqual(settings.brainstem_src(), os.path.expanduser("~/.openrappter/brainstem"))

    def test_file_then_env_override(self):
        json.dump({"stay_up": "/a/stay", "brainstem_src": "/a/bs"}, open(self.file, "w"))
        self.assertEqual((settings.stay_up(), settings.brainstem_src()), ("/a/stay", "/a/bs"))
        os.environ["KEEPER_STAY_UP"] = "/b/stay"
        self.assertEqual(settings.stay_up(), "/b/stay")
        self.assertEqual(twin.real_places()[0], "/b/stay")

    def test_no_private_paths_built_in(self):
        src = "".join(p.read_text() for p in (Path(__file__).resolve().parents[1] / "keeper").glob("*.py"))
        self.assertNotIn(".airaptr", src)


if __name__ == "__main__":
    unittest.main()
