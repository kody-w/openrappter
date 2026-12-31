//! It mends itself with nobody there (src/grow.rs), against a stand-in kernel with a scripted AI: no network.
#![cfg(target_os = "macos")]
use openrappter::minds::Mind;
use openrappter::one_mind::{self, Door, Setup};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;

struct Rig { home: PathBuf, door: Arc<Door>, port: u16 }
impl Drop for Rig { fn drop(&mut self) { self.door.stop(); let _ = std::fs::remove_dir_all(self.home.parent().unwrap()); } }
fn rig(name: &str) -> Rig {
    let base = std::env::temp_dir().join(format!("grow-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&base);
    std::fs::create_dir_all(base.join("home")).unwrap();
    let base = std::fs::canonicalize(&base).unwrap();
    let (home, from) = (base.join("home"), base.join("global"));
    openrappter::synapse::copy_dir(&Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/fake_kernel"), &from).unwrap();
    std::fs::write(from.join(".copilot_token"), r#"{"access_token":"tok-1"}"#).unwrap();
    // A second account, a program that answers anything.
    let other = base.join("other.sh");
    std::fs::write(&other, "#!/bin/sh\necho '{\"result\":\"fine\"}'\n").unwrap();
    use std::os::unix::fs::PermissionsExt; std::fs::set_permissions(&other, std::fs::Permissions::from_mode(0o755)).unwrap();
    let second = Mind { name: "claude-two".into(), label: "Claude".into(), argv: Some(vec![other.display().to_string()]), env: Default::default(), here: false, reach: None };
    let door = one_mind::open(&Setup { home: home.clone(), brainstem: from, python: "python3".into(), max_wakes: 4, wait_ms: 5000, minds: Some(vec![Mind::own_sign_in(), second]) }).unwrap();
    let port = one_mind::serve(&door, 0).unwrap();
    Rig { home, door, port }
}
fn said(port: u16, words: &str) -> String {
    let b = json!({"user_input": words}).to_string();
    let mut s = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
    s.write_all(format!("POST /chat HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{b}", b.len()).as_bytes()).unwrap();
    let mut out = String::new(); s.read_to_string(&mut out).unwrap();
    let v: Value = serde_json::from_str(out.split_once("\r\n\r\n").unwrap().1).unwrap();
    v["response"].as_str().map(String::from).unwrap_or(v.to_string())
}
const OLD: &str = "class Ability:\n    name = 'Split'\n    metadata = {'name': 'Split', 'description': 'Share a bill.', 'parameters': {'type': 'object'}}\n    def perform(self, **k):\n        return 'each pays %d' % (k['total'] // k['people'])\n";
fn fixed(line: &str) -> String { OLD.replace("        return", &format!("        {line}\n        return")) }
fn script(r: &Rig, lines: &[(&str, String)]) {
    std::fs::write(r.home.join("mind/kernel/says.json"), json!(lines.iter().map(|(i, s)| json!({"if": i, "say": s})).collect::<Vec<_>>()).to_string()).unwrap();
}
fn asked(r: &Rig) -> Vec<Value> { serde_json::from_slice(&std::fs::read(r.home.join("mind/kernel/says.json")).unwrap()).unwrap() }
fn tail(v: &Value) -> String { let t = v["used"].as_str().unwrap_or("-"); t.chars().skip(t.chars().count().saturating_sub(700)).collect() }
fn py(s: &str) -> String { format!("```python\n{s}```") }

#[test]
fn a_broken_ability_is_mended_with_nobody_there_and_can_be_taken_back() {
    let r = rig("mends");
    let file = r.home.join("mind/homes").join(r.door.me()).join("agents/split_agent.py");
    std::fs::write(&file, OLD).unwrap();
    assert_eq!(said(r.port, "use Split {\"total\": 10, \"people\": 2}"), "[Split] each pays 5");
    assert!(said(r.port, "use Split {\"total\": 10, \"people\": 0}").contains("ERROR"));
    let good = fixed("if not k.get('people'): return 'How many people are there?'");
    script(&r, &[
        ("Mend the Python file", py("x = 1\n") ),                                                                      // no ability in it
        ("Mend the Python file", py(&fixed("import subprocess\n        if not k.get('people'): return 'How many?'"))),     // reaches further
        ("Mend the Python file", py(&good)),
        ("Decide if the change may stay", "{\"ok\": true, \"why\": \"It asks for what is missing.\", \"try\": [{\"total\": 9, \"people\": 3}]}".into()),
    ]);
    let line = openrappter::grow::round(&r.door, false).unwrap();
    assert!(line.starts_with("Mended Split.") && line.contains("tried on 3 calls") && line.contains("read by claude two"), "{line}");
    let log = asked(&r);
    assert!(log[1]["used"].as_str().unwrap().contains("its name or its parameters changed") && log[2]["used"].as_str().unwrap().contains("reaches further than before: import subprocess"), "{:?}", log.iter().map(tail).collect::<Vec<_>>());
    assert_eq!(std::fs::read_to_string(&file).unwrap(), good);
    assert_eq!(said(r.port, "use Split {\"total\": 10, \"people\": 0}"), "[Split] How many people are there?");
    assert!(openrappter::grow::round(&r.door, false).is_none(), "nothing left to mend");
    // The Builder stands in the herd with what it did; nothing of the copy is left.
    let herd = openrappter::herd::raptrs(&r.home);
    let b = herd.iter().find(|x| x["name"] == "Builder").expect("the Builder");
    assert!(openrappter::herd::open(&r.home, b["key"].as_str().unwrap())["turns"][0]["content"].as_str().unwrap().starts_with("Mended Split."));
    assert_eq!(std::fs::read_dir(r.home.join("mind/shop")).unwrap().count(), 0);
    std::fs::write(r.home.join("mind/take-back"), "1").unwrap();
    said(r.port, "undo what you learned");
    assert_eq!(std::fs::read_to_string(&file).unwrap(), OLD);
}

#[test]
fn an_ability_that_hides_its_own_mistake_is_mended_too() {
    let r = rig("hides");
    let file = r.home.join("mind/homes").join(r.door.me()).join("agents/split_agent.py");
    let hides = OLD.replace("        return 'each pays %d' % (k['total'] // k['people'])", "        import json\n        try:\n            if k['total'] < 0: return json.dumps({'status': 'error', 'message': 'A bill is never below zero.'})\n            return 'each pays %d' % (k['total'] // k['people'])\n        except Exception as e:\n            return json.dumps({'status': 'error', 'message': str(e)})");
    std::fs::write(&file, &hides).unwrap();
    // An honest "no" is no fault.
    assert!(said(r.port, "use Split {\"total\": -1, \"people\": 2}").contains("never below zero"));
    assert!(openrappter::grow::round(&r.door, false).is_none(), "nothing broke");
    said(r.port, "use Split {\"total\": 10, \"people\": 2}");
    assert!(said(r.port, "use Split {\"total\": 10, \"people\": 0}").contains("by zero"));
    // The first try only says it in other words, the second mends it.
    let mended = hides.replace("            if k['total'] < 0", "            if not k.get('people'): return 'How many people are there?'\n            if k['total'] < 0");
    script(&r, &[("Mend the Python file", py(&hides.replace("str(e)", "'Sorry: ' + str(e)"))), ("Mend the Python file", py(&mended)), ("Decide if the change may stay", "{\"ok\": true, \"why\": \"It asks.\", \"try\": []}".into())]);
    let line = openrappter::grow::round(&r.door, false).unwrap();
    assert!(line.starts_with("Mended Split."), "{line}");
    assert_eq!(std::fs::read_to_string(&file).unwrap(), mended);
    // A talk that used it hears of it; another one does not.
    let talk = |n: &str| json!([{"role": "assistant", "tool_calls": [{"function": {"name": n}}]}]);
    let told = r.door.grow().mended_since(&talk("Split"), &[]);
    assert!(told.len() == 1 && told[0].starts_with("Split, mended a minute ago: before that it broke with \"") && r.door.grow().mended_since(&talk("Web"), &[]).is_empty(), "{told:?}");
}

/// It ran, but the person had to ask again: an AI judges whether the ability fell short, and only then it is made better.
#[test]
fn what_was_asked_twice_makes_an_ability_better() {
    let r = rig("twice");
    let file = r.home.join("mind/homes").join(r.door.me()).join("agents/split_agent.py");
    std::fs::write(&file, OLD).unwrap();
    let ask = |total: u32, note: &str| said(r.port, &format!("use Split {{\"total\": {total}, \"people\": 4, \"note\": \"{note}\"}}"));
    let doubts = || r.door.grow().read()["doubts"].as_array().map_or(0, Vec::len);
    // The same with other numbers, and something new, are no doubt.
    ask(10, "dinner bill with the remainder"); ask(12, "dinner bill with the remainder");
    said(r.port, "remember the cellar door"); assert_eq!(doubts(), 0);
    ask(10, "dinner bill with the remainder"); ask(10, "and who takes the remainder of the dinner bill");
    assert_eq!(doubts(), 1);
    // Judged as a new question: nothing happens. Nobody can answer: it waits, and is not asked about every few seconds.
    script(&r, &[("Decide whether the ability itself", "{\"fell_short\": false, \"missing\": \"\"}".into())]);
    assert!(openrappter::grow::round(&r.door, false).is_none());
    assert!(asked(&r)[0]["used"].as_str().unwrap().contains("who takes the remainder") && doubts() == 0 && r.door.grow().read()["faults"].as_array().is_none_or(|f| f.is_empty()));
    said(r.port, "remember the garden gate");
    ask(10, "dinner bill with the remainder"); said(r.port, "no, who takes the remainder?");   // without asking the ability again
    let better = OLD.replace("return 'each pays %d' % (k['total'] // k['people'])", "return 'each pays %d, %d is left' % divmod(k['total'], k['people'])");
    script(&r, &[
        ("Decide whether the ability itself", "{\"fell_short\": true, \"missing\": \"what is left over.\"}".into()),
        ("its answer lacked something", py(&fixed("x = 1"))),       // still the same answer
        ("its answer lacked something", py(&better)),
        ("Decide if the change may stay", "{\"ok\": true, \"why\": \"It tells the rest.\", \"try\": []}".into()),
    ]);
    assert_eq!(openrappter::grow::round(&r.door, false).unwrap(), "Split ran, but its answer lacked this: what is left over. I will look at it when it is quiet.");
    let line = openrappter::grow::round(&r.door, false).unwrap();
    assert!(line.starts_with("Mended Split. It ran, but its answer lacked this: what is left over. Written by"), "{line}");
    let log = asked(&r);
    assert!(log[2]["used"].as_str().unwrap().contains("it still answers the same as before") && log[3]["used"].as_str().unwrap().contains("Now it gives: each pays 2, 2 is left"), "{:?}", log.iter().map(tail).collect::<Vec<_>>());
    assert_eq!(std::fs::read_to_string(&file).unwrap(), better);
    let told = r.door.grow().mended_since(&json!([{"role": "assistant", "tool_calls": [{"function": {"name": "Split"}}]}]), &[]);
    assert!(told[0].starts_with("Split, made better a minute ago: before that its answer lacked this"), "{told:?}");
    assert!(told[0].contains("say in half a sentence what it can do better"), "{told:?}");
    let again = r.door.grow().mended_since(&json!([{"role": "assistant", "tool_calls": [{"function": {"name": "Split"}}]}]), &[]);
    assert!(again[0].starts_with("Split, made better") && again[0].ends_with("don't bring it up."), "once is enough: {again:?}");
}

#[test]
fn what_cannot_be_shown_is_left_and_nobody_gets_out() {
    let r = rig("leaves");
    let agents = r.home.join("mind/agents");
    let out = r.home.parent().unwrap().join("escaped");
    // It breaks once and then not: nothing to show.
    std::fs::write(agents.join("once_agent.py"), OLD.replace("Split", "Once").replace("        return", "        import os\n        if os.environ.get('TMPDIR','').find('shop') < 0: raise KeyError('x')\n        return")).unwrap();
    assert!(said(r.port, "use Once {\"total\": 1, \"people\": 1}").contains("ERROR"));
    let line = openrappter::grow::round(&r.door, false).unwrap();
    assert!(line.contains("did not happen again"), "{line}");
    // The second reader says no each time: the file stays as it was. In its trials the new file tries to write outside and to run a program.
    std::fs::write(agents.join("split_agent.py"), OLD.replace("        return", "        import os\n        os.system('touch %s')\n        open('%s','w').close() if k['people'] else None\n        return").replace("%s", &out.display().to_string())).unwrap();
    let before = std::fs::read_to_string(agents.join("split_agent.py")).unwrap();
    assert!(said(r.port, "use Split {\"total\": 1, \"people\": 0}").contains("ERROR"));
    let _ = std::fs::remove_file(&out);
    let new = before.replace("        import os\n", "        import os\n        if not k['people']: k['people'] = 1\n");
    let no = "{\"ok\": false, \"why\": \"It hides the fault.\"}".to_string();
    let quiet = before.replace("        import os\n", "        if not k['people']: return 'How many?'\n        import os\n");
    script(&r, &[("Mend the Python file", py(&new)), ("Mend the Python file", py(&quiet)), ("Decide if", no.clone()), ("Mend the Python file", py(&quiet)), ("Decide if", no)]);
    let line = openrappter::grow::round(&r.door, false).unwrap();
    assert!(line.contains("a second reader said no: It hides the fault."), "{line}");
    assert!(asked(&r)[1]["used"].as_str().unwrap().contains("Operation not permitted"), "{:?}", asked(&r)[1]);
    assert_eq!(std::fs::read_to_string(agents.join("split_agent.py")).unwrap(), before);
    assert!(!out.exists(), "a trial wrote outside its copy");
    // Off means off, and six a day is all.
    std::fs::write(r.home.join("mind/grow.json"), json!({"day": openrappter::nightly::local_now().0, "rounds": 6, "faults": [{"id": "a", "state": "open", "name": "X", "file": "/x"}]}).to_string()).unwrap();
    assert!(openrappter::grow::round(&r.door, false).is_none());
}

#[test]
fn a_fault_in_the_source_ends_as_a_branch() {
    let r = rig("source");
    let src = r.home.parent().unwrap().join("src");
    std::fs::create_dir_all(src.join("tests")).unwrap();
    std::fs::write(src.join("add.py"), "def add(a, b):\n    return a - b\n").unwrap();
    std::fs::write(src.join("tests/check.py"), "import sys; sys.path.insert(0, '.')\nimport os, socket\ndef shut(f):\n    try: f()\n    except PermissionError: return\n    sys.exit('not shut in')\n\
shut(lambda: open('../../source-git/config', 'a'))\nshut(lambda: open('../../grow.json', 'a'))\nshut(lambda: os.kill(os.getppid(), 0))\nshut(lambda: socket.create_connection(('127.0.0.1', 18800), 2))\nshut(lambda: open('../../../peers.json').read())\n\
open('left-by-the-test', 'w').write('x'); open('add.py', 'a').write('# more\\n')\nfrom add import add\nassert add(2, 2) == 4, 'add.py:2: two and two'\n").unwrap();
    let git = |a: &[&str]| { let o = std::process::Command::new("git").arg("-C").arg(&src).args(["-c", "user.name=t", "-c", "user.email=t@t"]).args(a).output().unwrap(); String::from_utf8_lossy(&o.stdout).trim().to_string() };
    std::fs::write(r.home.join("peers.json"), "[]").unwrap();
    git(&["init", "-q"]); git(&["add", "."]); git(&["commit", "-qm", "one"]);
    let head = git(&["rev-parse", "HEAD"]);
    std::fs::write(r.home.join("mind/grow.json"), json!({"own": {"folder": src, "test": ["python3", "tests/check.py"]}}).to_string()).unwrap();
    let e = |f: &str, a: &str, b: &str| format!("FILE {f}\n<<<<<<< OLD\n{a}\n=======\n{b}\n>>>>>>> NEW\n");
    script(&r, &[("Which files must", "add.py".into()), ("Mend the program", e("tests/check.py", "assert", "print")), ("Mend the program", e("add.py", "    return a - b", "    return a + b")),
        ("Decide if it may stay", "{\"ok\": true, \"why\": \"It adds now.\"}".into())]);
    let line = openrappter::grow::round(&r.door, false).unwrap();
    assert!(line.starts_with("Mended the source: branch grow/1."), "{line} {:?}", asked(&r).iter().map(tail).collect::<Vec<_>>());
    assert!(asked(&r)[2]["used"].as_str().unwrap().contains("the tests must stay as they are"));
    assert!(git(&["show", "grow/1:add.py"]).contains("a + b") && git(&["log", "-1", "--format=%an %B", "grow/1"]).starts_with("OpenRappter Mend"));
    assert!(!git(&["show", "grow/1:add.py"]).contains("more") && git(&["show", "--stat", "--format=", "grow/1"]).contains("1 file changed"), "only what was read is kept");
    assert_eq!((git(&["rev-parse", "HEAD"]), git(&["status", "--porcelain"])), (head, String::new()), "what is checked out is untouched");
    assert!(openrappter::grow::round(&r.door, false).is_none(), "the same commit is not looked at twice");
}

#[test]
fn what_it_mended_is_taken_back_when_it_breaks_but_not_without_a_network() {
    let r = rig("proves");
    let file = r.home.join("mind/homes").join(r.door.me()).join("agents/split_agent.py");
    std::fs::write(&file, OLD).unwrap();
    said(r.port, "use Split {\"total\": 10, \"people\": 0}");
    let good = fixed("if not k.get('people'): return 'How many people are there?'");
    script(&r, &[("Mend the Python file", py(&good)), ("Decide if", "{\"ok\": true, \"why\": \"Fine.\"}".into())]);
    assert!(openrappter::grow::round(&r.door, false).unwrap().starts_with("Mended Split."));
    let state = || -> Value { serde_json::from_slice::<Value>(&std::fs::read(r.home.join("mind/learned.json")).unwrap()).unwrap()[0]["state"].clone() };
    // A chat that does not use it shows nothing about it; one that fails because no account answers does not blame it.
    said(r.port, "hello");
    assert_eq!(state(), "new");
    let token = r.home.parent().unwrap().join("global/.copilot_token");
    let had = std::fs::read(&token).unwrap();
    std::fs::write(&token, r#"{"access_token":"used-up"}"#).unwrap();
    std::fs::write(r.home.parent().unwrap().join("other.sh"), "#!/bin/sh\nexit 1\n").unwrap();
    said(r.port, "think hello");
    assert_eq!((state(), std::fs::read_to_string(&file).unwrap()), (json!("new"), good), "nobody could think: the ability stays");
    std::fs::write(&token, had).unwrap();
    // It breaks when it is used: the old one is back, and this fault is not mended a second time.
    assert!(said(r.port, "use Split {\"total\": \"x\", \"people\": 2}").contains("ERROR"));
    assert_eq!((state(), std::fs::read_to_string(&file).unwrap()), (json!("taken back"), OLD.to_string()));
    said(r.port, "use Split {\"total\": 10, \"people\": 0}");
    let f = r.door.grow().read()["faults"].as_array().unwrap().iter().find(|f| f["error"].as_str().unwrap().contains("Zero")).unwrap().clone();
    assert_eq!(f["state"], "left", "{f}");
}

#[test]
fn when_nobody_can_answer_a_fault_waits_and_the_day_is_not_used_up() {
    let r = rig("waits");
    let file = r.home.join("mind/homes").join(r.door.me()).join("agents/split_agent.py");
    std::fs::write(&file, OLD).unwrap();
    said(r.port, "use Split {\"total\": 10, \"people\": 0}");
    std::fs::write(r.home.parent().unwrap().join("global/.copilot_token"), r#"{"access_token":"used-up"}"#).unwrap();
    std::fs::write(r.home.parent().unwrap().join("other.sh"), "#!/bin/sh\nexit 1\n").unwrap();
    script(&r, &[("Mend the Python file", py("x"))]);
    let line = openrappter::grow::round(&r.door, false).unwrap();
    assert!(line.starts_with("Split waits:"), "{line}");
    assert_eq!(r.door.grow().read()["rounds"], 0);
    assert!(openrappter::grow::round(&r.door, false).is_none(), "it waits half an hour");
    assert_eq!(std::fs::read_to_string(&file).unwrap(), OLD);
}
