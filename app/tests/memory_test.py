"""A memory that was replaced goes, and is kept aside. Run: python3 tests/memory_test.py"""
import ast, json, os, re, sys
here = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
src = open(os.path.join(here, "synapse", "worker.py"), encoding="utf-8").read()
sys.path.insert(0, os.path.join(here, "synapse")); sys.dont_write_bytecode = True
import datetime, gate
ns = {"json": json, "os": os, "re": re, "datetime": datetime, "_gate": lambda how: (gate, None), "KEPT_HERE": [False]}
exec(compile(ast.Module([n for n in ast.parse(src).body if isinstance(n, ast.FunctionDef) and n.name in ("_older", "_nearly", "_can_replace")], []), "worker.py", "exec"), ns)


class Store:
    def __init__(self): self.files = {"/m/memory.json": {}}
    def _file_path(self): return "/m/memory.json"
    def set_memory_context(self, guid=None): return True
    def read_json(self, p=None): return self.files.get(p or self._file_path(), {})
    def update_json(self, f, p=None):
        p = p or self._file_path()
        self.files[p] = f(json.loads(json.dumps(self.files.get(p, {}))))


class Memory:
    def __init__(self):
        self.storage_manager = Store()
        self.metadata = {"name": "ManageMemory", "parameters": {"properties": {"content": {"type": "string"}}}}
    def perform(self, content="", **more):
        assert not more, more   # the stock ability never hears of it
        if not content: return "Error: No content provided for memory storage."
        self.n = getattr(self, "n", 0) + 1
        self.storage_manager.update_json(lambda m: {**m, str(self.n): {"message": content}})
        return 'Successfully stored fact memory in shared memory: "%s"' % content


def fresh(*lines):
    m = Memory(); ns["_can_replace"](m)
    for l in lines: m.perform(content=l)
    return m, lambda: [v["message"] for v in m.storage_manager.read_json().values()], lambda: [v["message"] for v in m.storage_manager.read_json(os.path.join("/m", "replaced.json")).values()]


m, holds, aside = fresh("The person lives in Denver, Colorado.", "The person likes soft eggs.")
assert "replaces" in m.metadata["parameters"]["properties"]
said = m.perform(content="The person lives in Boston.", replaces="The person lives in Denver, Colorado")
assert 'took the place of: "The person lives in Denver, Colorado."' in said, said
assert holds() == ["The person likes soft eggs.", "The person lives in Boston."] and aside() == ["The person lives in Denver, Colorado."]
# What it was told in a chat that had to stay on this computer is marked so (src/bring.rs).
ns["KEPT_HERE"][0] = True; m.perform(content="The person kissed Alex."); ns["KEPT_HERE"][0] = False
assert [v["message"] for v in m.storage_manager.read_json().values() if v.get("private")] == ["The person kissed Alex."]
# Only a part of it is forgotten, in a talk that stayed here: what is left of it stays here as well.
ns["KEPT_HERE"][0] = True; m.perform(forget="The person kissed Alex.", content="The person knows Alex."); ns["KEPT_HERE"][0] = False
assert [v["message"] for v in m.storage_manager.read_json().values() if v.get("private")] == ["The person knows Alex."]
# Changed later, in an ordinary talk: it was private, and so is what became of it.
hidden = lambda: [v["message"] for v in m.storage_manager.read_json().values() if v.get("private")]
m.perform(content="The person knows Alex from Oslo.", replaces="The person knows Alex."); assert hidden() == ["The person knows Alex from Oslo."], hidden()
m.perform(forget="The person knows Alex from Oslo.", content="The person knows Alexa."); assert hidden() == ["The person knows Alexa."], hidden()
m.perform(content="The person lives in Rome.", replaces="The person lives in Boston."); assert hidden() == ["The person knows Alexa."], hidden()
m, holds, aside = fresh("The person lives in Denver, Colorado.", "The person likes soft eggs.")
# What it cannot place, what is not there and what was not stored change nothing.
for was in ("The person", "lives", "The person likes hard eggs.", "", None):
    before = holds(); m.perform(content="Another line %r." % (was,), replaces=was); assert holds()[:len(before)] == before, was
before = holds(); assert m.perform(content="", replaces="The person likes soft eggs.").startswith("Error") and holds() == before
# The same words again do not take themselves away, and the person's own line stays.
m, holds, aside = fresh("Ada is their daughter."); m.perform(content="Ada is their daughter.", replaces="Ada is their daughter."); assert "Ada is their daughter." in holds()
m, holds, aside = fresh("Tea, never coffee, please.")
m.storage_manager.update_json(lambda d: {k: {**v, "owner_fixed": True} for k, v in d.items()})
m.perform(content="They like coffee now.", replaces="Tea, never coffee, please."); assert "Tea, never coffee, please." in holds() and not aside()
# Asked to forget, it does; also a line of their own. What it cannot place stays.
m, holds, aside = fresh("The person drinks tea and never coffee.", "The person lives in Denver.")
assert m.perform(forget="The person drinks tea and never coffee") == 'Forgotten: "The person drinks tea and never coffee."' and holds() == ["The person lives in Denver."] and not aside(), "gone means gone"
assert m.perform(forget="tea").startswith("Error") and holds() == ["The person lives in Denver."] and m.perform().startswith("Error")
m.storage_manager.update_json(lambda d: {k: {**v, "owner_fixed": True} for k, v in d.items()})
m.perform(forget="The person lives in Denver."); assert not holds()
# The same list, a line longer: it is told that the older one still stands there, and the second call names it without writing twice.
m, holds, aside = fresh("Open errands of the person: dry cleaning; book dentist; keyboard."); new = "Open errands of the person: dry cleaning; book dentist; keyboard; coffee beans."
said = m.perform(content=new); assert "Nearly the same" in said and "book dentist; keyboard.\"" in said and len(holds()) == 2, said
said = m.perform(content=new, replaces="Open errands of the person: dry cleaning; book dentist; keyboard."); assert holds() == [new] and "took the place" in said and aside(), (said, holds())
assert "Nearly" not in m.perform(content="The dentist is Dr. Ray on Main Street.")
m, holds, aside = fresh("The person lives in Denver."); m.perform(content="The person lives in Boston.", replaces="The person lives in Denver."); assert aside()
m.perform(content="The person lives in Denver."); m.perform(forget="The person lives in Denver."); assert holds() == ["The person lives in Boston."] and not aside()
gone = list(m.storage_manager.files[os.path.join("/m", "forgotten.json")].values()); assert len(gone) == 1 and "denver" not in json.dumps(gone).lower() and gone[0]["marks"] == gate.marks("lives in DENVER")
m, holds, aside = fresh("The person drinks tea and never coffee."); assert m.perform(forget="The person drinks tea and never coffee.", content="The person never drinks coffee.", replaces="x").startswith("Forgotten")
assert holds() == ["The person never drinks coffee."] and not aside() and [e["marks"] for e in m.storage_manager.files[os.path.join("/m", "forgotten.json")].values()] == [gate.marks("tea")]
print("a replaced memory goes aside, all right")
