"""The gate: what stays, what goes out hidden, what comes back. Run: python3 tests/gate_test.py"""
import importlib.util, json, os
s = importlib.util.spec_from_file_location("gate", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "synapse", "gate.py"))
G = importlib.util.module_from_spec(s); s.loader.exec_module(G)

STAY = ["My social is 123-45-6789, is that safe to give a landlord?", "the wifi password is hunter2horse9", "my card is 4242 4242 4242 4242",
        "I was diagnosed with diabetes last week, what now?", "What are the side effects of my medication?", "Sarah's biopsy came back, how do I help?",
        "Private: what should I get for the party?", "This is confidential. We are selling the firm.", "keep this on this Mac: we are moving in May",
        "between you and me, I want to quit", "here is the key ghp_" + "a1B2" * 9, "My mom has dementia", "my password is: hunter22", "my password is swordfish", "my password for Netflix is hunter22", "The passcode to the gate was bluebird",
        "my social security number is 123456789", "SSN 123 45 6789, is it safe?", "I'm pregnant, which cheeses are fine?"]
GO = ["What did Steve Jobs do in 1984?", "Is $200 enough for dinner for 8?", "Write a confidentiality agreement template", "How do password managers work?",
      "What is the capital of France?", "remember my launch is Friday", "What is cancer research?", "Explain token: never expires", "Which hospital is the biggest in the world?",
      "What's 4111 plus 9?", "Is anxiety common in cats?", "call me at 555-123-4567", "Build a private API in Rust", "The order is 1234567890123", "my password is wrong", "my password is not working", "Is my password for Netflix too short?", "What is a password: explain", "The social network has 123456789 users"]
for t in STAY: assert G.private(t), t
for t in GO: assert not G.private(t), (t, G.private(t))
assert G.private("call me at 555-123-4567", strict=True)

U = lambda t: {"role": "user", "content": t}
A = lambda t: {"role": "assistant", "content": t}
# Contact details go out hidden and come back, also inside what an agent is asked to do.
g = G.Gate(); m = [{"role": "system", "content": "You are kind.\nTheir doctor treats my depression.\nmail: a@example.com"}, U("Write to jane@example.com or +1 (555) 123-4567")]
assert g.stays(m) is None
out = json.dumps(g.outside(m))
for bad in ("jane@example.com", "123-4567", "a@example.com", "depression"): assert bad not in out, (bad, out)
r = g.put_back({"choices": [{"message": {"content": "Sent to [EMAIL_1] and Email 2, [PHONE_1].", "tool_calls": [{"function": {"arguments": '{"to": "[EMAIL_2]"}'}}]}}]})["choices"][0]["message"]
assert "jane@example.com" in r["content"] and "a@example.com" in r["content"] and "555" in r["content"], r
assert "@" in json.loads(r["tool_calls"][0]["function"]["arguments"])["to"]
# What was private before stays out, with its answer, and the new question may go.
h = [U("My wife has cancer, what do I say?"), A("Say you are there."), U("What is the capital of Peru?")]
g = G.Gate(); assert g.stays(h) is None
out = json.dumps(g.outside(h)); assert "cancer" not in out and "you are there" not in out and "Peru" in out
# Words said while an answer is under way belong to the question before them: private with it, and private by themselves.
for cut in G.CUT_IN:
    assert G.Gate().stays([U("My wife has cancer, what do I say?"), U(cut + "Make it short.")])
    assert G.Gate().stays([U("What do I say to a friend?"), U(cut + "It is because my wife has cancer.")])
    assert G.Gate().stays([U("Plan a dinner"), U(cut + "For eight.")]) is None
# But a question that goes on from it stays.
on = h[:2] + [U("And how do I tell the kids about it?")]
assert G.Gate().stays(on)
# Also when it is spoken, and also the one after that; and the answer given here never goes out later.
SPOKEN = "\n\nAnswer in under 60 words, then end with |||VOICE||| and a one or two sentence spoken version."
assert G.Gate().stays(h[:2] + [U("And how do I tell the kids about it?" + SPOKEN)])
on += [A("Tell them the truth, gently.")]
assert G.Gate().stays(on + [U("and what about him?")])
g = G.Gate(); m = on + [U("What is the capital of Peru?" + SPOKEN)]
assert g.stays(m) is None
out = json.dumps(g.outside(m)); assert "gently" not in out and "kids" not in out and "Peru" in out, out
# What is remembered goes along without its private lines, and does not decide.
fact = "(Your owner named you Pip. It is your name: answer to it.)\nThings the person told you to remember. These are newer.\n- my daughter is diabetic, her insulin\n- I like tea\n\n"
g = G.Gate(); m = [U(fact + "What is the weather?" + SPOKEN)]
assert g.stays(m) is None and "diabetic" not in json.dumps(g.outside(m)) and "tea" in json.dumps(g.outside(m))
assert G.Gate().stays([U(fact + "What should I cook, I have diabetes?" + SPOKEN)])
# The window they ask about is theirs.
W = "What is this?\n\nBelow are the words in my front window: the program's name, then what it shows.\n<window>\n%s\n</window>\n\nAnswer in under 60 words."
assert G.Gate().stays([U(W % "Results: her biopsy was clear")]) and G.Gate().stays([U(W % "A recipe")]) is None
# Source code goes out whole, but for keys written into it, which come back.
src = "HEALTH = 'my cancer'\npassword: str\ntoken = get()\nAPI_KEY = 'abc12345xyz'\nprivate: this\n"
g = G.Gate("normal", "files"); m = [U(src), A("I have read it."), U("Mend it.")]
assert g.stays(m) is None
out = g.outside(m)[-3]["content"]; assert out == src.replace("abc12345xyz", "[SECRET_1]"), out
assert g.restore("K = '[SECRET_1]'") == "K = 'abc12345xyz'"
assert G.Gate("normal", "files").stays(m[:2] + [U("It broke with {'who': 'my wife has cancer'}")])
assert G.Gate("normal", "all").stays(m[:2] + [U("a test failed: my wife has cancer")]) is None and G.Gate("here", "all").stays(m)
# A secret an agent read is hidden on the way out; a health note it read keeps the question here; the news does not.
call = {"role": "assistant", "content": None, "tool_calls": [{"id": "1", "function": {"name": "Files", "arguments": "{}"}}]}
g = G.Gate(); m = [U("read config"), call, {"role": "tool", "tool_call_id": "1", "content": "password: hunter2horse9"}]
assert g.stays(m) is None and "hunter2" not in json.dumps(g.outside(m))
m[2]["content"] = "Patient: my biopsy is on Monday"; assert G.Gate().stays(m)
call["tool_calls"][0]["function"]["name"] = "HackerNews"; assert G.Gate().stays(m) is None
assert G.Gate("here").stays([U("hi")]) and G.Gate("strict").stays([U("mail a@example.com")])
assert G.tools_here([{"function": {"name": "ManageMemory"}}, {"function": {"name": "Web"}}], "remember my pin is 4411") == [{"function": {"name": "ManageMemory"}}]
assert G.tools_here([{"function": {"name": "ManageMemory"}}], "what is it") == []
print("the gate: %d stay, %d may go, all right" % (len(STAY), len(GO)))
