//! What happened while the person was away, as one calm line in the window: jobs that came to an end, what it mended, what waits
//! for a word. Only when they come back after some hours, only when there is something, once. It is no message: nothing pings,
//! and it is not kept in the talk.
use serde_json::{json, Value};
use std::path::Path;

/// Away for less than this is no absence.
const HOURS: f64 = 4.0;

/// `{"t":"away"}`: the window was opened. `{"t":"away","here":true}`: the person said something, so they are here.
pub fn handle(home: &Path, m: &Value, now: f64) -> Value {
    let kept = home.join("mind").join("away.json");
    let last = read(home)["seen"].as_f64();
    let r = match last { Some(t) if m["here"] != true && now - t > HOURS * 3600.0 => since(home, t), _ => json!({"ok": true}) };
    let told = if r["line"].is_string() { json!({"at": now, "line": r["line"], "mended": r["mended"]}) } else { read(home)["told"].clone() };
    let _ = std::fs::create_dir_all(home.join("mind"));
    let _ = crate::kept::write_private(&kept, json!({"seen": now, "told": told}).to_string().as_bytes());
    r
}
fn read(home: &Path) -> Value { std::fs::read(home.join("mind").join("away.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default() }

/// What the window told them today, and the abilities it named: they may ask about it ("what was wrong with it?").
pub fn told(home: &Path, now: f64) -> Option<(String, Vec<String>)> {
    let t = read(home)["told"].clone();
    if now - t["at"].as_f64()? > 16.0 * 3600.0 { return None; }
    Some((t["line"].as_str()?.into(), t["mended"].as_array().into_iter().flatten().filter_map(|n| n.as_str().map(String::from)).collect()))
}

fn since(home: &Path, t: f64) -> Value {
    let plays = crate::play::all(home);
    let ended = |state: &str| -> Vec<String> { plays.iter().filter(|p| p.state == state && !p.quiet && p.ended.is_some_and(|e| e > t)).map(|p| quoted(&p.words)).collect() };
    let (done, failed) = (ended("done"), ended("failed"));
    let asks: Vec<String> = plays.iter().filter(|p| p.state == "asks").map(|p| quoted(&p.words)).collect();
    let grown = std::fs::read(home.join("mind").join("grow.json")).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).unwrap_or_default();
    let (mut mended, mut better, mut names) = (vec![], vec![], vec![]);
    for f in grown["faults"].as_array().into_iter().flatten().filter(|f| f["state"] == "mended" && f["settled"].as_f64().is_some_and(|e| e > t)) {
        names.push(f["name"].clone());
        let name = apart(f["name"].as_str().unwrap_or(""));
        let to = if f["short"] == true { &mut better } else { &mut mended };
        if !name.is_empty() && !to.contains(&name) { to.push(name); }
    }
    let mut did = vec![];
    if !done.is_empty() { did.push(format!("finished {}", few(&done, "jobs"))); }
    if !mended.is_empty() { did.push(format!("mended {}", few(&mended, "abilities"))); }
    if !better.is_empty() { did.push(format!("made {} better", few(&better, "abilities"))); }
    let mut line = vec![];
    if !did.is_empty() { line.push(format!("While you were away I {}.", and(&did))); }
    if !failed.is_empty() { line.push(format!("I couldn't finish {}.", few(&failed, "jobs"))); }
    if !asks.is_empty() { line.push(format!("{} {} a word from you.", few(&asks, "jobs"), if asks.len() == 1 { "needs" } else { "need" })); }
    if line.is_empty() { return json!({"ok": true}); }
    let mut line = line.join(" ");
    if let Some(c) = line.get(..1).map(str::to_uppercase) { line.replace_range(..1, &c); }
    json!({"ok": true, "line": line, "mended": names, "open": !(done.is_empty() && failed.is_empty() && asks.is_empty())})
}
fn quoted(words: &str) -> String {
    let t = crate::play::title(words);
    format!("\u{201c}{}\u{201d}", if t.chars().count() <= 48 { t } else { format!("{}...", t.chars().take(45).collect::<String>().trim_end()) })
}
/// One or two by name, more of them as a number.
fn few(all: &[String], what: &str) -> String { if all.len() <= 2 { and(all) } else { format!("{} {what}, among them {}", all.len(), all[0]) } }
fn and(all: &[String]) -> String {
    match all { [] => String::new(), [a] => a.clone(), [most @ .., last] => format!("{} and {last}", most.join(", ")) }
}
/// GardenBeds as a person writes it: Garden Beds.
fn apart(name: &str) -> String {
    let mut out = String::new(); let mut small = false;
    for c in name.chars() { if c.is_uppercase() && small { out.push(' '); } small = c.is_lowercase() || c.is_ascii_digit(); out.push(c); }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn who_comes_back_hears_in_one_line_what_happened() {
        let h = std::env::temp_dir().join(format!("away-{}", std::process::id())); let _ = std::fs::remove_dir_all(&h);
        let plays = h.join("mind").join("plays"); std::fs::create_dir_all(&plays).unwrap();
        let (seen, now) = (1_000_000.0, 1_000_000.0 + 9.0 * 3600.0);
        let play = |id: &str, words: &str, state: &str, ended: Option<f64>, quiet: bool| std::fs::write(plays.join(format!("{id}.json")), json!({"id": id, "words": words, "state": state, "made": 1.0, "ended": ended, "quiet": quiet}).to_string()).unwrap();
        let back = |now: f64| handle(&h, &json!({"t": "away"}), now);
        play("play-1", "Compare the three roof quotes", "done", Some(seen + 60.0), false);
        assert_eq!(back(seen), json!({"ok": true}), "the first time there is nothing it could be away from");
        assert_eq!(back(seen + 3600.0), json!({"ok": true}), "an hour is no absence");
        handle(&h, &json!({"t": "away", "here": true}), seen);
        let r = back(now); assert_eq!((r["line"].as_str(), &r["open"]), (Some("While you were away I finished \u{201c}Compare the three roof quotes\u{201d}."), &json!(true)));
        assert_eq!(back(now + 1.0), json!({"ok": true}), "once");
        // Nothing new on a watch says nothing; what broke and was mended is told; what waits comes last.
        std::fs::remove_file(plays.join("play-1.json")).unwrap(); play("play-2", "Watch the ticket page", "done", Some(seen + 90.0), true);
        handle(&h, &json!({"here": true}), seen); assert_eq!(back(now), json!({"ok": true}));
        std::fs::write(h.join("mind").join("grow.json"), json!({"faults": [{"name": "GardenBeds", "state": "mended", "short": true, "settled": seen + 5.0}, {"name": "Tides", "state": "mended", "settled": seen + 6.0}, {"name": "Old", "state": "mended", "settled": seen - 6.0}, {"name": "Odd", "state": "left", "settled": seen + 6.0}]}).to_string()).unwrap();
        play("play-3", "book the ferry", "asks", None, false);
        handle(&h, &json!({"here": true}), seen); let r = back(now);
        assert_eq!(r["line"], "While you were away I mended Tides and made Garden Beds better. \u{201c}book the ferry\u{201d} needs a word from you.");
        let (line, names) = told(&h, now + 60.0).unwrap(); assert!(line.contains("Garden Beds") && names == ["GardenBeds", "Tides"], "{line} {names:?}");
        handle(&h, &json!({"here": true}), now + 61.0); assert!(told(&h, now + 62.0).is_some() && told(&h, now + 20.0 * 3600.0).is_none(), "for that day");
        for n in 4..8 { play(&format!("play-{n}"), &format!("job {n}"), "done", Some(seen + n as f64), false); } std::fs::remove_file(plays.join("play-3.json")).unwrap(); std::fs::remove_file(h.join("mind").join("grow.json")).unwrap();
        handle(&h, &json!({"here": true}), seen); let r = back(now); assert!(r["line"].as_str().unwrap().starts_with("While you were away I finished 4 jobs, among them \u{201c}job "), "{r}");
        let _ = std::fs::remove_dir_all(&h);
    }
}
