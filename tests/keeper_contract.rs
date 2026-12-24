//! Consumer-side contract tests for RarKeeper (contracts/rar-keeper.v1.json, copied from the provider):
//! every way OpenRappter invokes `rar-keeper` is a command the contract publishes, with arguments it accepts; every
//! envelope recorded from the REAL program (fakes/rar-keeper.v1, `scripts/record_keeper.sh`) reads into what the
//! person sees; and the fake the stack tests run on answers in exactly the recorded shapes.
use openrappter::cards::decks_from;
use openrappter::keeper::{keep_from, keep_lines, parse, questions_from};
use openrappter::rappter::{holds_an_ai, rar_name};
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::path::PathBuf;
use std::process::Command;

fn root() -> PathBuf { PathBuf::from(env!("CARGO_MANIFEST_DIR")) }
fn contract() -> Value { serde_json::from_str(&std::fs::read_to_string(root().join("contracts/rar-keeper.v1.json")).unwrap()).unwrap() }
fn recorded(name: &str) -> Value {
    let t = std::fs::read_to_string(root().join(format!("fakes/rar-keeper.v1/{name}.recorded.json"))).unwrap_or_else(|_| panic!("recording {name}"));
    let e = parse(&t).unwrap_or_else(|e| panic!("{name} is a rar-keeper/1 envelope: {e:?}"));
    assert_eq!(serde_json::from_str::<Value>(&t).unwrap()["command"], json!(e.command));
    e.data
}

/// Every `run(&[...])` / `quick(&[...])` in src: the literal words, with `concat!("--", "x")` read as `--x` and any
/// non-literal argument as `<value>`.
fn invocations() -> Vec<(String, Vec<String>)> {
    let mut out = vec![];
    for e in std::fs::read_dir(root().join("src")).unwrap().flatten() {
        let p = e.path();
        if p.extension().is_none_or(|x| x != "rs") { continue; }
        let text = std::fs::read_to_string(&p).unwrap();
        for (i, _) in text.match_indices("(&[") {
            let before = &text[..i];
            if !(before.ends_with("keeper::run") || before.ends_with(" run") || before.ends_with("quick") || before.ends_with("(run")) { continue; }
            let inner = &text[i + 3..i + 3 + text[i + 3..].find(']').unwrap()];
            let words: Vec<String> = split_args(inner).into_iter().map(|a| {
                let a = a.trim();
                if let Some(lit) = a.strip_prefix('"').and_then(|x| x.strip_suffix('"')) { lit.to_string() }
                else if a.starts_with("concat!(") { a.split('"').skip(1).step_by(2).collect() }
                else { "<value>".to_string() }
            }).collect();
            if words.first().is_some_and(|w| w != "<value>") { out.push((p.file_name().unwrap().to_string_lossy().into(), words)); }
        }
    }
    out
}
fn split_args(s: &str) -> Vec<String> {
    let (mut v, mut cur, mut depth, mut q) = (vec![], String::new(), 0, false);
    for c in s.chars() {
        match c { '"' => q = !q, '(' if !q => depth += 1, ')' if !q => depth -= 1, ',' if !q && depth == 0 => { v.push(std::mem::take(&mut cur)); continue; } _ => {} }
        cur.push(c);
    }
    if !cur.trim().is_empty() { v.push(cur); }
    v
}

#[test]
fn every_invocation_is_a_published_command_with_arguments_it_accepts() {
    let c = contract();
    let cmds = c["cli"]["commands"].as_array().unwrap();
    let globals: BTreeSet<String> = c["cli"]["global_flags"].as_object().unwrap().keys().cloned().collect();
    let found = invocations();
    let named: BTreeSet<&str> = found.iter().map(|(_, w)| w[0].as_str()).collect();
    for must in ["init", "brainstem", "service", "doctor", "rars", "adopt", "deck-list", "deck-use", "summon", "carry", "log", "orphans", "undo", "needs", "decide"] {
        assert!(named.contains(must), "the scan found the {must} invocation (found {named:?})");
    }
    for (file, words) in &found {
        let spec = cmds.iter().find(|x| x["name"] == json!(words[0])).unwrap_or_else(|| panic!("{file}: `rar-keeper {}` isn't in the contract", words.join(" ")));
        let args = spec["args"].as_array().unwrap();
        let positional: Vec<&Value> = args.iter().filter(|a| a["type"] != "boolean").collect();
        let mut pos = 0;
        let mut rest = words[1..].iter().peekable();
        while let Some(w) = rest.next() {
            if let Some(flag) = w.strip_prefix("--") {
                let a = args.iter().find(|a| a["name"] == json!(flag));
                assert!(a.is_some() || globals.contains(w.as_str()), "{file}: {w} isn't an option of `{}`", words[0]);
                if a.is_some_and(|a| a["type"] != "boolean") { assert!(rest.next().is_some(), "{file}: {w} needs a value"); }
            } else {
                let a = positional.get(pos).unwrap_or_else(|| panic!("{file}: `rar-keeper {}` has more words than the contract takes", words.join(" ")));
                if let Some(d) = a["description"].as_str().filter(|d| d.contains(" | ")) {
                    if w != "<value>" { assert!(d.split(" | ").any(|x| x.trim() == w), "{file}: {w} isn't one of `{}` actions ({d})", words[0]); }
                }
                pos += 1;
            }
        }
        for a in positional.iter().skip(pos) { assert!(a["required"] != json!(true), "{file}: `rar-keeper {}` misses {}", words.join(" "), a["name"]); }
    }
}

#[test]
fn the_real_deck_list_reads_into_decks_with_their_cards() {
    // The provider's published example and the recordings all read the same way.
    let ex = contract()["cli"]["examples"]["deck-list"].clone();
    let d = decks_from(&ex);
    assert_eq!(d.len(), 1);
    assert!(d[0].active && d[0].name == "Genesis" && d[0].cards.len() == 1 && d[0].cards[0].name == "Weather", "{d:?}");
    assert!(decks_from(&recorded("deck-list.empty")).is_empty());
    let listed = decks_from(&recorded("deck-list"));
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].name, "Hatchling");
    assert!(!listed[0].active, "nothing is in use until deck-use");
    assert_eq!(listed[0].cards.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), ["Controller Shelf", "Shelf", "Show Page"]);
    let shelf = listed[0].cards.iter().find(|c| c.name == "Shelf").unwrap();
    assert_eq!(shelf.words, "BADGE GLOW FRIDGE STEAD PULSAR VALOR RUNE", "the starter cards keep their faces");
    assert!(!shelf.seed.is_empty());
    assert!(decks_from(&recorded("deck-list.active"))[0].active);
    let page = openrappter::cards::table(&listed);
    assert!(page.contains("Show Page") && page.contains("BADGE GLOW FRIDGE STEAD PULSAR VALOR RUNE"));
}

#[test]
fn a_fresh_home_rar_gets_the_rappter_and_one_with_cards_is_kept() {
    let rars = recorded("rars");
    let home = rars["rars"].as_array().unwrap().iter().find(|r| r["home"] == json!(true)).unwrap();
    assert_eq!(home["agents"], json!(1), "a fresh home RAR already holds the keeper's own agent");
    assert!(!holds_an_ai(home, &recorded("deck-list.empty")), "a fresh home RAR gets the rappter");
    assert!(holds_an_ai(home, &recorded("deck-list")), "one holding cards is kept");
    // A real home RAR with many agents filed before cards existed: zero cards, and it is still someone's AI.
    assert!(holds_an_ai(&json!({"id": "someone/rar", "home": true, "agents": 61}), &recorded("deck-list.empty")));
    assert!(holds_an_ai(&json!({"id": "someone/rar", "home": true}), &recorded("deck-list.empty")), "unknown counts as kept");
    assert_eq!(rar_name(home["id"].as_str().unwrap()), "your RAR on this computer");
    assert_eq!(rar_name("someone/rar"), "someone/rar");
}

#[test]
fn adopting_a_deck_card_files_it_as_it_is() {
    let a = recorded("adopt.card");
    let f = &a["filed"][0];
    assert_eq!(f["rapp"], true, "{a}");
    assert_eq!(a["rapp_nonconformant"], 0);
    assert!(f["name"].as_str().unwrap().ends_with(".py.card.Hatchling"), "{a}");
    assert!(f["origin"].as_str().unwrap().starts_with("~/.openrappter/rappter/deck/"));
    let o = Command::new("python3").arg("-c").arg("import hashlib,sys;print(hashlib.sha256(open(sys.argv[1],'rb').read()).hexdigest())")
        .arg(root().join("rappter/deck").join(f["name"].as_str().unwrap())).output().unwrap();
    assert_eq!(f["sha256"].as_str().unwrap(), String::from_utf8_lossy(&o.stdout).trim(), "filed byte for byte");
    let used = recorded("deck-use");
    assert_eq!(used["skipped"], json!([]));
    assert_eq!((used["deck"].as_str(), used["loaded"].as_u64()), (Some("Hatchling"), Some(3)));
    let unknown = std::fs::read_to_string(root().join("fakes/rar-keeper.v1/deck-use.unknown.recorded.json")).unwrap();
    assert_eq!(parse(&unknown).unwrap().exit, 2, "an unknown deck is bad usage, which run() turns into an error");
}

#[test]
fn the_keep_panel_reads_the_real_log_and_orphans() {
    let k = keep_from(&recorded("log"), Some(&recorded("orphans")));
    assert_eq!(k.loose, ["~/projects/loose_agent.py"]);
    assert_eq!(k.loose_count, 1);
    let lines = keep_lines(&k);
    assert_eq!(lines[0], "1 agent isn't filed yet.");
    assert!(lines.iter().any(|l| l.starts_with("Loaded the Hatchling deck")), "{lines:?}");
    assert!(lines.iter().any(|l| l.starts_with("Filed 1 agent in local:")), "{lines:?}");
    assert!(k.undo.is_some());
    assert!(questions_from(&recorded("needs")).is_empty());
    let q = questions_from(&json!({"open": [{"id": "n1", "key": "sign-in", "asked": "2026-01-01T00:00:00Z", "sentence": "Sign in?", "buttons": [{"label": "Sign in", "then": "x"}, {"label": "Later", "then": null}]}]}));
    assert_eq!(q[0].buttons, ["Sign in", "Later"], "the contract's needs_item");
}

/// The shape of a value: keys and value kinds, recursively (arrays by their first element; null matches anything).
fn shape(v: &Value) -> Value {
    match v {
        Value::Object(m) => Value::Object(m.iter().map(|(k, v)| (k.clone(), shape(v))).collect()),
        Value::Array(a) => json!([a.first().map(shape).unwrap_or(Value::Null)]),
        Value::String(_) => json!("string"), Value::Number(_) => json!("number"), Value::Bool(_) => json!("bool"), Value::Null => Value::Null,
    }
}
fn same_shape(path: &str, fake: &Value, real: &Value) -> Vec<String> {
    match (fake, real) {
        (_, Value::Null) | (Value::Null, _) => vec![],
        (Value::Object(f), Value::Object(r)) => {
            let mut bad: Vec<String> = r.keys().filter(|k| !f.contains_key(*k)).map(|k| format!("{path}.{k} missing in the fake")).collect();
            bad.extend(f.keys().filter(|k| !r.contains_key(*k)).map(|k| format!("{path}.{k} isn't in the real answer")));
            for (k, rv) in r { if let Some(fv) = f.get(k) { bad.extend(same_shape(&format!("{path}.{k}"), fv, rv)); } }
            bad
        }
        (Value::Array(f), Value::Array(r)) => same_shape(&format!("{path}[]"), &f[0], &r[0]),
        (f, r) if f == r => vec![],
        (f, r) => vec![format!("{path}: fake {f}, real {r}")],
    }
}

#[cfg(unix)]   // the stand-in is a script that is started by its first line
#[test]
fn the_fake_keeper_answers_in_the_recorded_shapes() {
    let dir = root().join("target").join("keeper-contract").join(std::process::id().to_string());
    let _ = std::fs::remove_dir_all(&dir);
    let (st, agents, deck) = (dir.join("rk"), dir.join("agents"), dir.join("home/.openrappter/rappter/deck"));
    for d in [&st, &agents, &deck] { std::fs::create_dir_all(d).unwrap(); }
    for e in std::fs::read_dir(root().join("rappter/deck")).unwrap().flatten() {
        if e.file_name().to_string_lossy().contains(".py.card.") { std::fs::copy(e.path(), deck.join(e.file_name())).unwrap(); }
    }
    let fake = |args: &[&str]| -> (i32, Value) {
        let o = Command::new(root().join("fakes/fake_rar_keeper.py")).args(args).arg("--json")
            .env("FAKE_RK_DIR", &st).env("FAKE_BRAINSTEM_AGENTS", &agents).env_remove("FAKE_RK_HEAL").output().unwrap();
        let e = parse(&String::from_utf8_lossy(&o.stdout)).unwrap_or_else(|e| panic!("fake {args:?}: {e:?}"));
        (e.exit, e.data)
    };
    let mut cards: Vec<PathBuf> = std::fs::read_dir(&deck).unwrap().flatten().map(|e| e.path()).collect();
    cards.sort();
    let steps: Vec<(&str, Vec<String>)> = vec![
        ("init", vec!["init".into()]), ("rars", vec!["rars".into()]), ("deck-list.empty", vec!["deck-list".into()]),
        ("adopt.card", vec!["adopt".into(), cards[0].to_string_lossy().into()]),
        ("", vec!["adopt".into(), cards[1].to_string_lossy().into()]), ("", vec!["adopt".into(), cards[2].to_string_lossy().into()]),
        ("deck-list", vec!["deck-list".into()]), ("deck-use", vec!["deck-use".into(), "Hatchling".into()]),
        ("deck-list.active", vec!["deck-list".into()]), ("deck-use.unknown", vec!["deck-use".into(), "Nope".into()]),
        ("log", vec!["log".into()]), ("undo", vec!["undo".into(), "--last".into()]),
        ("summon.offline", vec!["summon".into(), "two".into(), "words".into()]), ("orphans", vec!["orphans".into()]),
        ("needs", vec!["needs".into()]), ("doctor", vec!["doctor".into()]), ("version", vec!["version".into()]),
    ];
    let mut bad = vec![];
    for (rec, args) in steps {
        let a: Vec<&str> = args.iter().map(String::as_str).collect();
        let (exit, data) = fake(&a);
        if rec.is_empty() { continue; }
        let real_text = std::fs::read_to_string(root().join(format!("fakes/rar-keeper.v1/{rec}.recorded.json"))).unwrap();
        let real = parse(&real_text).unwrap();
        if exit != real.exit { bad.push(format!("{rec}: fake exit {exit}, real {}", real.exit)); }
        bad.extend(same_shape(rec, &shape(&data), &shape(&real.data)));
        if rec == "deck-list" { assert_eq!(decks_from(&data), decks_from(&real.data), "the fake's deck list reads the same as the real one"); }
    }
    assert_eq!(std::fs::read_dir(&agents).unwrap().count(), 3, "deck-use shed the three bare agents");
    assert!(bad.is_empty(), "the fake drifted from the real program:\n{}", bad.join("\n"));
}
