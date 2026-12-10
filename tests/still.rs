use openrappter::still::*;

#[test]
fn with_no_model_it_never_replays_a_past_answer_but_keeps_its_reflexes() {   // rule 3741: a replay can be made up
    let h = std::env::temp_dir().join(format!("still-{}", std::process::id())); let c = h.join("chats"); std::fs::create_dir_all(&c).unwrap();
    std::fs::write(c.join("openrappter-2026-12-08.json"), serde_json::json!({"turns":[
        {"role":"user","content":"Who wrote the novel Moby Dick?","timestamp":"2026-12-08T10:00:00Z"},
        {"role":"assistant","content":"Herman Melville.","timestamp":"2026-12-08T10:00:00Z"}]}).to_string()).unwrap();
    let now = ("2:14 PM", "Tuesday, December 8");
    let a = answer(&h, "who wrote the novel moby dick", now);
    assert!(!a.contains("when you asked this before") && !a.contains("Melville") && a.starts_with("I can't think right now"), "{a}");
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

#[test]
fn time_and_date_answer_only_the_whole_question_never_a_word_inside_another() {
    let h = std::env::temp_dir().join(format!("still-reflex-{}", std::process::id())); std::fs::create_dir_all(&h).unwrap();
    let now = ("2:14 PM", "Tuesday, December 8");
    for q in ["What can you do today?", "What did I update?", "What takes the most time on startup?"] {
        let a = answer_without_engine(&h, q, now, None);
        assert!(!a.starts_with("Today is") && !a.starts_with("It's "), "{q} -> {a}");
    }
    assert_eq!(answer_without_engine(&h, "what time is it", now, None), "It's 2:14 PM.");
    assert_eq!(answer_without_engine(&h, "what's the date today", now, None), "Today is Tuesday, December 8.");
    assert_eq!(answer_without_engine(&h, "What day is it?", now, None), "Today is Tuesday, December 8.");
}

#[test]
fn an_earlier_i_cant_think_reply_is_never_replayed_as_an_answer() {
    let h = std::env::temp_dir().join(format!("still-nest-{}", std::process::id())); let c = h.join("chats"); std::fs::create_dir_all(&c).unwrap();
    std::fs::write(c.join("openrappter-2026-12-08.json"), serde_json::json!({"turns":[
        {"role":"user","content":"How tall is Mount Everest?","timestamp":"2026-12-08T10:00:00Z"},
        {"role":"assistant","content":"I can't think right now, and I haven't answered this before. Ask me again in a little while and I'll think it through.","timestamp":"2026-12-08T10:00:00Z"}]}).to_string()).unwrap();
    let a = answer_without_engine(&h, "How tall is Mount Everest?", ("2:14 PM", "Tuesday, December 8"), None);
    assert_eq!(a.matches("I can't think right now").count(), 1, "{a}");
}

#[test]
fn a_no_match_gives_one_plain_next_step() {
    let h = std::env::temp_dir().join(format!("still-nomatch-{}", std::process::id())); std::fs::create_dir_all(&h).unwrap();
    let now = ("9:00 AM", "Monday, December 7");
    let out = answer_offline(&h, "write me a poem about rivers", now, false);
    assert!(out.contains("open my menu and choose Sign me in") && out.contains("space") && out.contains("big files"), "{out}");
    assert!(!out.contains("in a little while"), "{out}");
    let in_ = answer_offline(&h, "write me a poem about rivers", now, true);
    assert!(in_.contains("in a little while") && !in_.contains("Sign me in"), "{in_}");
    let help = answer_offline(&h, "help", now, true);
    assert!(help.contains("space") && help.contains("big files") && help.contains("time"), "{help}");
}

#[test]
fn not_signed_in_the_app_path_names_sign_in_on_a_miss() {
    let h = std::env::temp_dir().join(format!("still-signin-{}", std::process::id())); std::fs::create_dir_all(&h).unwrap();
    let off = openrappter::still::answer_as(&h, "who won the game last night", ("1:00 PM", "Monday"), false);
    assert!(off.contains("Sign me in") && !off.contains("a little while"), "{off}");
    let on = openrappter::still::answer_as(&h, "who won the game last night", ("1:00 PM", "Monday"), true);
    assert!(!on.contains("Sign me in"), "{on}");
}

#[test]
fn habits_folder_rule_unreadable_folder_and_seen_by_habit_hold() {
    if std::process::Command::new("python3").arg("--version").output().is_err() { return; }
    let o = std::process::Command::new("python3").args(["-I", "still/habits_check.py"]).output().unwrap();
    assert!(o.status.success(), "{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
}
