//! The front door for plain words: `openrappter "plan my week from todo.md"` and `openrappter later "..."`.
//! The words go to `packs/front_desk.py`, which picks the pack, runs it on your file and prints one plain summary
//! with its receipt.
use std::path::PathBuf;

/// True when the first word is a request in plain words, not a `--flag`.
pub fn is_request(args: &[String]) -> bool {
    args.get(1).map(|a| !a.trim().is_empty() && !a.starts_with('-') && a != "help").unwrap_or(false)
}

/// The app's own packs, else a `packs/` folder next to the program or up to three folders above it (a `target/`
/// build in a checkout); a development build also finds the ones in its source folder.
fn packs() -> Option<PathBuf> {
    let ok = |d: &PathBuf| d.join("front_desk.py").is_file();
    let beside = std::env::current_exe().ok().and_then(|exe| exe.ancestors().skip(1).take(4).map(|a| a.join("packs")).find(|d| ok(d)));
    let dev = cfg!(debug_assertions).then(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("packs"));
    crate::pack::packs_dir().filter(ok).or(beside).or_else(|| dev.filter(ok))
}

/// Some(exit code) when the words were a request.
pub fn cli(args: &[String]) -> Option<i32> {
    if !is_request(args) { return None; }
    let Some(dir) = packs() else { eprintln!("I can't find my packs on this computer, so I did nothing."); return Some(1) };
    let status = std::process::Command::new(crate::pack::python_for(&dir)).arg("-B").arg(dir.join("front_desk.py")).args(&args[1..]).status();
    Some(match status { Ok(s) => s.code().unwrap_or(1), Err(e) => { eprintln!("I couldn't start Python to do that: {e}"); 1 } })
}

/// For the app's chat window: the same request answered as one JSON object
/// (`{ok, sentence, card, receipt, next}`, or `{later: {job}}` when `later` is true), run in `cwd`.
pub fn json(words: &str, later: bool, cwd: &std::path::Path) -> serde_json::Value {
    let Some(dir) = packs() else { return serde_json::json!({"ok": false, "sentence": "I can't find my helpers on this computer.", "card": null, "receipt": null, "next": null}) };
    let mut c = std::process::Command::new(crate::pack::python_for(&dir));
    c.arg("-B").arg(dir.join("front_desk.py")).arg("--json");
    if later { c.arg("later"); }
    let out = c.arg(words).current_dir(cwd).output();
    out.ok().and_then(|o| serde_json::from_slice(&o.stdout).ok())
        .unwrap_or_else(|| serde_json::json!({"ok": false, "sentence": "Something went wrong before I could start.", "card": null, "receipt": null, "next": null}))
}

/// `--say` with no mind needed: plain work the rules can place ("turn todo.md into a plan for the week"), "what's ready
/// for me?" and "approve it". None when the words are not that, so the mind (or the offline reply) answers instead.
pub fn say(words: &str) -> Option<String> {
    let dir = packs()?;
    let later = std::env::args().any(|a| a == "--later");
    let out = std::process::Command::new(crate::pack::python_for(&dir)).arg("-B").arg(dir.join("front_desk.py")).arg("--say").arg(words)
        .env("OPENRAPPTER_LATER", if later { "1" } else { "" }).output().ok()?;
    if out.status.code() != Some(0) { return None; }
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (!text.is_empty()).then_some(text)
}

pub const GREETING: &str = "Hi, I'm OpenRappter. What should I work on? Point me at a file or folder.";

/// Whether to greet: a plain start from a terminal (not the app opened from Finder), the first time only.
pub fn should_greet(args: &[String], terminal: bool, marker: &std::path::Path) -> bool {
    args.len() <= 1 && terminal && !marker.exists()
}

/// The first plain start from a terminal: one line of greeting and one question, then whatever is typed is run as a
/// request. Some(exit code) when it greeted.
pub fn greet(args: &[String]) -> Option<i32> {
    use std::io::{BufRead, IsTerminal, Write};
    let marker = crate::needs::home().join(".openrappter").join("front-desk").join("greeted");
    if !should_greet(args, std::io::stdin().is_terminal() && std::io::stdout().is_terminal(), &marker) { return None; }
    if let Some(d) = marker.parent() { let _ = std::fs::create_dir_all(d); }
    let _ = std::fs::write(&marker, "");
    print!("{GREETING}\n> ");
    let _ = std::io::stdout().flush();
    let mut line = String::new();
    let _ = std::io::stdin().lock().read_line(&mut line);
    let words = line.trim();
    if words.is_empty() {
        println!("Whenever you're ready, say it in plain words, like: openrappter \"plan my week from todo.md\"");
        return Some(0);
    }
    cli(&[args.first().cloned().unwrap_or_default(), words.to_string()])
}

#[cfg(test)]
mod tests {
    use super::*;
    fn a(v: &[&str]) -> Vec<String> { v.iter().map(|s| s.to_string()).collect() }
    #[test]
    fn words_are_requests_flags_are_not() {
        assert!(is_request(&a(&["openrappter", "plan my week from todo.md"])));
        assert!(is_request(&a(&["openrappter", "later", "plan my week"])));
        assert!(!is_request(&a(&["openrappter", "--record"])));
        assert!(!is_request(&a(&["openrappter"])));
        assert!(!is_request(&a(&["openrappter", "help"])));
    }
    #[test]
    fn greets_once_from_a_terminal_only() {
        let dir = std::env::temp_dir().join(format!("fd-greet-{}", std::process::id()));
        let m = dir.join("greeted");
        assert!(should_greet(&a(&["openrappter"]), true, &m));
        assert!(!should_greet(&a(&["openrappter"]), false, &m), "Finder start opens the app");
        assert!(!should_greet(&a(&["openrappter", "--record"]), true, &m));
        std::fs::create_dir_all(&dir).unwrap(); std::fs::write(&m, "").unwrap();
        assert!(!should_greet(&a(&["openrappter"]), true, &m));
        let _ = std::fs::remove_dir_all(dir);
    }
}
