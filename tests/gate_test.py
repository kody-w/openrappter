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
# A file handed over with the question is what "this" means, unless the question goes on in another way too.
F = "\n\n(For this answer: the person handed you with this: newsletter.txt. Read it with ReadFile before you say what is in it)"
assert G.Gate().stays(h[:2] + [U("What is in this newsletter?" + F)]) is None and G.Gate().stays(h[:2] + [U("What is in this newsletter?")])
assert G.Gate().stays(h[:2] + [U("And this?" + F)]) and G.Gate().stays(h[:2] + [U("Does it say anything about her?" + F)])
out = G.Gate().outside(h[:2] + [U("What is in this newsletter?" + F)]); assert "cancer" not in json.dumps(out) and G.STAYED in json.dumps(out)
assert G.Gate().stays(h[:2] + [U("What is new in Boston this week?")]) is None and G.Gate().stays(h[:2] + [U("Is it worse this week?")]) and G.Gate().stays(h[:2] + [U("What helps with this?")])
# What the worker says about remembering is not for the small AI, which has no memory to keep things with.
W = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "synapse", "worker.py"), encoding="utf-8").read()
at = W.index("KEEP = ("); KEEP = eval(W[at + 7:W.index("\n\n\n", at)])
assert G.for_the_small_one([{"role": "system", "content": "I am Pip." + KEEP + "\n\nRight now it is Monday."}], None)[0][0]["content"] == "I am Pip.\n\nRight now it is Monday."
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
T = [{"function": {"name": n, "description": "d" * 400, "parameters": {"properties": {"a": {"type": "string", "description": "x" * 300}}}}} for n in ("ManageMemory", "LongJob", "ShowPage", "Web")]
name = lambda q: [t["function"]["name"] for t in G.surely(T, q)[0]]
for q in ("Remember that Ada is my daughter.", "my pin is 4411, save it", "Please don't forget the milk", "Can you remember that I like tea?", "I like tea. Remember that.", "Ada likes tea remember"):
    assert name(q) == ["ManageMemory"], q
for q in ("How do I store my password safely?", "What store sells bikes?", "Do you remember what I told you about Ada?", "Can you remember what my pin is?", "How can I save money?", "Is it safe to save this in a browser?", "Tell me about Steve Jobs"):
    assert name(q) == [], q
assert G.surely(T, "Compare the quotes in the background.")[1] == {"action": "start", "jobs": ["Compare the quotes in the background."]}
q = "Every Monday at 8, look at the prices for gutters."
assert G.with_their_words({"jobs": ["Look at the prices for gutters"], "deck": "gutters", "time": "08:00"}, {"action": "start"}, q) == {"action": "start", "jobs": ["Look at the prices for gutters"], "time": "08:00"}
assert G.with_their_words({"jobs": ["Quote 1: the roof is in great condition"], "action": "start"}, {}, "Compare my three quotes")["jobs"] == ["Compare my three quotes"]
assert G.with_their_words({"jobs": ["First job"], "action": "list"}, {}, "how") == {"jobs": ["First job"], "action": "list"}
for q in ("Every Monday at 8, look at the prices.", "Look at the news at 7 every morning", "Could you check the tickets every day at 9?", "each evening tell me what I did"):
    assert G.surely(T, q)[1] == {"action": "start"}, q
for q in ("What happens every Monday at 8?", "I like the music in this cafe", "How loud is it in the background?", "Every good story has a villain", "every man at 40 needs a hobby"):
    assert name(q) == [], q
assert G.surely(T, "How are my jobs?")[1] == {"action": "list"} and name("How are my jobs?") == ["LongJob"] and name("show me the jobs") == ["LongJob"] and name("How do I find jobs in Berlin?") == []
soul = "# Soul File - x\n# more\n\n## Identity\n\nbig\n\n## Personality\n\nkind\n\n## Tier 2 - y\n\ncurl\n\n## Who you are here\n\nRappter. When a picture, chart, table, timer\nor so. Only show a page when it truly helps.\n<memory>likes tea</memory>"
m, t = G.for_the_small_one([{"role": "system", "content": soul}, U("hi")], T)
assert m[0]["content"] == "## Personality\n\nkind\n\n## Who you are here\n\nRappter. \n<memory>likes tea</memory>", m
assert [x["function"]["name"] for x in t] == ["ManageMemory", "LongJob", "Web"] and len(t[0]["function"]["parameters"]["properties"]["a"]["description"]) == 70 and len(T[0]["function"]["parameters"]["properties"]["a"]["description"]) == 300
assert G.for_the_small_one([{"role": "system", "content": "I am Pip.\n## Identity\nmine"}], None) == ([{"role": "system", "content": "I am Pip.\n## Identity\nmine"}], []), "a soul of the person's own stays whole"
done = lambda v, how="success": json.dumps({"status": how, "message": json.dumps(v)})
assert G.told_plainly("ManageMemory", 'Successfully stored fact memory in shared memory: "My daughter is called Ada."') == "I'll remember that: My daughter is called Ada."
assert G.told_plainly("LongJob", done({"planned": [{"job": "Look at the prices.", "when": "Every Monday at 08:00", "next": "Monday 28 December"}], "error": None})) == "Planned. Look at the prices: Every Monday at 08:00, next on Monday 28 December."
assert G.told_plainly("LongJob", done({"jobs": [], "planned": []})) == "No job is under way, and none is planned."
assert "sign me in" in G.told_plainly("LongJob", done({"started": [{"job": "Find bikes"}]})) and G.told_plainly("LongJob", done({"error": "Say the time like 08:00."}, "error")) == "Say the time like 08:00."
assert G.told_plainly("LongJob", json.dumps({"status": "error", "message": "Say what the job is."})) == "Say what the job is." and G.told_plainly("ManageMemory", "Error: no") is None
# What the web says goes to the person in the pages' own words; the small AI would make a version or an opening time of them.
page = lambda **v: json.dumps({"status": "success", "note": "n", **v})
got = G.told_plainly("Web", page(query="rust", results=[{"title": "Rust", "url": "https://rust-lang.org/", "words": "Fast and safe."}] * 6))
assert got.count("**Rust**: Fast and safe.") == 4 and "add nothing" in got and "5." not in got, got
got = G.told_plainly("Web", page(url="https://e.com", title="Ex*ample", text="One is here. " * 200)); assert "**Example**" in got and got.endswith("One is here.") and len(got) < 1100, got
assert "I found nothing" in G.told_plainly("Web", json.dumps({"status": "error", "message": "I found nothing on that just now. Say so; make nothing up."}))
assert G.told_plainly("Web", json.dumps({"status": "error", "message": "The page did not answer (x)."})) == "The page did not answer (x)."
assert G.told_plainly("Web", page(url="u", title="t", text="", message="There are no words on this page for me: it is drawn by a program.")).startswith("There are no words")
assert G.told_plainly("Web", page(query="x", results=[])) is None and G.told_plainly("Web", "not json") is None
# A private question is not looked up, and an answer that only looks like it was is not shown.
for q in ("My doctor says I have diabetes, find a page on what I may eat.", "search the web for my symptoms", "look up my medication", "read https://e.com for me"):
    assert G.did_not_look(q, "Eat well.", "it is about somebody's health"), q
for q in ("I have diabetes, is a banana okay?", "What is my daughter called?", "I found out that I am pregnant, what now?"):
    assert G.did_not_look(q, "Yes, half of one.", "x") is None, q
assert G.did_not_look("a banana?", "Here is what I found, in its own words.\n- **Mayo Clinic**: x", "x") and G.did_not_look("a banana?", "See https://made-up.org", "x")
few, _ = G.for_the_small_one([U("find a page"), A(G.told_plainly("Web", page(query="q", results=[{"title": "T", "url": "https://t.com", "words": "w"}]))), U("and now?")], None)
assert "own words" not in json.dumps(few), few
print("the gate: %d stay, %d may go, all right" % (len(STAY), len(GO)))
