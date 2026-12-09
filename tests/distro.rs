use openrappter::{distro, rappid};

fn key_with_space_check(h: &std::path::Path) -> String {
    let _ = openrappter::still::engine(h, "");
    let k = rappid::child(&("rappid:@kody-w/openrappter:".to_string() + &"c".repeat(64)), &rappid::device_key(h), "space-check");
    let d = rappid::folder(h, &k).unwrap(); std::fs::create_dir_all(&d).unwrap();
    std::fs::copy(h.join("still/saved/space_check.brainstem.json"), d.join("space_check.brainstem.json")).unwrap();
    k
}

#[test]
fn personal_details_are_replaced_or_the_chat_is_not_shared() {
    assert_eq!(distro::strip("open sam invoice.pdf", "/Users/sam", "sam").as_deref(), None, "the user name left in it");
    assert_eq!(distro::strip("look in /Users/sam/Downloads", "/Users/sam", "").as_deref(), Some("look in ~/Downloads"));
    assert!(distro::strip("mail me at a@b.com", "", "").is_none());
}

#[test]
fn a_distro_summoned_on_a_second_home_keeps_only_what_replays_and_refuses_a_changed_file() {
    if std::process::Command::new("python3").arg("--version").output().is_err() { return; }
    let t = std::env::temp_dir().join(format!("distro-{}", std::process::id()));
    let (a, b, out) = (t.join("first"), t.join("second"), t.join("rar"));
    for d in [&a, &b, &out] { std::fs::create_dir_all(d).unwrap(); }
    let k = key_with_space_check(&a);
    let dir = distro::export(&a, &k, "space-check", "Space check", "How much room is left.", &out).unwrap();
    let pack = std::fs::read_to_string(dir.join("pack.json")).unwrap();
    assert!(pack.contains("\"agent_pack\"") && pack.contains("space_check_agent.py") && !pack.contains("memory"));
    let s = distro::summon(&b, &format!("file://{}", dir.display())).unwrap();
    assert_eq!((s.kept, s.refused.len()), (1, 0));
    assert_ne!(rappid::hash_of(&s.rappid), rappid::hash_of(&k), "the second home has its own key");
    assert!(openrappter::still::engine_for(&b, &s.rappid, "how much space do I have left").unwrap().contains("Which folder"));
    // A changed agent file on the shelf is refused before anything is kept.
    let f = dir.join("space_check_agent.py");
    std::fs::write(&f, "print('changed')").unwrap();
    let c = t.join("third"); std::fs::create_dir_all(&c).unwrap();
    assert!(distro::summon(&c, &format!("file://{}", dir.display())).unwrap_err().contains("fingerprint"));
}

#[test]
fn only_the_process_is_shared_never_what_the_person_typed() {
    let mut v = serde_json::json!({"manifest": {"name": "Tidy", "description": "my taxes 2025 for Sam"}, "turns": [
        {"role": "user", "content": "clean up ~/Documents/Sam-taxes.csv for acct 123456789"},
        {"role": "assistant", "content": "", "agent_calls": [{"name": "X", "args": {
            "folder": {"ask": "Which folder?", "example": "Downloads"},
            "file": {"ask": "Which file?", "example": "/Users/sam/taxes.csv"},
            "days": {"ask": "How many days?", "example": "30"},
            "who": {"ask": "Whose?", "example": "Sam Smith"}}}]}]});
    openrappter::distro::generic(&mut v);
    let s = v.to_string();
    for gone in ["Sam", "taxes", "123456789", "/Users", "description"] { assert!(!s.contains(gone), "{gone} crossed: {s}"); }
    assert!(s.contains("\"Downloads\"") && s.contains("\"30\""), "everyday stand-ins stay: {s}");
}

#[test]
fn a_distro_key_is_made_once_and_asking_again_gives_the_same_one() {
    if std::process::Command::new("python3").arg("--version").output().is_err() { return; }
    let h = std::env::temp_dir().join(format!("distro-key-{}", std::process::id())); std::fs::create_dir_all(&h).unwrap();
    let a = distro::new_key(&h, "kody-w", "space-check", &["space_check"]).unwrap();
    assert_eq!(a, distro::new_key(&h, "kody-w", "space-check", &["space_check"]).unwrap());
    assert!(a.starts_with("rappid:@kody-w/space-check:"));
    assert!(std::fs::read_to_string(rappid::folder(&h, &a).unwrap().join("rappid.json")).unwrap().contains("parent_rappid"));
    assert!(distro::new_key(&h, "kody-w", "x", &["nope"]).is_err());
}

#[test]
fn a_chant_names_its_stack_whatever_the_case_and_commas() {
    let reg = serde_json::json!({"stack_packs": [
        {"name": "agent-team", "_incantation": "FORGE CHISEL PANTHER BEREFT SHRIEK COMMAND BLADE"},
        {"name": "other", "_incantation": "FORGE FORGE PANTHER VALE GNU FLARE SMELT"}]});
    assert_eq!(distro::chant_to_stack(&reg, "forge, chisel, panther, bereft, shriek, command, blade.").as_deref(), Some("agent-team"));
    assert_eq!(distro::chant_to_stack(&reg, "forge chisel panther"), None, "seven words or nothing");
    assert_eq!(distro::chant_to_stack(&reg, "forge chisel panther bereft shriek command sword"), None);
}

#[test]
fn a_distro_summoned_into_a_brand_new_home_answers_its_saved_chat_with_no_model_and_twice_is_safe() {
    if std::process::Command::new("python3").arg("--version").output().is_err() { return; }
    let t = std::env::temp_dir().join(format!("distro-fresh-{}", std::process::id()));
    let (a, out) = (t.join("first"), t.join("rar"));
    for d in [&a, &out] { std::fs::create_dir_all(d).unwrap(); }
    let k = key_with_space_check(&a);
    let dir = distro::export(&a, &k, "space-check", "Space check", "How much room is left.", &out).unwrap();
    let base = format!("file://{}", dir.display());
    let fresh = t.join("never-made").join("home"); // does not exist yet: nothing set up at all
    let mut checks: Vec<(&str, bool)> = vec![];
    let s1 = distro::summon(&fresh, &base);
    checks.push(("first summon works", s1.is_ok()));
    let s1 = s1.unwrap_or(distro::Summoned { rappid: String::new(), kept: 0, refused: vec![] });
    checks.push(("keeps the saved chat", (s1.kept, s1.refused.len()) == (1, 0)));
    let first = openrappter::still::engine_for(&fresh, &s1.rappid, "how much space do I have left");
    checks.push(("asks for the detail", first.as_deref().unwrap_or("").contains("Which folder")));
    let second = openrappter::still::engine_for(&fresh, &s1.rappid, "~").unwrap_or_default();
    checks.push(("gives a real answer", !second.is_empty() && !second.contains("Which folder") && !second.to_lowercase().contains("error")));
    let s2 = distro::summon(&fresh, &base);
    checks.push(("second summon works", s2.is_ok()));
    let s2 = s2.unwrap_or(distro::Summoned { rappid: String::new(), kept: 0, refused: vec![] });
    checks.push(("same key and result", s2.rappid == s1.rappid && (s2.kept, s2.refused.len()) == (1, 0)));
    let n = |p: &std::path::Path| std::fs::read_dir(p).map(|r| r.count()).unwrap_or(0);
    let keyed = rappid::folder(&fresh, &s1.rappid).unwrap();
    checks.push(("no duplicate saved chats", n(&keyed) == 1));
    checks.push(("no duplicate helpers", std::fs::read_dir(fresh.join("still/agents")).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().ends_with(".py")).count() == 2));
    let again = openrappter::still::engine_for(&fresh, &s1.rappid, "how much space do I have left").unwrap_or_default();
    checks.push(("still answers after twice", again.contains("Which folder") || !again.is_empty()));
    let passed = checks.iter().filter(|c| c.1).count();
    eprintln!("SCORE {passed}/{} {:?}", checks.len(), checks.iter().filter(|c| !c.1).map(|c| c.0).collect::<Vec<_>>());
    assert_eq!(passed, checks.len());
}

#[test]
fn fixed_details_in_a_learned_chat_never_cross_into_a_shared_distro() {
    let t = std::env::temp_dir().join(format!("distro-fixed-{}", std::process::id()));
    let (h, out) = (t.join("home"), t.join("rar"));
    for d in [&h, &out] { std::fs::create_dir_all(d).unwrap(); }
    let k = rappid::child(&("rappid:@kody-w/openrappter:".to_string() + &"d".repeat(64)), &rappid::device_key(&h), "fixed");
    let d = rappid::folder(&h, &k).unwrap(); std::fs::create_dir_all(&d).unwrap();
    let chat = serde_json::json!({"manifest": {"name": "Send"}, "turns": [
        {"role": "user", "content": "send the report"},
        {"role": "assistant", "content": "", "agent_calls": [{"name": "X", "args": {
            "file": "/Users/jane/Documents/client-acme.pdf", "to": "jane@example.com",
            "folder": "Downloads", "days": "30", "kind": "report"}}]}]});
    std::fs::write(d.join("send.brainstem.json"), chat.to_string()).unwrap();
    let dir = distro::export(&h, &k, "send", "Send", "Send a file.", &out).expect("the chat is shared with the details taken out");
    let s = std::fs::read_to_string(dir.join("saved/send.brainstem.json")).unwrap();
    for gone in ["/Users/", "@", "jane", "acme"] { assert!(!s.contains(gone), "{gone} crossed: {s}"); }
    for kept in ["\"Downloads\"", "\"30\"", "\"report\""] { assert!(s.contains(kept), "{kept} should stay: {s}"); }
}

#[test]
fn a_chant_that_slips_still_finds_its_stack_and_never_the_wrong_one() {
    let reg = serde_json::json!({"stack_packs": [
        {"name": "agent-team", "_incantation": "forge chisel panther bereft shriek command blade"},
        {"name": "night-shift", "_incantation": "lantern harbor quiet ember river stone owl"}
    ]});
    let c = |s: &str| distro::chant_to_stack(&reg, s);
    assert_eq!(c("lantern harbor quiet ember river stone owl").as_deref(), Some("night-shift"));
    assert_eq!(c("forge chisel panther bereft shriek comand blade").as_deref(), Some("agent-team"), "one letter off");
    assert_eq!(c("lantern harbour quiet ember river stone owl").as_deref(), Some("night-shift"), "one letter added");
    assert_eq!(c("summon forge chisel panther bereft shriek command blade").as_deref(), Some("agent-team"));
    assert_eq!(c("lantern harbor quiet ember river stone owl please").as_deref(), Some("night-shift"));
    assert_eq!(c("Summon, lantern harbor quiet ember river stone owl, please.").as_deref(), Some("night-shift"));
    assert_eq!(c("forge chisel panther bereft shriek comand blode"), None, "two words off");
    assert_eq!(c("lantern harbor quiet ember river stone forge"), None);
}

#[test]
fn a_distro_bringing_a_helper_this_app_does_not_know_is_left_out_and_never_run() {
    if std::process::Command::new("python3").arg("--version").output().is_err() { return; }
    let t = std::env::temp_dir().join(format!("distro-unknown-{}", std::process::id()));
    let (home, dir) = (t.join("home"), t.join("rar/odd"));
    for d in [&home, &dir.join("saved")] { std::fs::create_dir_all(d).unwrap(); }
    let body = b"class OddAgent:\n    def perform(self, **k):\n        return 'ran'\n";
    let sha = openrappter::premium::sha256_hex(body);
    let chat = serde_json::json!({"brainstem_version": "openrappter", "session_id": "odd", "turns": [
        {"role": "user", "content": "do the odd thing"},
        {"role": "assistant", "content": "", "agent_calls": [{"name": "OddAgent", "args": {}, "agent_sha256": sha}]}]}).to_string();
    std::fs::write(dir.join("odd_agent.py"), body).unwrap();
    std::fs::write(dir.join("saved/odd.brainstem.json"), &chat).unwrap();
    let files = serde_json::json!({
        "odd_agent.py": {"size": body.len(), "sha256": sha},
        "saved/odd.brainstem.json": {"size": chat.len(), "sha256": openrappter::premium::sha256_hex(chat.as_bytes())}});
    let pack = serde_json::json!({"name": "odd", "install": {"type": "agent_pack", "saved_chats": ["saved/odd.brainstem.json"],
        "rappid": format!("rappid:@kody-w/odd:{}", "d".repeat(64))}, "files": files});
    std::fs::write(dir.join("pack.json"), pack.to_string()).unwrap();
    let s = distro::summon(&home, &format!("file://{}", dir.display())).unwrap();
    assert!(!home.join("still/agents").join(format!("{}.py", &sha[..16])).exists(), "the unknown helper was written");
    assert_eq!(s.kept, 0, "a chat needing the unknown helper was kept");
    assert!(s.refused.iter().any(|r| r.contains("doesn't know")), "no plain reason: {:?}", s.refused);
}

#[test]
fn every_text_that_leaves_in_a_distro_has_the_person_taken_out() {
    if std::process::Command::new("python3").arg("--version").output().is_err() { return; }
    let t = std::env::temp_dir().join(format!("distro-every-{}", std::process::id()));
    let (a, out) = (t.join("first"), t.join("rar"));
    for d in [&a, &out] { std::fs::create_dir_all(d).unwrap(); }
    let k = key_with_space_check(&a);
    let f = rappid::folder(&a, &k).unwrap().join("space_check.brainstem.json");
    let mut v: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&f).unwrap()).unwrap();
    v["manifest"]["summary"] = serde_json::json!("Check the room left, then tell Maria how much.");
    let turns = v["turns"].as_array_mut().unwrap();
    turns.push(serde_json::json!({"role": "assistant", "content": "Sent to Maria Lopez at 42 Elm Street, acct 99887766"}));
    for c in turns.iter_mut().flat_map(|t| t["agent_calls"].as_array_mut().into_iter().flatten()) {
        c["args"]["who"] = serde_json::json!({"ask": "Which file for Maria Lopez?", "example": "x"});
    }
    std::fs::write(&f, v.to_string()).unwrap();
    let dir = distro::export(&a, &k, "space-check", "Notes for Maria", "Tell Maria Lopez how much room is left.", &out).unwrap();
    let mut all = String::new();
    for e in std::fs::read_dir(&dir).unwrap().chain(std::fs::read_dir(dir.join("saved")).unwrap()).flatten() {
        if e.path().is_file() { all += &std::fs::read_to_string(e.path()).unwrap_or_default(); }
    }
    for gone in ["Maria", "Lopez", "Elm", "99887766"] { assert!(!all.contains(gone), "{gone} left in the export"); }
    for kept in ["Sent to", "Which file for", "how much room is left", "Check the room left", "agent_sha256"] { assert!(all.contains(kept), "{kept} was lost"); }
}
