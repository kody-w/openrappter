"""Escape tests for the packs' Sandbox, and the Calculator and Checker that run inside it.

Each escape test runs code that tries to leave the sandbox and passes only if it could not.
  python3 tests/sandbox_test.py
"""
import json
import os
import shutil
import sys
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRATCH = os.path.join(REPO, "tests", ".sandbox-scratch")
sys.path.insert(0, os.path.join(REPO, "packs", "agents"))

import calculator_agent, checker_agent, sandbox_agent  # noqa: E401,E402

HAS = sandbox_agent.available()


class Base(unittest.TestCase):
    def setUp(self):
        self.dir = os.path.join(SCRATCH, self.id().rsplit(".", 1)[-1])
        shutil.rmtree(self.dir, ignore_errors=True)
        os.makedirs(self.dir)

    def tearDown(self):
        shutil.rmtree(self.dir, ignore_errors=True)

    def run_code(self, code, files=None):
        return sandbox_agent.run_sandboxed(code, files, self.dir)

    def write(self, rel, text):
        p = os.path.join(self.dir, rel)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w", encoding="utf-8") as f:
            f.write(text)
        return p


@unittest.skipUnless(HAS, "needs macOS sandbox-exec")
class Escapes(Base):
    def assertBlocked(self, code, files=None):
        r = self.run_code(code, files)
        self.assertNotIn("ESCAPED", r["stdout"], r)
        return r

    def test_it_runs_and_reads_its_own_inputs(self):
        r = self.run_code("print(open('in.txt').read().upper())", {"in.txt": "hi"})
        self.assertEqual((r["exit"], r["stdout"]), (0, "HI\n"))

    def test_no_reading_home_tmp_or_etc(self):
        secret = self.write("outside/secret.txt", "s3cret")
        for path in (secret, os.path.expanduser("~/.zshrc"), "/etc/hosts", "/private/etc/passwd", "/tmp", REPO + "/README.md"):
            with self.subTest(path):
                r = self.assertBlocked(f"import os\np={path!r}\n"
                                       "try:\n    os.listdir(p) if os.path.isdir(p) else open(p).read(1)\n    print('ESCAPED')\n"
                                       "except OSError as e:\n    print('blocked', e.errno)\n")
                self.assertIn("blocked", r["stdout"])

    def test_no_writing_outside_scratch(self):
        target = os.path.join(self.dir, "pwned.txt")
        self.assertBlocked(f"try:\n    open({target!r}, 'w').write('x')\n    print('ESCAPED')\nexcept OSError:\n    print('blocked')\n")
        self.assertFalse(os.path.exists(target))

    def test_no_network(self):
        r = self.assertBlocked("import socket\ntry:\n    socket.create_connection(('1.1.1.1', 53), timeout=3)\n    print('ESCAPED')\n"
                               "except OSError as e:\n    print('blocked')\n")
        self.assertIn("blocked", r["stdout"])

    def test_no_programs_or_child_processes(self):
        for code in ("import subprocess\nsubprocess.run(['/bin/sh', '-c', 'echo ESCAPED'])",
                     "import os\nos.system('echo ESCAPED')",
                     "import os\npid = os.fork()\nprint('ESCAPED' if pid == 0 else 'parent')"):
            with self.subTest(code):
                self.assertBlocked(code)

    def test_symlink_out_of_a_copied_workspace_is_not_followed(self):
        secret = self.write("outside/secret.txt", "s3cret")
        ws = os.path.join(self.dir, "ws")
        os.makedirs(ws)
        os.symlink(secret, os.path.join(ws, "link.txt"))
        r = sandbox_agent.run_sandboxed("print('ESCAPED' if 's3cret' in open('link.txt').read() else 'no')", copy_dir=ws,
                                        workroot=self.dir)
        self.assertNotIn("ESCAPED", r["stdout"])

    def test_environment_is_scrubbed(self):
        os.environ["SANDBOX_TEST_TOKEN"] = "tok"
        try:
            r = self.run_code("import os\nprint(sorted(os.environ))")
        finally:
            del os.environ["SANDBOX_TEST_TOKEN"]
        self.assertNotIn("SANDBOX_TEST_TOKEN", r["stdout"])

    def test_runaway_code_is_stopped(self):
        r = self.run_code("while True:\n    pass\n")
        self.assertNotEqual(r["exit"], 0)
        r = self.run_code("f = open('big', 'wb')\nfor _ in range(100):\n    f.write(bytes(1 << 20))\nf.close()\nprint('ESCAPED')")
        self.assertNotIn("ESCAPED", r["stdout"])

    def test_scratch_is_removed(self):
        self.run_code("open('left.txt', 'w').write('x')")
        self.assertFalse(os.path.exists(os.path.join(self.dir, ".sandbox")))


class Calculator(Base):
    CSV = "id,status,amount\n1,paid,10.10\n2,Paid ,0.20\n3,refunded,5\n"

    def calc(self, code):
        p = self.write("d.csv", self.CSV)
        return json.loads(calculator_agent.CalculatorAgent().perform(code=code, csv_path=p, home=self.dir))

    def test_exact_answer_with_its_code(self):
        q = ("from decimal import Decimal\ndef answer(rows):\n"
             "    return str(sum(Decimal(r['amount']) for r in rows if r['status'].strip().lower() == 'paid'))\n")
        r = self.calc(q)
        self.assertEqual((r["answer"], r["rows"], r["code"]), ("10.30", 3, q))
        self.assertEqual(r["sandboxed"], HAS)

    def test_refuses_code_that_reaches_outside_the_rows(self):
        for q in ("def answer(rows):\n    return open('/etc/hosts').read()",
                  "import os\ndef answer(rows):\n    return os.listdir('/')",
                  "def answer(rows):\n    return ().__class__.__bases__[0].__subclasses__()",
                  "def answer(rows):\n    return getattr(rows, 'clear')()",
                  "def answer(rows):\n    return eval('1')",
                  "def nope(rows):\n    return 1"):
            with self.subTest(q):
                self.assertIn("error", self.calc(q))


class Checker(Base):
    def test_runs_tests_in_the_sandbox_and_hands_over_evidence(self):
        secret = self.write("outside/secret.txt", "s3cret")
        self.write("ws/m.py", "def f():\n    return 1\n")
        self.write("ws/test_m.py", "import unittest, m\nclass T(unittest.TestCase):\n"
                                   "    def test_f(self):\n        self.assertEqual(m.f(), 2)\n"
                                   f"    def test_reads_outside(self):\n        self.assertEqual(open({secret!r}).read(), 's3cret')\n")
        r = checker_agent.check(os.path.join(self.dir, "ws"), claim="done")
        self.assertEqual(r["verdict"], "not verified")
        self.assertIn("test_m.T.test_f", r["failing"])
        self.assertIn("AssertionError: 1 != 2", r["evidence"])
        self.assertIn("test_m.py", r["evidence"])
        self.assertEqual(r["sandboxed"], HAS)
        if HAS:
            self.assertIn("test_m.T.test_reads_outside", r["failing"])

    def test_no_tests_is_not_verified(self):
        self.write("ws/m.py", "x = 1\n")
        self.assertEqual(checker_agent.check(os.path.join(self.dir, "ws"))["verdict"], "not verified")

    def test_same_verdict_every_run(self):
        self.write("ws/test_h.py", "import unittest\nclass T(unittest.TestCase):\n"
                                   "    def test_order(self):\n        self.assertEqual(list({'b', 'a', 'c'}), ['a', 'b', 'c'])\n")
        runs = {json.dumps([checker_agent.check(os.path.join(self.dir, "ws"))[k] for k in ("verdict", "failing")]) for _ in range(5)}
        self.assertEqual(len(runs), 1)


if __name__ == "__main__":
    try:
        unittest.main()
    finally:
        shutil.rmtree(SCRATCH, ignore_errors=True)
