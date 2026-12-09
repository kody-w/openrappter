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
    let out = crate::still::timed(std::process::Command::new(crate::layers::python()).arg("-I").arg(dir.join("engine.py")).arg(dir.join("saved")).arg(asked)
        .arg(std::env::temp_dir().join(format!("shadow-{}.json", std::process::id()))).env("STILL_QUIET_MISS", "1").env("STILL_DRY", "1").current_dir(&dir))?;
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

// ── The teaching round (sealed cases, a replay of past matches, merge, undo) ─────────────────────────────────────

/// Sealed or shown, fixed per ask: about 3 in 10 asks are sealed. Sealed asks are never taught from; only they
/// say whether offline is learning (the shown score only says it remembers).
pub fn sealed(asked: &str) -> bool {
    let h = asked.trim().to_lowercase().bytes().fold(0xcbf29ce484222325u64, |h, b| (h ^ b as u64).wrapping_mul(0x100000001b3));
    h % 10 < 3
}

/// Does the offline path match the model on this case right now? (No record, no state.)
pub fn check(home: &Path, asked: &str, model: &str) -> bool { let (f, s) = offline(home, asked, model); matched(&f, &s, model) }

pub struct Round { pub sealed_before: usize, pub sealed_after: usize, pub sealed_of: usize, pub shown_before: usize, pub shown_after: usize, pub shown_of: usize,
                   pub kept: usize, pub merged: usize, pub undone: usize, pub refused: usize }

/// One teaching round with a model: each shown miss (up to `cap`) may become a saved chat, written by the model and
/// kept by teach.py only if it passes its own checks. Then every case that matched before is replayed: if any no
/// longer matches, that change is undone. The score that counts is the sealed one.
pub fn teach_round(home: &Path, mind: &str, cap: usize, extra_apps: &[std::path::PathBuf]) -> Round {
    let _ = crate::still::engine(home, "");
    let mut seen = std::collections::HashSet::new();
    let cases: Vec<(String, String)> = crate::past::read(&home.join("chats"), 60).into_iter().rev()
        .filter(|t| !t.said.trim().is_empty() && seen.insert(t.asked.trim().to_lowercase())).map(|t| (t.asked, t.said)).collect();
    let (seal, shown): (Vec<_>, Vec<_>) = cases.iter().partition(|(a, _)| sealed(a));
    let n = |cs: &[&(String, String)]| cs.iter().filter(|(a, m)| check(home, a, m)).count();
    let (sealed_before, shown_before) = (n(&seal), n(&shown));
    let apps = home.join("still").join("saved");
    let teach = home.join("still").join("teach.py");
    let mut r = Round { sealed_before, sealed_after: 0, sealed_of: seal.len(), shown_before, shown_after: 0, shown_of: shown.len(), kept: 0, merged: 0, undone: 0, refused: 0 };
    let mut tape: Vec<&(String, String)> = shown.iter().copied().filter(|(a, m)| check(home, a, m)).collect();
    for (a, m) in shown.iter().copied().filter(|(a, m)| !check(home, a, m)).take(cap) {
        let snap = std::env::temp_dir().join(format!("still-snap-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&snap);
        let _ = std::process::Command::new("cp").arg("-R").arg(&apps).arg(&snap).status();
        let out = std::process::Command::new(crate::layers::python()).arg("-I").arg(&teach).arg(&apps).arg(mind).arg(a).arg(m).args(extra_apps).output();
        let v: serde_json::Value = out.ok().and_then(|o| serde_json::from_slice(&o.stdout).ok()).unwrap_or_default();
        if v["kept"] != true { r.refused += 1; continue; }
        if tape.iter().all(|(a2, m2)| check(home, a2, m2)) {
            if v["merged"] == true { r.merged += 1 } else { r.kept += 1 }
            if check(home, a, m) { tape.push(&(*shown.iter().find(|(x, _)| x == a).unwrap())); }
        } else {
            let _ = std::fs::remove_dir_all(&apps); let _ = std::process::Command::new("cp").arg("-R").arg(&snap).arg(&apps).status();
            r.undone += 1;
        }
    }
    r.sealed_after = n(&seal); r.shown_after = n(&shown);
    let what = format!("teaching round: sealed {} -> {} of {}; shown {} -> {} of {}; new {} merged {} undone {} refused {}",
        r.sealed_before, r.sealed_after, r.sealed_of, r.shown_before, r.shown_after, r.shown_of, r.kept, r.merged, r.undone, r.refused);
    let _ = crate::record::log_in(home, &crate::record::Event::new("openrappter", "teach", &what));
    r
}
