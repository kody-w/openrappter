//! Back and Forward through past asks, the way a browser steps through pages. Read from the chat files the
//! creature already keeps (`chats/openrappter-<day>.json`, one ask and its answer per pair of turns).
//! Nothing new is stored: this only reads.

use serde_json::Value;
use std::path::Path;

#[derive(Clone, Debug, PartialEq)]
pub struct Turn { pub asked: String, pub said: String, pub at: String }

/// Every past ask, oldest first, across the newest `days` day files.
pub fn read(chats: &Path, days: usize) -> Vec<Turn> {
    let mut files: Vec<_> = std::fs::read_dir(chats).map(|d| d.filter_map(Result::ok).map(|e| e.path())
        .filter(|p| p.file_name().and_then(|n| n.to_str()).map(|n| n.starts_with("openrappter-") && n.ends_with(".json")).unwrap_or(false)).collect()).unwrap_or_default();
    files.sort();
    let skip = files.len().saturating_sub(days);
    let mut out = vec![];
    for f in &files[skip..] {
        let Some(v) = std::fs::read(f).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()) else { continue };
        let turns = v["turns"].as_array().cloned().unwrap_or_default();
        let mut i = 0;
        while i + 1 < turns.len() {
            let (u, r) = (&turns[i], &turns[i + 1]);
            if u["role"] == "user" && r["role"] == "assistant" {
                let asked = u["content"].as_str().unwrap_or("").trim().to_string();
                if !asked.is_empty() { out.push(Turn { asked, said: r["content"].as_str().unwrap_or("").to_string(), at: u["timestamp"].as_str().unwrap_or("").to_string() }); }
                i += 2;
            } else { i += 1; }
        }
    }
    out
}

/// "Back" and "Forward" from position `i` in `n` turns (n-1 = newest). None when there is nowhere to go.
pub fn back(i: usize) -> Option<usize> { i.checked_sub(1) }
pub fn forward(i: usize, n: usize) -> Option<usize> { (i + 1 < n).then_some(i + 1) }

/// The plain heading for a turn: "Ask 3 of 12, Dec 8" (the day only; files are kept per day).
pub fn heading(i: usize, n: usize, at: &str) -> String {
    const M: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    let when = match (at.get(5..7).and_then(|m| m.parse::<usize>().ok()), at.get(8..10).and_then(|d| d.parse::<u32>().ok())) {
        (Some(m), Some(d)) if (1..=12).contains(&m) => format!(", {} {d}", M[m - 1]), _ => String::new() };
    format!("Ask {} of {n}{when}", i + 1)
}

/// The saved chats that ship inside the app: the basics, answered with no model (Shared Presents).
pub fn starter() -> Vec<Turn> {
    let v: serde_json::Value = serde_json::from_str(include_str!("../starter/openrappter-starter.json")).unwrap_or_default();
    let t = v["turns"].as_array().cloned().unwrap_or_default();
    t.chunks(2).filter_map(|p| match p { [u, a] if u["role"] == "user" && a["role"] == "assistant" =>
        Some(Turn { asked: u["content"].as_str()?.into(), said: a["content"].as_str()?.into(), at: u["timestamp"].as_str().unwrap_or("").into() }), _ => None }).collect()
}
