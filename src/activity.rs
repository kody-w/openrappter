//! What the controllers are doing right now, read from their own exhaust.
//!
//! The idea (live activity, not only saved jobs) is borrowed from a voice face built on n8n's Nod and written here
//! from nothing. The source is the step log the Pulse controller already writes for every use of a controller:
//! nothing new is asked of any controller, and nothing is sent anywhere.

use serde_json::Value;
use std::path::PathBuf;

/// How far back a step still counts as "now", in seconds.
pub const NOW: f64 = 15.0 * 60.0;

/// Pulse's step log: `PULSE_STATE/steps.jsonl`, or `~/.openrappter/pulse/steps.jsonl`.
pub fn steps_file() -> PathBuf {
    match std::env::var("PULSE_STATE") { Ok(d) if !d.is_empty() => PathBuf::from(d), _ => crate::needs::home().join(".openrappter").join("pulse") }.join("steps.jsonl")
}

/// `2026-12-07T11:19:28-0500` (or `+05:30`, or `Z`) as seconds since 1970. None when it is not that shape.
pub fn when(s: &str) -> Option<f64> {
    let s = s.trim();
    let n = |a: usize, b: usize| s.get(a..b)?.parse::<i64>().ok();
    let (y, mo, d, h, mi, se) = (n(0, 4)?, n(5, 7)?, n(8, 10)?, n(11, 13)?, n(14, 16)?, n(17, 19)?);
    let zone = s.get(19..).unwrap_or("").replace(':', "");
    let off = match zone.as_str() { "" | "Z" => 0, z if z.len() == 5 => {
        let sign = match &z[..1] { "+" => 1, "-" => -1, _ => return None };
        sign * (z[1..3].parse::<i64>().ok()? * 3600 + z[3..5].parse::<i64>().ok()? * 60) } _ => return None };
    // days from 1970-01-01 to the date (Howard Hinnant's civil-days method)
    let (yy, m) = if mo <= 2 { (y - 1, mo + 9) } else { (y, mo - 3) };
    let era = yy.div_euclid(400); let yoe = yy - era * 400;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + (153 * m + 2) / 5 + d - 1;
    let days = era * 146097 + doe - 719468;
    Some((days * 86400 + h * 3600 + mi * 60 + se - off) as f64)
}

/// "just now", "4 minutes ago".
pub fn ago(secs: f64) -> String {
    let m = (secs.max(0.0) / 60.0).floor() as i64;
    match m { 0 => "just now".into(), 1 => "1 minute ago".into(), m => format!("{m} minutes ago") }
}

/// One line per controller used in the last fifteen minutes, newest first, at most five:
/// "Digest: 1 sealed of 1 looked at (4 minutes ago)". Looking at the pulse itself is not counted as work.
pub fn live(text: &str, now: f64) -> Vec<String> {
    let mut seen: Vec<(f64, String, String)> = vec![];
    for l in text.lines() {
        let Ok(v) = serde_json::from_str::<Value>(l) else { continue };
        let s = |k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").trim().to_string();
        if matches!(s("action").as_str(), "beat" | "need" | "standing") { continue; }
        let Some(at) = when(&s("at")) else { continue };
        if now - at > NOW || at - now > 60.0 { continue; }
        let name = match s("controller") { c if c.is_empty() => "Pulse".to_string(), c => { let mut ch = c.chars(); ch.next().map(|f| f.to_uppercase().chain(ch).collect()).unwrap_or(c) } };
        let said = s("said").split_whitespace().collect::<Vec<_>>().join(" ");
        let said = if said.is_empty() { s("action") } else { said.chars().take(90).collect() };
        match seen.iter_mut().find(|x| x.1.eq_ignore_ascii_case(&name)) { Some(x) if x.0 <= at => { *x = (at, name, said); } Some(_) => {} None => seen.push((at, name, said)) }
    }
    seen.sort_by(|a, b| b.0.total_cmp(&a.0));
    seen.into_iter().take(5).map(|(at, n, s)| format!("{n}: {} ({})", s.trim_end_matches('.'), ago(now - at))).collect()
}

/// The live lines from this computer's step log. Nothing when there is no log or nothing happened lately.
pub fn look(now: f64) -> Vec<String> { std::fs::read_to_string(steps_file()).map(|t| live(&t, now)).unwrap_or_default() }

/// The quiet note for what the controllers are doing: None when nothing happened lately or when the same
/// controllers are already shown (a new note only when who is working changes, never every minute).
pub fn note_words(lines: &[String], shown: &str) -> Option<String> {
    if lines.is_empty() { return None; }
    let who: Vec<&str> = lines.iter().filter_map(|l| l.split(':').next()).collect();
    if who.join(",") == shown { return None; }
    Some(format!("Your controllers right now: {}.", lines.iter().map(|l| l.trim_end_matches('.')).collect::<Vec<_>>().join("; ")))
}

/// Who a note was about, kept so the same set is not shown twice.
pub fn who(lines: &[String]) -> String { lines.iter().filter_map(|l| l.split(':').next()).collect::<Vec<_>>().join(",") }

/// Drop the note into the quiet stream (one button, so it never pops open). True when one was dropped.
pub fn drop_note(home: &std::path::Path, lines: &[String], shown: &mut String, now: f64) -> bool {
    let Some(words) = note_words(lines, shown) else { return false };
    *shown = who(lines);
    crate::needs::NeedsQueue::new(Some(home.join("needs"))).add(&crate::needs::Need::new(&format!("activity-{}", now as u64), &words, vec![crate::needs::NeedOption::new("Thanks")]).source("openrappter-activity"));
    true
}
