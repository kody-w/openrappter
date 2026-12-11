"""Privacy veil proof. Synthetic people only: every name, email, phone, address and key below is made up."""
import os, stat, sys, tempfile, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from keeper import veil as V

CONTACTS = ["Mara Quellwood", "Teodor Brisk", "Junie Haverkamp", "Osric Penhallow"]
PROMPTS = [
    "Write a friendly reminder to Mara Quellwood (mara.quellwood@example.test) that rent is due.",
    "Call Teodor Brisk at (555) 014-2219 and ask about the 42 Larkspur Lane, Apt 3 lease.",
    "Summarise: Junie Haverkamp moved from 17 Tinder Court to 908 Wren Avenue last spring.",
    "My API key sk-test0000FAKE0000FAKE0000 stopped working, write a support ticket for Osric Penhallow.",
    "Draft a thank you note to Teodor for the card ending 4111 1111 1111 1111 refund.",
    "Ask Mara if her SSN 078-05-1120 form went to junie.h@example.test.",
    "Make a packing list for Osric Penhallow, flying out with token=ghp_FAKEfakeFAKEfakeFAKEfake12.",
    "Turn this into a polite email: Teodor Brisk, 555.019.7734, owes Junie Haverkamp twelve dollars.",
    "Write a birthday message for Junie from Osric; send it to osric@penhallow.example.test.",
    "Plan a route from 3 Moss Hill Road to 77 Quarry Way for Mara Quellwood.",
]
ORIGINALS = ["Mara Quellwood", "mara.quellwood@example.test", "Teodor Brisk", "(555) 014-2219", "42 Larkspur Lane, Apt 3",
             "Junie Haverkamp", "17 Tinder Court", "908 Wren Avenue", "sk-test0000FAKE0000FAKE0000", "Osric Penhallow",
             "Teodor", "4111 1111 1111 1111", "Mara", "078-05-1120", "junie.h@example.test",
             "ghp_FAKEfakeFAKEfakeFAKEfake12", "555.019.7734", "Junie", "Osric", "osric@penhallow.example.test",
             "3 Moss Hill Road", "77 Quarry Way"]


def echo_cloud(p): return "Here is my answer about this: " + p
def sloppy_cloud(p): return "Sure. " + p.replace(V.L, "[").replace(V.R, "]")


class Veil(unittest.TestCase):
    def setUp(self):
        self.real = os.environ["HOME"]; os.environ["HOME"] = tempfile.mkdtemp()

    def tearDown(self):
        os.environ["HOME"] = self.real

    def test_ten_prompts_nothing_leaves_and_all_come_back(self):
        v, outbox, back = V.Veil("convo-1", CONTACTS), [], 0
        for p in PROMPTS:
            ans, _ = v.ask(p, echo_cloud, outbox)
            back += ans == "Here is my answer about this: " + p
        sent = "\n".join(outbox)
        seen = [o for o in ORIGINALS if o.casefold() in sent.casefold()]
        self.assertEqual(len(outbox), 10)
        self.assertEqual(seen, [], f"{len(seen)} of {len(ORIGINALS)} left the device")
        self.assertEqual(back, 10)
        print(f"\nveil: 0 of {len(ORIGINALS)} original values left; rehydrated {back} of 10")

    def test_brackets_mangled_by_the_cloud_still_come_back(self):
        v = V.Veil("convo-2", CONTACTS)
        ans, _ = v.ask(PROMPTS[1], sloppy_cloud)
        self.assertEqual(ans, "Sure. " + PROMPTS[1])

    def test_placeholders_stable_across_the_conversation_and_restarts(self):
        a = V.Veil("convo-3", CONTACTS).strip("Mara Quellwood paid.")
        b = V.Veil("convo-3", CONTACTS).strip("Later, Mara Quellwood paid again.")
        self.assertIn("⟦PERSON_1⟧ paid.", a); self.assertIn("⟦PERSON_1⟧ paid again", b)

    def test_map_is_mode_600_and_only_on_device(self):
        v = V.Veil("convo-4", CONTACTS); v.strip("email mara.quellwood@example.test")
        self.assertEqual(stat.S_IMODE(v.path.stat().st_mode), 0o600)
        self.assertTrue(str(v.path).startswith(os.environ["HOME"] + "/.openrappter/keeper/veil/"))

    def test_leak_check_refuses_near_copies(self):
        v = V.Veil("convo-5", CONTACTS); v.strip("Teodor Brisk 555-014-2219")
        self.assertTrue(v.leaks("call Teodor Brisck"))          # near match (typo)
        self.assertTrue(v.leaks("dial 5550142219"))             # same digits, other shape
        self.assertFalse(v.leaks("call ⟦PERSON_1⟧ at ⟦PHONE_1⟧"))
        v.strip = lambda t: t  # a broken stripper must be stopped before the send
        with self.assertRaises(V.Leak):
            v.ask("Teodor Brisk again", echo_cloud)

    def test_threshold_and_quasi_identifiers(self):
        v = V.Veil("convo-6")
        out = v.strip("Order 123456. The harbormaster in Port Vell was born on 3/14/1961.")
        self.assertIn("123456", out)                            # weak score, below threshold
        self.assertEqual(sorted(k for _, _, k in v.flags), ["DATE", "TITLE"])
        strict = V.Veil("convo-7", strict=True).strip("The harbormaster in Port Vell was born on 3/14/1961.")
        self.assertNotIn("harbormaster", strict); self.assertNotIn("1961", strict)

    def test_local_model_pass_and_its_failure(self):
        v = V.Veil("convo-8", finder=lambda t: [("PERSON", "Wilhelmina Osgood", 0.6)])
        self.assertNotIn("Wilhelmina", v.strip("Wilhelmina Osgood called."))
        def down(t): raise ConnectionError
        w = V.Veil("convo-9", finder=down); w.strip("x@example.test")
        self.assertIn("skipped", w.model_note)


if __name__ == "__main__":
    unittest.main()
