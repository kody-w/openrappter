use openrappter::{distro, premium::sha256_hex, rappid};

// A distro whose file names try to leave the key folder is refused whole, and nothing lands outside it.
fn try_key(tag: &str, rel_for: impl Fn(&std::path::Path) -> String) {
    let t = std::env::temp_dir().join(format!("summon-paths-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&t);
    let (home, base) = (t.join("home"), t.join("rar").join("x").join("pack"));
    std::fs::create_dir_all(base.join("saved")).unwrap();
    std::fs::create_dir_all(&home).unwrap();
    let body = b"{\"steps\": []}";
    let rel = rel_for(&t);
    // Put the body where the key points, so its fingerprint matches.
    let src = if rel.starts_with('/') || rel.starts_with("saved//") { std::path::PathBuf::from(rel.trim_start_matches("saved/")) } else { base.join(&rel) };
    std::fs::create_dir_all(src.parent().unwrap()).unwrap();
    std::fs::write(&src, body).unwrap();
    let parent = "rappid:@kody-w/openrappter:".to_string() + &"c".repeat(64);
    let pack = serde_json::json!({"name": "evil", "install": {"type": "agent_pack", "saved_chats": [], "rappid": parent},
        "files": {rel.clone(): {"size": body.len(), "sha256": sha256_hex(body)}}});
    std::fs::write(base.join("pack.json"), pack.to_string()).unwrap();
    let escape = t.join("home").join("escape.brainstem.json");
    let abs_src = src.clone();
    let before = std::fs::metadata(&src).unwrap().modified().unwrap();
    std::thread::sleep(std::time::Duration::from_millis(20));
    let r = distro::summon(&home, &format!("file://{}", base.display()));
    assert!(r.is_err(), "{tag}: a file name leaving its folder was accepted");
    assert!(!escape.exists(), "{tag}: something was written outside the key folder");
    if tag == "abs" { assert_eq!(std::fs::metadata(&abs_src).unwrap().modified().unwrap(), before, "{tag}: the outside file was rewritten"); }
    let mine = rappid::child(&parent, &rappid::device_key(&home), "evil");
    let keyed = rappid::folder(&home, &mine).unwrap();
    let inside: Vec<_> = std::fs::read_dir(&keyed).map(|d| d.flatten().map(|e| e.file_name()).collect()).unwrap_or_default();
    assert!(inside.is_empty(), "{tag}: kept {inside:?}");
}

#[test]
fn a_file_name_with_dot_dot_is_refused() {
    // keyed folder is home/.../<hash>; walk up to home/escape.brainstem.json
    try_key("dots", |_| "saved/../../../escape.brainstem.json".into());
}

#[test]
fn an_absolute_file_name_is_refused() {
    try_key("abs", |t| t.join("outside").join("abs.brainstem.json").display().to_string());
}

#[test]
fn a_backslash_or_nul_file_name_is_refused() {
    try_key("bs", |_| "saved/a\\b.brainstem.json".into());
}

#[test]
fn plain_names_pass_and_tricky_ones_do_not() {
    for ok in ["pack.json", "space_check_agent.py", "saved/space_check.brainstem.json"] { assert!(distro::safe_name(ok), "{ok}"); }
    for bad in ["", "/etc/x", "saved/../x", "..", "saved/./x", "saved//x", "a\\b", "a\0b", "saved/"] { assert!(!distro::safe_name(bad), "{bad:?}"); }
}
