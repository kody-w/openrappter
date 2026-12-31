"""calculator_agent.py: runs an Analyst's answer(rows) function on every row of a CSV and returns exactly what it returned.

The query is checked first (an import allow-list; no open/exec/eval; no dunder access), then run in the Sandbox when it
is next to this file (macOS: no network, no access to your other files, time-limited); elsewhere in a separate isolated
Python with a time limit. Standard library only.
"""
import ast
import json
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
try:
    import sandbox_agent
except Exception:
    sandbox_agent = None

try:
    from agents.basic_agent import BasicAgent
except Exception:  # comes up alone, with nothing around it
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            pass

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/calculator_agent",
    "version": "1.0.0",
    "display_name": "Calculator",
    "description": "Runs a query function on every row of your CSV and returns its exact result, with the code beside it.",
    "author": "OpenRappter",
    "category": "data",
    "tags": ["data", "csv", "verify"],
    "requires_env": [],
    "example_call": "Total paid revenue in November.",
}

ALLOWED = {"csv", "math", "statistics", "datetime", "collections", "decimal", "re", "itertools", "functools", "json", "fractions"}
BANNED = {"open", "exec", "eval", "__import__", "compile", "globals", "locals", "vars", "getattr", "setattr", "delattr", "input", "breakpoint"}
RUNNER = ("import csv, json\nns = {}\nexec(compile(open('query.py', encoding='utf-8').read(), 'query', 'exec'), ns)\n"
          "rows = list(csv.DictReader(open('data.csv', newline='', encoding='utf-8')))\n"
          "print(json.dumps(ns['answer'](rows), default=str))\n")


def vet(code):
    tree = ast.parse(code)
    for n in ast.walk(tree):
        if isinstance(n, (ast.Import, ast.ImportFrom)):
            mods = [a.name for a in n.names] if isinstance(n, ast.Import) else [n.module or ""]
            bad = [m for m in mods if m.split(".")[0] not in ALLOWED]
            if bad:
                raise ValueError(f"import not allowed: {bad}")
        if isinstance(n, ast.Name) and n.id in BANNED:
            raise ValueError(f"{n.id} not allowed")
        if isinstance(n, ast.Attribute) and n.attr.startswith("__"):
            raise ValueError("dunder access not allowed")
    if not any(isinstance(n, ast.FunctionDef) and n.name == "answer" for n in tree.body):
        raise ValueError("no answer(rows) function")


def calculate(code, csv_text, workroot):
    vet(code)
    files = {"query.py": code, "data.csv": csv_text}
    if sandbox_agent is not None and sandbox_agent.available():
        r = sandbox_agent.run_sandboxed(RUNNER, files, workroot)
        code_, out, err, sandboxed = r["exit"], r["stdout"], r["stderr"], True
    else:
        import tempfile
        with tempfile.TemporaryDirectory(dir=workroot) as d:
            for k, v in files.items():
                with open(os.path.join(d, k), "w", encoding="utf-8") as f:
                    f.write(v)
            try:
                p = subprocess.run([sys.executable, "-I", "-c", RUNNER], cwd=d, capture_output=True, text=True, timeout=20)
                code_, out, err = p.returncode, p.stdout, p.stderr
            except subprocess.TimeoutExpired:
                code_, out, err = -1, "", "timeout after 20s"
        sandboxed = False
    if code_:
        raise RuntimeError(err.strip().splitlines()[-1] if err.strip() else "failed")
    return json.loads(out), sandboxed


class CalculatorAgent(BasicAgent):
    def __init__(self):
        self.name = "Calculator"
        self.metadata = {
            "name": self.name,
            "description": ("Runs an answer(rows) Python function (standard library only; rows are csv.DictReader dicts "
                            "of strings) over every row of a CSV and returns the exact result with the code."),
            "parameters": {"type": "object", "properties": {
                "code": {"type": "string", "description": "Python defining answer(rows)."},
                "csv_path": {"type": "string", "description": "The CSV file to run it on."}},
                "required": ["code", "csv_path"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, code="", csv_path="", home=None, **kwargs):
        try:
            with open(os.path.expanduser(csv_path), encoding="utf-8") as f:
                text = f.read()
            answer, sandboxed = calculate(code, text, home or os.getcwd())
            result = {"answer": answer, "code": code, "rows": max(0, len(text.strip().splitlines()) - 1), "sandboxed": sandboxed}
        except Exception as e:
            result = {"error": f"{type(e).__name__}: {e}", "code": code}
        return json.dumps(result, ensure_ascii=False)
