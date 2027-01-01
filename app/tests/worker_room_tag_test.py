"""Every line a worker writes to the shared log starts with the home it is answering for; the text is otherwise unchanged."""
import ast, io, os, sys
sys.dont_write_bytecode = True
here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = open(os.path.join(here, "synapse", "worker.py")).read()
cls = next(n for n in ast.parse(src).body if isinstance(n, ast.ClassDef) and n.name == "RoomTagged")
ns = {"os": os}
exec(compile(ast.Module([cls], []), "worker.py", "exec"), ns)
assert 'sys.stdout = sys.stderr = RoomTagged(_log, home)' in src, "job() must tag the log"

buf = io.StringIO()
w = ns["RoomTagged"](buf, "/root/homes/room-a")
t = "[home=room-a pid=%d] " % os.getpid()
print("model call", file=w)
w.write("tool: a"); w.write("gent\npart"); w.write("ial\n\nlast\n")
w.write("")
assert buf.getvalue() == t + "model call\n" + t + "tool: agent\n" + t + "partial\n\n" + t + "last\n", repr(buf.getvalue())
plain = "model call\ntool: agent\npartial\n\nlast\n"
assert "".join(l[len(t):] if l.startswith(t) else l for l in buf.getvalue().splitlines(True)) == plain
print("ok")
