//! Answering with no model (the "Shared Presents" and "Living Holograms" papers): when no mind can be reached,
//! OpenRappter still answers, from what it can do without thinking. First a paid layer that answers offline; then
//! the record itself: a past answer to the same question, replayed and said to be from before; then a few fixed
//! reflexes (the time, the date, what it can do). It never pretends to think: every answer says where it came from.

use std::path::Path;

/// Starter answers are said as they are (they were written to be true with or without a mind).
const STARTER_PLAIN: bool = true;

fn words(s: &str) -> Vec<String> { s.to_lowercase().split(|c: char| !c.is_alphanumeric()).filter(|w| w.len() > 2).map(str::to_string).collect() }

/// How alike two asks are: shared words over all words (0 to 1).
pub fn alike(a: &str, b: &str) -> f64 {
    let (x, y) = (words(a), words(b));
    if x.is_empty() || y.is_empty() { return 0.0; }
    let both = x.iter().filter(|w| y.contains(w)).count() as f64;
    let all = (x.len() + y.len()) as f64 - both;
    both / all
}

/// The saved-chat engine and the free saved apps, shipped inside the app (written out once per version).
const FILES: [(&str, &str); 12] = [
    ("engine.py", include_str!("../still/engine.py")),
    ("teach.py", include_str!("../still/teach.py")),
    ("saved/big_files.brainstem.json", include_str!("../still/saved/big_files.brainstem.json")),
    ("saved/space_check.brainstem.json", include_str!("../still/saved/space_check.brainstem.json")),
    ("agents/0ce6f01bd461066d.py", include_str!("../still/agents/0ce6f01bd461066d.py")),
    ("agents/124a64640e3a9b89.py", include_str!("../still/agents/124a64640e3a9b89.py")),
    ("lab.py", include_str!("../still/lab.py")),
    ("labs/privacy/program.md", include_str!("../still/labs/privacy/program.md")),
    ("labs/privacy/lab.json", include_str!("../still/labs/privacy/lab.json")),
    ("labs/privacy/rules.json", include_str!("../still/labs/privacy/rules.json")),
    ("habits/layer.py", include_str!("../still/habits/layer.py")),
    ("habits/layer.json", include_str!("../still/habits/layer.json")),
];

/// The files shipped inside the app (engine, free saved chats, free agents).
pub fn shipped() -> &'static [(&'static str, &'static str)] { &FILES }

/// The stamp: the version plus a fingerprint of every shipped file, so any change to them reinstalls.
fn stamp() -> String {
    let mut h: u64 = 0xcbf29ce484222325; // FNV-1a: stable across builds and Rust versions.
    for (f, body) in FILES { for b in f.bytes().chain([0]).chain(body.bytes()).chain([0]) { h ^= b as u64; h = h.wrapping_mul(0x100000001b3); } }
    format!("{} {:016x}", env!("CARGO_PKG_VERSION"), h)
}

fn install(home: &Path) -> Option<std::path::PathBuf> {
    let dir = home.join("still");
    let stamp_file = dir.join("version");
    let want = stamp();
    if std::fs::read_to_string(&stamp_file).ok().as_deref() != Some(want.as_str()) {
        for (f, body) in FILES { let p = dir.join(f); std::fs::create_dir_all(p.parent()?).ok()?; std::fs::write(&p, body).ok()?; }
        // Habits are open machinery and run as one of your own layers; a file layers/habits.off keeps them off.
        if !home.join("layers").join("habits.off").exists() {
            let to = home.join("layers").join("habits");
            std::fs::create_dir_all(&to).ok()?;
            for f in ["layer.py", "layer.json"] { std::fs::copy(dir.join("habits").join(f), to.join(f)).ok()?; }
        }
        std::fs::write(&stamp_file, &want).ok()?;
    }
    Some(dir)
}

/// How long the engine may run before it is stopped (20 s; `OPENRAPPTER_ENGINE_SECS` sets it, for tests).
fn engine_limit() -> std::time::Duration {
    std::time::Duration::from_secs(std::env::var("OPENRAPPTER_ENGINE_SECS").ok().and_then(|s| s.parse().ok()).unwrap_or(20))
}

/// Run the engine with a time limit: past it the engine is killed and it is a plain miss (no answer).
pub(crate) fn timed(cmd: &mut std::process::Command) -> Option<std::process::Output> { crate::procs::run_within(cmd, engine_limit()) }

/// The saved-chat engine: the saved chat picks the agent and its order; the chat asks the person for each detail,
/// then the agent.py runs with their answers. Empty when no saved app fits.
pub fn engine(home: &Path, asked: &str) -> Option<String> {
    let dir = install(home)?;
    let out = timed(crate::layers::py_cmd(crate::layers::python()).arg(dir.join("engine.py")).arg(dir.join("saved")).arg(asked)
        .arg(home.join("still-chat.json")).env("STILL_QUIET_MISS", "1").current_dir(&dir))?;
    let v: serde_json::Value = serde_json::from_slice(&out.stdout).ok()?;
    v["text"].as_str().map(str::trim).filter(|t| !t.is_empty()).map(str::to_string)
}

/// The saved-chat engine for one key (a rappid): only that key's saved chats, so only the agents they name can load.
pub fn engine_for(home: &Path, rappid: &str, asked: &str) -> Option<String> {
    let dir = install(home)?;
    let keyed = crate::rappid::folder(home, rappid)?;
    let state = home.join(format!("still-chat-{}.json", crate::rappid::hash_of(rappid)?));
    let out = timed(crate::layers::py_cmd(crate::layers::python()).arg(dir.join("engine.py")).arg(&keyed).arg(asked)
        .arg(state).env("STILL_QUIET_MISS", "1").current_dir(&dir))?;
    let v: serde_json::Value = serde_json::from_slice(&out.stdout).ok()?;
    v["text"].as_str().map(str::trim).filter(|t| !t.is_empty()).map(str::to_string)
}

/// The answer, with no model. `now` is (local "h:mm AM", local date words) so tests can fix the clock.
pub fn answer(home: &Path, asked: &str, now: (&str, &str)) -> String { answer_as(home, asked, now, true) }

/// The same, knowing whether the person has signed in, so a miss can name the one next step that helps.
pub fn answer_as(home: &Path, asked: &str, now: (&str, &str), signed_in: bool) -> String {
    if let Some(t) = crate::layers::hungry(home, asked) { return t; }
    if let Some(t) = engine(home, asked) { return t; }
    answer_offline(home, asked, now, signed_in)
}

/// The basics, past answers and reflexes: everything the offline path has except running a saved app.
/// `skip_said`: a reply never to replay (the shadow run passes the model's fresh answer, so it can't copy it).
pub fn answer_without_engine(home: &Path, asked: &str, now: (&str, &str), skip_said: Option<&str>) -> String {
    offline(home, asked, now, skip_said, true, true)
}

/// The same, knowing whether the person has signed in: a no-match then gives the one next step that is true for them.
pub fn answer_offline(home: &Path, asked: &str, now: (&str, &str), signed_in: bool) -> String {
    offline(home, asked, now, None, signed_in, false)
}

/// The time or the date, from this device's clock, when that is the whole ask (whole words only). Always answered
/// here, mind or no mind: a model has no clock and would refuse or guess.
pub fn clock(asked: &str, now: (&str, &str)) -> Option<String> {
    let q = asked.to_lowercase();
    let w: Vec<&str> = q.split(|c: char| !c.is_alphanumeric() && c != '\'').filter(|w| !w.is_empty()).collect();
    let whole = |asks: &[&str]| asks.iter().any(|a| w.join(" ") == *a);
    if whole(&["what time is it", "what's the time", "whats the time", "what time is it now", "what's the time now", "time"]) { return Some(format!("It's {}.", now.0)); }
    if whole(&["what's the date", "whats the date", "what's the date today", "whats the date today", "what is the date", "what is the date today",
        "what day is it", "what day is it today", "what's today", "whats today", "what is today", "what's today's date", "whats todays date", "date", "today"]) { return Some(format!("Today is {}.", now.1)); }
    None
}

fn offline(home: &Path, asked: &str, now: (&str, &str), skip_said: Option<&str>, signed_in: bool, replay: bool) -> String {
    let q = asked.to_lowercase();
    if let Some(t) = clock(asked, now) { return t; }
    // The person's own past asks, then the saved chats that ship with the app (so it survives the basics from day one).
    // Hard stop (rule 3741): with no model, only answers known to be right are given. The person's own past answers are
    // never replayed to the person (a past answer to a different or changing ask, like the weather, would be made up);
    // only the shipped, checked saved chats are. The shadow run (a measurement, never shown) may still compare them.
    let mut past = crate::past::starter();
    if replay { past.extend(crate::past::read(&home.join("chats"), 60)); }
    if let Some(t) = past.iter().rev().filter(|t| !t.said.trim().is_empty() && !t.said.trim_start().starts_with("I can't think right now") && Some(t.said.trim()) != skip_said.map(str::trim)).map(|t| (alike(asked, &t.asked), t)).filter(|(s, _)| *s >= 0.6)
        .max_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal)).map(|(_, t)| t) {
        return if t.at.starts_with("2026-12-08T00:00:00") && t.asked.len() < 60 && STARTER_PLAIN { t.said.trim().to_string() }
            else { format!("I can't think right now, so here is what I said when you asked this before: {}", t.said.trim()) };
    }
    if q.contains("what can you do") || q.contains("help") {
        return "Right now I can tell you the time and date, check your free space, find big files, and repeat what I said before.".into();
    }
    if !signed_in { return "I can't think until you sign in: open my menu and choose Sign me in. Until then I can check your free space or find big files.".into(); }
    "I can't think right now, and I haven't answered this before. Ask me again in a little while and I'll think it through.".into()
}
