//! The one-time sign-in offer never rides on a tool's own answer: "Is this plain: ..." answers "That line is plain."
//! and nothing more (besides the no-AI line); the offer waits for the next ordinary turn.
use std::process::Command;

fn say(home: &std::path::Path, words: &str) -> String {
    let mut c = Command::new(env!("CARGO_BIN_EXE_openrappter"));
    for (k, _) in std::env::vars() { if k.starts_with("OPENRAPPTER_") { c.env_remove(k); } }
    c.env("HOME", home).env("USERPROFILE", home).env("OPENRAPPTER_OWN_PORT", "1").env("OLLAMA_HOST", "127.0.0.1:9");
    String::from_utf8_lossy(&c.arg("--say").arg(words).output().unwrap().stdout).trim().to_string()
}

#[test]
fn the_sign_in_offer_waits_for_an_ordinary_turn() {
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let home = std::env::temp_dir().join(format!("or-offer-{}-{t}", std::process::id()));
    std::fs::create_dir_all(&home).unwrap();
    let tool = say(&home, "Is this plain: The cat sat on the mat.");
    assert!(tool.starts_with("That line is plain."), "{tool}");
    assert!(!tool.contains("For full help"), "no offer beside a tool's answer: {tool}");
    let next = say(&home, "Hello");
    assert!(next.contains("For full help, sign in with your GitHub Copilot"), "the offer comes on the next ordinary turn: {next}");
    let _ = std::fs::remove_dir_all(&home);
}
