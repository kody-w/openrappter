"""The gate: what stays, what goes out hidden, what comes back. Run: python3 tests/gate_test.py"""
import importlib.util, json, os
s = importlib.util.spec_from_file_location("gate", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "synapse", "gate.py"))
G = importlib.util.module_from_spec(s); s.loader.exec_module(G)

STAY = ["My social is 123-45-6789, is that safe to give a landlord?", "the wifi password is hunter2horse9", "my card is 4242 4242 4242 4242",
        "I was diagnosed with diabetes last week, what now?", "What are the side effects of my medication?", "Sarah's biopsy came back, how do I help?",
        "Private: what should I get for the party?", "This is confidential. We are selling the firm.", "keep this on this Mac: we are moving in May",
        "between you and me, I want to quit", "here is the key ghp_" + "a1B2" * 9, "My mom has dementia", "my password is: hunter22", "my password is swordfish", "my password for Netflix is hunter22", "The passcode to the gate was bluebird",
        "Here is my letter to the board. Don't send this.", "Draft a reply to my lawyer, but don't send this to any AI outside", "Write a poem from it. Never send this off my computer", "Draft an answer. Don't share it", "Draft it, don't send it yet. This is confidential.",
        "my social security number is 123456789", "SSN 123 45 6789, is it safe?", "I'm pregnant, which cheeses are fine?"]
GO = ["Can you draft a reply to the client email in inbox/acme.txt using my notes? Don't send it yet, just leave it for me.", "Draft a quick reply to Alex, who asked what 3 icons cost. Don't send it.", "Mail Sam the plan, but do not send it until I say so",
      "What did Steve Jobs do in 1984?", "Is $200 enough for dinner for 8?", "Write a confidentiality agreement template", "How do password managers work?",
      "What is the capital of France?", "remember my launch is Friday", "What is cancer research?", "Explain token: never expires", "Which hospital is the biggest in the world?",
      "What's 4111 plus 9?", "Is anxiety common in cats?", "call me at 555-123-4567", "Build a private API in Rust", "The order is 1234567890123", "my password is wrong", "my password is not working", "Is my password for Netflix too short?", "What is a password: explain", "The social network has 123456789 users"]
for t in STAY: assert G.private(t), t
for t in GO: assert not G.private(t), (t, G.private(t))
assert G.private("call me at 555-123-4567", strict=True)
# A number for a telephone, and what only looks like one.
def hides_a_phone(t): return "[PHONE_" in json.dumps(G.Gate().outside([{"role": "user", "content": t}]))
for t in ("+44 20 7946 0958", "+33 1 23 45 67 89", "+49 (30) 1234567", "+1 555.123.4567", "+4915112345678", "+47 22 12 34 56"): assert hides_a_phone("Ring " + t + " at six"), t
for t in ("The index is up +2.35% and the fund +12.75%", "It went +1500 this week", "Meet at 9 UTC +0530", "Shift it by +0.25", "They won by +100 points", "+3 -4 +5 = 4", "from +10 to +20 to +30 degrees"): assert not hides_a_phone(t), t
def hides_a_code(t): return "[SECRET_" in json.dumps(G.Gate().outside([{"role": "user", "content": t}]))
assert not hides_a_code("Door number 1234 on Oak Street") and hides_a_code("the door code is 4821") and hides_a_code("alarm combination 77 12 40")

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
# A letter says "your"; a contract that names such things as well does not.
for t in ("your blood test shows that your diabetes is under control", '{"text": "Hill Clinic\\nPatient: Ada Fern\\nGlucose 99"}', "We planned your knee surgery for May 3", "Your prescription is ready"):
    m[2]["content"] = t; assert G.Gate().stays(m), t
for t in ("You can end this contract if your medical condition no longer allows training", "Ask your doctor before you start", "Your test results are in the learning app", "This policy pays for your medications up to $500"):
    m[2]["content"] = t; assert G.Gate().stays(m) is None, t
# One such letter among many papers stays here, and the question about the others goes out.
many = [{"file": "bill%d.pdf" % n, "text": "Water, $%d" % n} for n in range(5)] + [{"file": "letter.pdf", "text": "Dear Ada, your biopsy was clear."}]
m[2]["content"] = json.dumps({"read": many}); g = G.Gate(); sent = json.dumps(g.outside(m))
assert g.stays(m) is None and "biopsy" not in sent and "Water, $4" in sent and "letter.pdf" in sent, sent
m[2]["content"] = json.dumps({"read": many[-1:]}); assert G.Gate().stays(m)
m[2]["content"] = "Patient: my biopsy is on Monday"
call["tool_calls"][0]["function"]["name"] = "HackerNews"; assert G.Gate().stays(m) is None
assert G.Gate("here").stays([U("hi")]) and G.Gate("strict").stays([U("mail a@example.com")])
assert G.tools_here([{"function": {"name": "ManageMemory"}}, {"function": {"name": "Web"}}], "remember my pin is 4411") == [{"function": {"name": "ManageMemory"}}]
assert G.tools_here([{"function": {"name": "ManageMemory"}}], "what is it") == []
# A Wi-Fi sign is made here without any AI; its password never leaves, and a question about it makes none.
w = G.wifi_sign("a sign for the guest room with our wifi. it is called Fern House, the password is blue-door-7")
assert w["scan"] == "WIFI:T:WPA;S:Fern House;P:blue-door-7;;" and w["text"] == "# Wi-Fi\nFern House\nPassword: blue-door-7" and w["sign"], w
assert G.wifi_sign("the password is a:b;c!", "a sign with our wifi, the network is Oak")["scan"] == "WIFI:T:WPA;S:Oak;P:a\\:b\\;c!;;"
assert "What is your Wi-Fi called?" in G.wifi_sign("the password is blue-door-7", "a sign for our wifi")
assert G.wifi_sign("what is the wifi password on the card?") is None and G.wifi_sign("my password is hunter22 for the bank") is None
# One password is one value, wherever it stands in what an ability hands back.
g = G.Gate(); s = g.outside([{"role": "user", "content": "read it"}, {"role": "tool", "content": json.dumps({"text": "Wi-Fi\nPassword: blue-door-7\n[a code, and says: the Wi-Fi Fern, password: blue-door-7]"})}])
assert list(g.back.values()) == ["blue-door-7"] and "blue" not in str(s), g.back
# A file made in private has a number out there and no name; it comes back whole, also when the answer comes in pieces.
g = G.Gate(); g.made_here(["My HIV letter.docx", "Müller \"x\".pdf"])
t = g.tools([{"function": {"name": "ReadFile", "description": "They have: My HIV letter.docx; bill.pdf", "enum": ["My HIV letter.docx", "Müller \"x\".pdf"]}}]); assert "HIV" not in str(t) and "[FILE_1].docx; bill.pdf" in t[0]["function"]["description"] and t[0]["function"]["enum"][1] == "[FILE_2].pdf", t
sent = g.outside([{"role": "user", "content": "my hiv letter please, as a Word file"}, {"role": "tool", "tool_call_id": "1", "content": '{"status": "success", "made": "My HIV letter.docx"}'}, {"role": "assistant", "content": "It is written."}, {"role": "user", "content": "what did you make?"}])
assert "HIV" not in str(sent) and "A file was made there: [FILE_1].docx" in sent[1]["content"], sent
back = g.put_back({"choices": [{"message": {"content": "**[FILE_1].docx**", "tool_calls": [{"function": {"arguments": '{"file": "[FILE_2].pdf"}'}}]}}]})["choices"][0]["message"]
assert back["content"] == "**My HIV letter.docx**" and json.loads(back["tool_calls"][0]["function"]["arguments"])["file"] == "Müller \"x\".pdf", back
got = list(g.piece_by_piece([("delta", c) for c in "I made [FILE_1].docx, [x] and [1]."] + [("done", {"message": {"content": "[FILE_1].docx"}})]))
assert "".join(w for k, w in got if k == "delta") == "I made My HIV letter.docx, [x] and [1]." and got[-1][1]["message"]["content"] == "My HIV letter.docx", got
many = [{"function": {"name": "MakeFile", "parameters": {"type": "object", "properties": dict.fromkeys(["kind", "name", "text", "rows", "sheets", "letters", "photo"], {}), "required": ["kind"]}}}]
f = lambda asked: G.few_fields(many, asked)[0]["function"]["parameters"]
assert f("a letter as a Word file")["required"] == ["kind", "name", "text"] == list(f("a letter as a Word file")["properties"]) and f("my costs as an Excel table")["required"] == ["kind", "name", "rows"]
file_ = [{"function": {"name": "MakeFile"}}, {"function": {"name": "Web"}}]
assert G.makes_here(file_, "write a letter to my doctor about my surgery as a Word file") == file_[:1] and G.makes_here(file_, "my son has a surgery on Monday") == []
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
# With no account: times as people mean them, sums counted, and what it is said plainly.
for said, is_ in (("every Friday at 4 water the plants", "16:00"), ("every day at 7", "07:00"), ("at 7 in the evening", "19:00"), ("tomorrow at 6 in the morning", "06:00"), ("at 5pm", "17:00"), ("at 12 am", "00:00"), ("every day at 04:00", "04:00"),
                  ("at 8:30 p.m. call Ann", "20:30"), ("wake me at 6", "06:00"), ("at 11 at night", "23:00"), ("at noon", "12:00"), ("every Monday", None), ("at 14:15", "14:15"), ("at 3:30", "15:30"), ("at 12", "12:00")):
    assert G.clock(said) == is_, (said, G.clock(said))
assert G.with_their_words({"action": "start", "time": "04:00", "jobs": ["water the plants"]}, {}, "every Friday at 4 water the plants")["time"] == "16:00"
for said, is_ in (("How much is 17.5% of 1240?", "217"), ("what is 17 times 23", "391"), ("12 + 30", "42"), ("$1,450 x 12", "17,400"), ("(3+4)*2 =", "14"), ("10 divided by 4", "2.5"), ("what's 1/3", None), ("10 / 3?", "3.333333"), ("0.1+0.2", "0.3")):
    got = G.sum_of(said); assert got is not None and (is_ is None or "**%s**" % is_ in got), (said, got)
for said in ("2026-12-24", "555-1234", "24/7", "9**9", "how much is a flight to Rome?", "1/0", "12", "call 617-555-0100", "is 3 + 4 enough for us?", "__import__"): assert G.sum_of(said) is None, said
for said in ("What can you do?", "hi, what can you do for me?", "Help!", "How do I get better answers from you?", "how do I sign in?", "Why are you so slow?"): assert "Sign in" in (G.about_itself(said) or ""), said
for said in ("What can you do about my rent?", "help me write a letter", "What is a better way to cook rice?", "good morning"): assert G.about_itself(said) is None, said
made = lambda name, **k: G.told_plainly(name, json.dumps({"status": "success", "made": "Letter.docx", **k}))
assert "Letter.docx" in made("MakeFile") and "who it goes to" in made("DraftMail", **{"no address": "x"}) and "- new row 4" in made("ChangeFile", changed=["new row 4"]) and G.told_plainly("MakeFile", '{"status": "error", "message": "Hand me the text"}') is None
tools = [{"function": {"name": n}} for n in ("MakeFile", "ReadFile", "LongJob", "ManageMemory")]
only = lambda asked: ([t["function"]["name"] for t in G.surely(tools, asked)[0]], G.surely(tools, asked)[1])
assert only("Write my landlord a letter that the heating is broken, as a Word file.")[0] == ["MakeFile"] and only("Make me an Excel table of my costs")[0] == ["MakeFile"] and only("what is a pdf file?")[0] == [] and only("write a poem about a word")[0] == []
note = "What does it say? (Note: the person handed you with this: letter 2.v1.txt. Read it with ReadFile before you say what is in it)"
assert only(note) == (["ReadFile"], {"file": "letter 2.v1.txt"}) and only(note.replace("letter 2", "a.txt; letter 2"))[0] == [] and only(note.replace("letter 2.v1.txt", "the folder bills with 3 files"))[0] == []
assert G.handed(tools, note) == ["letter 2.v1.txt"] and G.handed(tools, note.replace("letter 2", "a.txt; letter 2")) == ["a.txt", "letter 2.v1.txt"]
assert G.handed(tools, note.replace("letter 2.v1.txt", "the folder bills with 3 files")) == G.handed(tools, "What does it say?") == G.handed([], note) == G.handed(tools, note.replace("letter 2", "a; b; c; letter 2")) == []
got = G.only_that_file([{"role": "system", "content": "s"}, {"role": "user", "content": "old"}, {"role": "assistant", "content": "old"}, {"role": "user", "content": "q"}, {"role": "tool", "content": json.dumps({"text": "Long. " * 2000})}])
assert [m["role"] for m in got] == ["system", "user", "tool"] and len(got[-1]["content"]) < 5100 and "more in the file" in got[-1]["content"]
for said in ("My name is Ada and I have two cats, Mio and Pip.", "hi, my name is Ada", "Call me Ada", "I live in Boston", "My daughter's birthday is May 3", "My dog is called Rex."): assert only(said)[0] == ["ManageMemory"], said
for said in ("Call me back at 5", "My name is Ada, what is yours?", "My name is Ada. Write a letter to my landlord.", "I live in fear of my inbox, help", "my birthday is not a good day", "I have a headache"): assert only(said)[0] == [], said
assert G.about_itself("ok, thank you so much!") == G.about_itself("thanks") == "You're welcome." and G.about_itself("thanks, and what is due today?") is None
rows = lambda *r: G.in_rows({"rows": [["Item", "Amount"], *r]})["rows"][1:]
want = [["Rent", 1200], ["Phone", 40], ["Food", 350], ["Total", "=SUM(B2:B4)"]]
assert rows(["Rent", 1200, "Phone", 40, "Food", 350, "=SUM(B2:B9)"]) == rows(["Rent", 1200, "Phone", 40, "Food", 350, "Total", "=SUM(B2:B9)"]) == want
assert rows(["Rent", 1200, "Phone", 40]) == [["Rent", 1200], ["Phone", 40]]
for same in ([["Rent", 1200], ["Total", "=SUM(B2:B2)"]], [["Rent", 1200, "Phone"]], [["Rent", 1200, 40, "Phone"]]): assert rows(*same) == same
assert G.in_rows({"text": "a"}) == {"text": "a"} and G.in_rows({"rows": "a|b"}) == {"rows": "a|b"}
one = [["Item", "Amount"], ["Rent", "1200", "Phone", "40", "=SUM(B2:B9)"]]; two = G.in_rows({"rows": one, "sheets": [{"name": "Costs", "rows": one}]})
assert two["rows"] == two["sheets"][0]["rows"] == [["Item", "Amount"], ["Rent", "1200"], ["Phone", "40"], ["Total", "=SUM(B2:B3)"]], two
assert rows(["Rent", "home", "Phone", "40"]) == [["Rent", "home", "Phone", "40"]]
# A paper with amounts is added up here, not by the small AI: it had called a wrong dental bill right.
bill = """HARBOR DENTAL - STATEMENT
Date of Service: Nov 18

Code   Description                Billed   Insurance   Patient
D0120  Periodic evaluation        $85.00     $85.00     $0.00
D0274  Four X-rays                $90.00     $72.00    $18.00
D2392  Filling, two surfaces     $260.00    $156.00   $104.00

Total Billed: $435.00
Total Insurance Paid: $313.00
Amount You Owe: $142.00
"""
say, odd = G.figures(bill); assert odd and '"Amount You Owe" 142.00' in say and 'under "Patient" come to 122.00. That is 20.00 too much' in say, say
say, odd = G.figures(bill.replace("142.00", "122.00")); assert not odd and "Patient comes to 122.00" in say and "say the same" in say, say
assert "1,250.00" in G.figures("Item  Cost\nRoof  $1,000.00\nDoor  $250.00\nTotal: $1,250.00")[0]
for other in ("Rent is $1,450.00, due on the 1st.\nLate fee: $50.00", "Item  Cost\nRoof  100.00\nDoor  50.00\nPaid  20.00\nTotal due: 130.00", "Item  Cost\nRoof  100.00\nDoor  50.00\nSubtotal 150.00\nTotal with tax 162.00", "Qty  Each  Line\nBread  8.00  32.00\nRoll  3.50  42.00\nTotal: 75.00", "v1.10.20 of 2026.12.25\nv1.10.21\ntotal 3", ""): assert G.figures(other) is None, other
# Medicine: the file's own lines, never a new order by the small AI, which had lost the morning pill.
pills = "Max, vet\n\n1. Soloxine: 1/2 tablet twice daily (morning and evening), on an empty stomach.\n2. Dasuquin: 1 chew once daily in the morning, with food.\nCall us with questions."
paper = lambda text: [json.dumps({"status": "success", "text": text})]
got = G.from_paper("Morning: Dasuquin. Evening: Soloxine.", "Make a morning and evening schedule", paper(pills))
assert got == G.NOT_SORTED + "\n\n- Soloxine: 1/2 tablet twice daily (morning and evening), on an empty stomach.\n- Dasuquin: 1 chew once daily in the morning, with food.", got
got = G.from_paper("The chew, in the morning.", "What does Max get with food?", paper(pills)); assert got.startswith("The chew, in the morning.\n\n" + G.AS_IT_STANDS) and "twice daily" in got
for other in ("Pancakes\n2 teaspoons baking powder\n1 cup milk", "Meeting twice a week\nBring 3 chairs", "Surgery on January 14. Do not eat after midnight."): assert G.from_paper("Fine.", "Make a list", paper(other)) == "Fine.", other
# No false alarm: something in each of these explains the difference, or it is no bill.
two = "Visit  $150.00\nLab  $80.00\n"
for fine in (two + "Plan write-off  $30.00\nTotal due: $200.00", two + "Insurance  $130.00\nAmount due $100.00", two + "Copay  $30.00\nTotal $290.00", two + "Minimum amount due $325.00", two + "Total $248.40\nAll prices plus 8% tax",
             two + "Previous balance $40.00\nTotal due $270.00", "Visit  $150.00\nFluoride  $20\nLab  $80.00\nTotal $250.00", "Visit  150.00\nFluoride  20\nLab  80.00\nAmount due 250.00", two + "Total $330.00\n(There is more in the file.)",
             "Date  Balance\n1/2  $150.00\n1/9  $230.00\nBalance due $430.00", "Test  Result\nIron  14.20\nZinc  1.00\nTotal protein 17.10", "Drug  mg\nA  2.50\nB  5.00\nTotal cholesterol 9.20"): assert G.figures(fine) is None, fine
assert G.figures(two + "Total $250.00")[0].startswith("**Something doesn't fit:** the paper says \"Total\" 250.00, but the lines come to 230.00. That is 20.00 too much.")
assert G.figures(two + "Adjustment  -$30.00\nTotal due: $200.00")[1] is False and G.figures(two + "Plan  ($30.00)\nTotal due: $200.00")[1] is False
read = [json.dumps({"status": "success", "file": "dental.txt", "text": bill})]
part = [json.dumps({"status": "success", "file": "dental.txt", "text": two + "Total $330.00", "cut": "It goes on"})]
got = G.with_figures("It is for a visit. The total is correct.", "Is the total right?", part)
assert got.startswith("I couldn't add this up for sure") and got.endswith("It is for a visit."), got
assert G.with_figures("It is for a visit.", "What is it for?", part) == "It is for a visit."
got = G.with_figures("X-rays are pictures of your teeth. The amount you owe is $142.00, which adds up correctly.", "Does it add up?", read)
assert got.startswith("**Something doesn't fit:**") and got.endswith("X-rays are pictures of your teeth."), got
assert G.with_figures("It is about teeth.", "What is it?", [read[0].replace("142.00", "122.00")]) == "It is about teeth.", "nobody asked, and nothing is wrong"
print("the gate: %d stay, %d may go, all right" % (len(STAY), len(GO)))
# For a mind with no gate of its own: a talk goes as it is, or not at all.
def ran(name, args, out): return [{"role": "assistant", "content": "", "tool_calls": [{"id": "c", "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}]}, {"role": "tool", "tool_call_id": "c", "name": name, "content": out}]
NEW = [U("Plan my week"), A("Monday first.")]
MADE_UP = "hunter2-" + "Tr0ub4dor"   # in two pieces: a scanner for real secrets reads this file too
def goes(*talk, made=()): return json.dumps(G.plain(list(talk), made))
assert G.plain([U("hello"), A("hi"), U("Plan my week")]) == [U("hello"), A("hi"), U("Plan my week")]
assert "Riga" in goes(U("Where is Ann?"), *ran("Look", {"q": "Ann"}, "in Riga"), A("In Riga."), U("And Bob?")), "what ran stays here, what was said goes"
assert "tool_calls" not in goes(U("Where is Ann?"), *ran("Look", {"q": "Ann"}, "in Riga"), A("In Riga."), U("And Bob?"))
for held, words in [
    ([U("log me in"), *ran("Login", {"password": MADE_UP}, "ok"), A("You are in, with %s." % MADE_UP)], ["hunter2"]),
    ([U("Private: I kissed Alex."), A("Lucky Alex.")], ["Alex"]),
    ([U("I was diagnosed with diabetes last week, what now?"), A("Start Metformin and walk a lot.")], ["Metformin", "diabetes"]),
    ([U("What does the letter say?"), *ran("ReadFile", {"file": "letter.pdf"}, "Your doctor prescribed Metformin for your diabetes."), A("Take Metformin twice a day.")], ["Metformin"]),
    ([U("My account is DE89 3704 0044 0532 0130 00 and my mail jane@example.com, phone +1 (555) 123-4567"), A("Noted, Jane.")], ["DE89", "jane@", "123-4567", "Jane"]),
    ([U("Make a page of it"), *ran("MakeFile", {"name": "a"}, "made divorce plan.pdf"), A("It is in divorce plan.pdf.")], ["divorce"]),
]:
    made = ["divorce plan.pdf"]
    assert G.plain([*held, U("And what should I do about it?")], made) is None, held
    out = goes(U("hello"), A("hi"), *held, *NEW, U("And on Friday?"), made=made)
    assert "Monday first." in out and "hello" in out, out
    for w in words: assert w not in out, (w, out)
for q in ["Mail jane@example.com that I am late", "my password is hunter2horse9", "Call +1 (555) 123-4567",
          "What does this say?\n\n(For this answer: the window in front says: IBAN DE89 3704 0044 0532 0130 00)"]: assert G.plain([U(q)]) is None, q
assert G.plain([U("My mom has dementia"), A("I am sorry."), *NEW, U("And what should I ask the doctor about it?")]) is not None, "that one goes on from the week"
assert G.plain([U("My mom has dementia"), A("I am sorry."), U("And what should I ask the doctor about it?")]) is None
# Both were sent before: an account number in groups of four, and a password that an ability is handed.
assert G.contacts("pay to DE89 3704 0044 0532 0130 00 today") == [("DE89 3704 0044 0532 0130 00", "ACCOUNT")]
assert not G.contacts("part AB12 3456 7890 1234 of the order")
assert G.hidden('{"user": "ann", "password": "swordfish"}') == [("swordfish", "SECRET")] and not G.hidden('{"password": "missing", "token": "what was asked for"}')
assert not G.hidden('Explain this: {"token": "swordfish"}'), "a question about code is no secret"
import subprocess, sys
told = subprocess.run([sys.executable, "-I", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "synapse", "gate.py"), "lines"], input=json.dumps(["Sam has the spare key.", "Private: I kissed Alex.", "Jane: jane@example.com", "Ann likes tea"]), capture_output=True, text=True)
assert json.loads(told.stdout) == [True, False, False, True], told
