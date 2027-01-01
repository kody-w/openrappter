//! The open habits layer: safe folders, unreadable folders skipped, seen kept per habit (still/habits_check_b.py).
#[test]
fn habits_layer_checks_pass() {
    let root = env!("CARGO_MANIFEST_DIR");
    let out = std::process::Command::new("python3")
        .args(["-I", &format!("{root}/still/habits_check_b.py")])
        .output()
        .expect("python3");
    let text = String::from_utf8_lossy(&out.stdout);
    assert!(out.status.success(), "habits checks failed:\n{text}{}", String::from_utf8_lossy(&out.stderr));
}
