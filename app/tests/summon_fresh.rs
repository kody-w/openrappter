use openrappter::{distro, rappid};

/// A distro summoned into a brand-new, empty home answers its saved chat with no model, and summoning twice is safe.
#[test]
fn a_distro_summoned_into_an_empty_home_answers_and_summoning_twice_is_safe() {
    if std::process::Command::new("python3").arg("--version").output().is_err() { return; }
    let t = std::env::temp_dir().join(format!("summon-fresh-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&t);
    let (a, b, out) = (t.join("first"), t.join("empty"), t.join("rar"));
    for d in [&a, &out] { std::fs::create_dir_all(d).unwrap(); }
    let _ = openrappter::still::engine(&a, "");
    let k = rappid::child(&("rappid:@kody-w/openrappter:".to_string() + &"c".repeat(64)), &rappid::device_key(&a), "space-check");
    let d = rappid::folder(&a, &k).unwrap(); std::fs::create_dir_all(&d).unwrap();
    std::fs::copy(a.join("still/saved/space_check.brainstem.json"), d.join("space_check.brainstem.json")).unwrap();
    let dir = distro::export(&a, &k, "space-check", "Space check", "How much room is left.", &out).unwrap();
    let base = format!("file://{}", dir.display());
    let mut pass = 0;
    // 1: summon into a home that does not even exist yet.
    let s = distro::summon(&b, &base);
    if s.is_ok() { pass += 1 } else { eprintln!("summon failed: {:?}", s); }
    let s = s.unwrap();
    // 2: the saved chat was kept.
    if (s.kept, s.refused.len()) == (1, 0) { pass += 1 }
    // 3: the same path the app uses gives a real answer, no model.
    let ans = openrappter::still::engine_for(&b, &s.rappid, "how much space do I have left");
    if ans.as_deref().is_some_and(|t| t.contains("Which folder")) { pass += 1 } else { eprintln!("answer: {:?}", ans); }
    let count = |h: &std::path::Path, r: &str| std::fs::read_dir(rappid::folder(h, r).unwrap()).unwrap().count();
    let agents = || std::fs::read_dir(b.join("still/agents")).unwrap().count();
    let (files1, agents1) = (count(&b, &s.rappid), agents());
    // 4: summoning again works, same key, same result.
    let s2 = distro::summon(&b, &base).unwrap();
    if s2.rappid == s.rappid && (s2.kept, s2.refused.len()) == (1, 0) { pass += 1 }
    // 5: no duplicates.
    if count(&b, &s2.rappid) == files1 && agents() == agents1 { pass += 1 }
    // 6: same answer afterwards.
    let ans2 = openrappter::still::engine_for(&b, &s2.rappid, "how much space do I have left"); if ans2 == ans { pass += 1 }
    println!("SCORE {pass}/6");
    assert_eq!(pass, 6);
}
