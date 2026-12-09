//! One shared word never replays a saved chat (still/route_check_d.py).
#[test]
fn one_shared_word_never_replays_a_saved_chat() {
    if std::process::Command::new("python3").arg("--version").output().is_err() { return; }
    let root = env!("CARGO_MANIFEST_DIR");
    let out = std::process::Command::new("python3")
        .args(["-I", &format!("{root}/still/route_check_d.py")])
        .output()
        .expect("python3");
    let text = String::from_utf8_lossy(&out.stdout);
    assert!(out.status.success(), "route_check_d failed:\n{text}{}", String::from_utf8_lossy(&out.stderr));
}
