"""The Chance ability: its rules hold in every draw, and every outcome comes.
    python3 tests/chance_test.py
"""
import json, os, sys, types
sys.dont_write_bytecode = True
base = types.ModuleType("basic_agent"); base.BasicAgent = type("BasicAgent", (), {"__init__": lambda self, name=None, metadata=None: None})
sys.modules["basic_agent"] = base
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "agents"))
import chance_agent as C
draw = lambda what, **k: json.loads(C.ChanceAgent().perform(what=what, **k))
seven = ["Ann", "Ben", "Cleo", "Dan", "Eva", "Finn", "Gus"]
met = set()
for _ in range(400):
    g = draw("pairs", names=seven, not_together=[["ann", "Ben"]])["gives to"]
    assert sorted(g) == sorted(g.values()) == seven and all(a != b for a, b in g.items()) and g["Ann"] != "Ben" and g["Ben"] != "Ann", g
    met.add(g["Ann"])
assert met == {"Cleo", "Dan", "Eva", "Finn", "Gus"}, met
# Rules so narrow that only few draws are lawful, and rules that leave none.
four = [str(n) for n in range(8)]
g = draw("pairs", names=four, not_together=[[a, b] for i, a in enumerate(four) for b in four[i + 1:] if (int(b) - int(a)) % 8 not in (1, 7)])["gives to"]
assert sorted(g.values()) == four and all((int(b) - int(a)) % 8 in (1, 7) for a, b in g.items()), g
assert "rule" in draw("pairs", names=["Ann", "Ben", "Cleo"], not_together=[["Ann", "Ben"]])["message"] and "Bea" in draw("pairs", names=seven, not_together=[["Ann", "Bea"]])["message"]
for _ in range(200):
    t = draw("teams", names=seven, how_many=3, not_together=[["Ann", "Ben", "Cleo"]])["teams"]
    assert sorted(sum(t, [])) == seven and sorted(map(len, t)) == [2, 2, 3] and all(len({"Ann", "Ben", "Cleo"} & set(x)) == 1 for x in t), t
assert "rule" in draw("teams", names=seven, how_many=2, not_together=[["Ann", "Ben", "Cleo"]])["message"] and draw("teams", names=seven, how_many=9)["status"] == "error"
assert {draw("pick", names="Ann, Ben; Cleo, Ann")["drawn"][0] for _ in range(200)} == {"Ann", "Ben", "Cleo"} and len(set(draw("pick", names=seven, how_many=7)["drawn"])) == 7
assert sorted(draw("order", names=seven)["order"]) == seven and draw("pick", names=["Ann"])["status"] == draw("pick", names=seven, how_many=8)["status"] == "error"
assert {n for _ in range(300) for n in draw("dice")["thrown"]} == {1, 2, 3, 4, 5, 6}
d = draw("dice", how_many=5, sides=20); assert len(d["thrown"]) == 5 and d["together"] == sum(d["thrown"]) and draw("dice", sides=1)["status"] == "error"
assert {n for _ in range(100) for n in draw("coin")["thrown"]} == {"heads", "tails"}
assert sorted(draw("number", lowest=1, highest=49, how_many=49)["drawn"]) == list(range(1, 50)) and draw("number", highest=5, how_many=6)["status"] == draw("number")["status"] == draw("fish")["status"] == "error"
print("chance: ok")
