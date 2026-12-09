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
    assert!(pack.contains("openrappter_saved_chats") && !pack.contains("memory"));
    let s = distro::summon(&b, &format!("file://{}", dir.display())).unwrap();
    assert_eq!((s.kept, s.refused.len()), (1, 0));
    assert_ne!(rappid::hash_of(&s.rappid), rappid::hash_of(&k), "the second home has its own key");
    assert!(openrappter::still::engine_for(&b, &s.rappid, "how much space do I have left").unwrap().contains("Which folder"));
    // A changed agent file on the shelf is refused before anything is kept.
    let f = std::fs::read_dir(dir.join("agents")).unwrap().next().unwrap().unwrap().path();
    std::fs::write(&f, "print('changed')").unwrap();
    let c = t.join("third"); std::fs::create_dir_all(&c).unwrap();
    assert!(distro::summon(&c, &format!("file://{}", dir.display())).unwrap_err().contains("fingerprint"));
}
