//! The shadow run: practice for working with no model. After each answer from a model, OpenRappter asks itself
//! the same question the offline way, changing nothing: no agent runs, no chat state moves. The Record keeps whether
//! the offline path had an answer and how close it was. The match score is how often it did; each miss is the exhaust
//! the next saved chat is made from.

use std::path::Path;

/// What the offline path would have said: (where it came from, its words). Never runs an agent.
pub fn offline(home: &Path, asked: &str, model: &str) -> (String, String) {
    if let Some(app) = dry_engine(home, asked) { return ("saved app".into(), app); }
    let t = crate::still::answer_without_engine(home, asked, ("", ""), Some(model));
    let from = if t.starts_with("I can't think right now, and I haven't") { "nothing" } else if t.contains("when you asked this before") { "past answer" } else { "basics" };
    // Compare only what would be said back, not the "here is what I said before" wrapping.
    let said = t.split_once("when you asked this before: ").map(|(_, x)| x.to_string()).unwrap_or(t);
    (from.into(), said)
}

fn dry_engine(home: &Path, asked: &str) -> Option<String> {
    let dir = home.join("still"); if !dir.join("engine.py").exists() { return None; }
    let out = std::process::Command::new(crate::layers::python()).arg("-I").arg(dir.join("engine.py")).arg(dir.join("apps")).arg(asked)
        .arg(std::env::temp_dir().join(format!("shadow-{}.json", std::process::id()))).env("STILL_QUIET_MISS", "1").env("STILL_DRY", "1").current_dir(&dir).output().ok()?;
    let v: serde_json::Value = serde_json::from_slice(&out.stdout).ok()?;
    v["app"].as_str().map(str::to_string)
}

/// Did the offline path match the model? It had an answer, and (for words) shares enough of the model's words.
/// A saved app counts as a match when it would run: it does the job the way it was taught.
pub fn matched(from: &str, offline: &str, model: &str) -> bool {
    match from { "saved app" => true, "nothing" => false, _ => crate::still::alike(offline, model) >= 0.35 }
}

/// Record one shadow run.
pub fn record(home: &Path, asked: &str, model: &str) {
    let (from, said) = offline(home, asked, model);
    let ok = matched(&from, &said, model);
    let what = format!("{} | offline: {from} | asked: {}", if ok { "match" } else { "miss" }, asked.chars().take(120).collect::<String>());
    let _ = crate::record::log_in(home, &crate::record::Event::new("openrappter", "shadow", &what));
}

/// The match score over the Record: (matches, runs).
pub fn score(home: &Path, from_day: &str) -> (usize, usize) {
    let r = crate::record::read_from(home, from_day);
    let s: Vec<_> = r.events.iter().filter(|e| e.kind == "shadow").collect();
    (s.iter().filter(|e| e.what.starts_with("match")).count(), s.len())
}
