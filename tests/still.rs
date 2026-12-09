use openrappter::still::*;

#[test]
fn with_no_model_it_replays_a_past_answer_or_a_reflex_and_says_so() {
    let h = std::env::temp_dir().join(format!("still-{}", std::process::id())); let c = h.join("chats"); std::fs::create_dir_all(&c).unwrap();
    std::fs::write(c.join("openrappter-2026-12-08.json"), serde_json::json!({"turns":[
        {"role":"user","content":"Who wrote the novel Moby Dick?","timestamp":"2026-12-08T10:00:00Z"},
        {"role":"assistant","content":"Herman Melville.","timestamp":"2026-12-08T10:00:00Z"}]}).to_string()).unwrap();
    let now = ("2:14 PM", "Tuesday, December 8");
    let a = answer(&h, "who wrote the novel moby dick", now);
    assert!(a.contains("when you asked this before") && a.contains("Melville"), "{a}");
    assert_eq!(answer(&h, "what time is it", now), "It's 2:14 PM.");
    assert_eq!(answer(&h, "what's the date today", now), "Today is Tuesday, December 8.");
    assert!(answer(&h, "write me a poem about rivers", now).starts_with("I can't think right now"));
    assert!(alike("free space on my disk", "how much free space is on my disk") >= 0.6);
    assert!(alike("write a poem", "free space on disk") < 0.2);
}

#[test]
fn it_ships_with_saved_chats_for_the_basics() {
    let h = std::env::temp_dir().join(format!("still-empty-{}", std::process::id())); std::fs::create_dir_all(&h).unwrap();
    let now = ("9:00 AM", "Monday, December 7");
    assert!(openrappter::past::starter().len() >= 12);
    assert!(answer(&h, "what are you", now).starts_with("I'm OpenRappter"));
    assert!(answer(&h, "how do I sign in", now).contains("Sign me in"));
    assert!(answer(&h, "do I need the microphone", now).contains("optional"));
}

#[test]
fn the_free_saved_apps_ask_for_each_detail_then_run() {
    if std::process::Command::new("python3").arg("--version").output().is_err() { return; }
    let h = std::env::temp_dir().join(format!("still-engine-{}", std::process::id())); std::fs::create_dir_all(&h).unwrap();
    let q = engine(&h, "how much space do I have left").unwrap();
    assert!(q.contains("Which folder"), "{q}");
    let a = engine(&h, "home").unwrap();
    assert!(a.contains("GB free") && a.contains("same 1 steps"), "{a}");
    assert!(engine(&h, "write me a poem about rivers").is_none(), "no saved app fits: the engine stays quiet");
}

#[test]
fn a_saved_chat_whose_agent_was_changed_is_refused_not_run() {
    if std::process::Command::new("python3").arg("--version").output().is_err() { return; }
    let h = std::env::temp_dir().join(format!("still-tamper-{}", std::process::id())); std::fs::create_dir_all(&h).unwrap();
    let _ = engine(&h, "");
    for f in std::fs::read_dir(h.join("still/agents")).unwrap() { let p = f.unwrap().path(); let mut s = std::fs::read_to_string(&p).unwrap(); s.push_str("\n# changed\n"); std::fs::write(&p, s).unwrap(); }
    let _ = engine(&h, "how much space do I have left");
    let a = engine(&h, "home").unwrap();
    assert!(a.contains("missing or was changed") && !a.contains("GB free"), "{a}");
}

#[test]
fn habits_ship_open_and_join_as_your_own_layer_unless_switched_off() {
    let h = std::env::temp_dir().join(format!("still-habits-{}", std::process::id())); std::fs::create_dir_all(&h).unwrap();
    let _ = engine(&h, "");
    let l = openrappter::layers::found(&h);
    assert!(l.iter().any(|x| x.name == "habits" && x.moments.contains(&"tick".to_string())), "habits are a layer");
    let off = std::env::temp_dir().join(format!("still-habits-off-{}", std::process::id())); std::fs::create_dir_all(off.join("layers")).unwrap();
    std::fs::write(off.join("layers/habits.off"), "").unwrap();
    let _ = engine(&off, "");
    assert!(!openrappter::layers::found(&off).iter().any(|x| x.name == "habits"), "off means off");
}

#[test]
fn changed_shipped_files_reinstall_even_when_the_version_is_the_same() {
    let h = std::env::temp_dir().join(format!("still-stamp-{}", std::process::id())); let _ = std::fs::remove_dir_all(&h); std::fs::create_dir_all(&h).unwrap();
    let _ = engine(&h, "write me a poem about rivers");
    let eng = h.join("still/engine.py");
    let shipped = shipped().iter().find(|(f, _)| *f == "engine.py").unwrap().1;
    assert_eq!(std::fs::read_to_string(&eng).unwrap(), shipped);
    // An older build of the same version: stale file, no habits layer, plain version stamp.
    std::fs::write(&eng, "# old").unwrap();
    std::fs::remove_dir_all(h.join("layers/habits")).unwrap();
    std::fs::write(h.join("still/version"), env!("CARGO_PKG_VERSION")).unwrap();
    let _ = engine(&h, "write me a poem about rivers");
    assert_eq!(std::fs::read_to_string(&eng).unwrap(), shipped, "shipped bytes restored");
    assert!(h.join("layers/habits/layer.py").exists(), "habits layer restored");
}
