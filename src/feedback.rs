//! Beta feedback, kept on this machine only. Off until the person turns it on; nothing here opens a socket.
//! Notes go to `<home>/feedback/notes.jsonl`, one JSON object per line. Sharing is by hand: `--feedback export <file>`
//! writes a copy the person can read before deciding to send it themselves.
//!
//! openrappter --feedback on|off|status
//! openrappter --feedback note "<words>" [--pack <name>] [--task <id>] [--score 1-5]
//! openrappter --feedback mark <event> [--pack <name>]      (wow, stuck, done: local timestamps for time-to-wow)
//! openrappter --feedback show | export <file> | clear
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};

pub const KEY: &str = "feedbackOn";
pub const MAX_TEXT: usize = 4000;
pub const MARKS: &[&str] = &["start", "wow", "stuck", "done"];

pub fn on(home: &Path) -> bool { crate::settings::get(home, KEY).and_then(|v| v.as_bool()).unwrap_or(false) }
pub fn set_on(home: &Path, v: bool) -> std::io::Result<()> { crate::settings::set(home, KEY, Some(json!(v))) }
pub fn file(home: &Path) -> PathBuf { home.join("feedback").join("notes.jsonl") }

fn now() -> u64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) }

/// Add one entry. Refused (Ok(false)) while off, so nothing is kept the person did not ask for.
pub fn add(home: &Path, mut entry: Value) -> std::io::Result<bool> {
    if !on(home) { return Ok(false); }
    if let Some(t) = entry.get("text").and_then(|t| t.as_str()) {
        let cut: String = t.chars().take(MAX_TEXT).collect();
        entry["text"] = json!(cut);
    }
    entry["t"] = json!(now());
    let p = file(home);
    std::fs::create_dir_all(p.parent().unwrap())?;
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(&p)?;
    writeln!(f, "{}", serde_json::to_string(&entry).map_err(std::io::Error::other)?)?;
    Ok(true)
}

pub fn read_all(home: &Path) -> Vec<Value> {
    std::fs::read_to_string(file(home)).unwrap_or_default().lines().filter_map(|l| serde_json::from_str(l).ok()).collect()
}

/// Seconds from the first `start` mark to the first `wow` mark after it, per pack.
pub fn time_to_wow(entries: &[Value]) -> Vec<(String, u64)> {
    let mut out: Vec<(String, u64)> = Vec::new();
    let mut starts: std::collections::BTreeMap<String, u64> = Default::default();
    for e in entries {
        let (Some(m), Some(t)) = (e.get("mark").and_then(|v| v.as_str()), e.get("t").and_then(|v| v.as_u64())) else { continue };
        let pack = e.get("pack").and_then(|v| v.as_str()).unwrap_or("").to_string();
        match m {
            "start" => { starts.entry(pack).or_insert(t); }
            "wow" => if let Some(s) = starts.get(&pack) { if !out.iter().any(|(p, _)| p == &pack) { out.push((pack, t.saturating_sub(*s))); } },
            _ => {}
        }
    }
    out
}

fn opt<'a>(args: &'a [String], name: &str) -> Option<&'a str> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).map(String::as_str)
}

const FEEDBACK_HELP: &str = "Your own notes on how it went. They stay on this computer and are never sent.
  openrappter --feedback on         start keeping notes
  openrappter --feedback off        stop (notes already kept stay)
  openrappter --feedback status     on or off, and how many notes
  openrappter --feedback note \"<words>\" [--score 1-5]   keep a note
  openrappter --feedback mark start|wow|stuck|done      mark a moment
  openrappter --feedback show       read them back
  openrappter --feedback export <file>   copy them to a file you can read first
  openrappter --feedback clear      delete them
Next: openrappter --feedback on";

pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    let i = args.iter().position(|a| a == "--feedback")?;
    let verb = args.get(i + 1).map(String::as_str).unwrap_or("status");
    let mut extra = json!({});
    if let Some(p) = opt(args, "--pack") { extra["pack"] = json!(p); }
    if let Some(t) = opt(args, "--task") { extra["task"] = json!(t); }
    let off_msg = "Feedback is off. Turn it on with: openrappter --feedback on";
    let code = match verb {
        "on" => match set_on(home, true) {
            Ok(_) => { println!("Feedback is on. Notes stay in {} and are never sent.", file(home).display()); 0 }
            Err(e) => { eprintln!("Could not turn feedback on: {e}"); 1 }
        },
        "off" => match set_on(home, false) {
            Ok(_) => { println!("Feedback is off. Notes already kept stay until you run --feedback clear."); 0 }
            Err(e) => { eprintln!("Could not turn feedback off: {e}"); 1 }
        },
        "status" => { println!("Feedback is {}. {} note(s) in {}. Nothing is ever sent.", if on(home) { "on" } else { "off" }, read_all(home).len(), file(home).display()); 0 }
        "note" => {
            let Some(text) = args.get(i + 2).filter(|a| !a.starts_with("--")) else { eprintln!("--feedback note \"<words>\" [--pack <name>] [--task <id>] [--score 1-5]"); return Some(2) };
            extra["kind"] = json!("note"); extra["text"] = json!(text);
            if let Some(s) = opt(args, "--score") {
                match s.parse::<u8>() { Ok(n) if (1..=5).contains(&n) => extra["score"] = json!(n), _ => { eprintln!("--score must be 1 to 5"); return Some(2) } }
            }
            match add(home, extra) { Ok(true) => { println!("Kept on this machine."); 0 } Ok(false) => { eprintln!("{off_msg}"); 1 } Err(e) => { eprintln!("Could not keep it: {e}"); 1 } }
        }
        "mark" => {
            let Some(m) = args.get(i + 2).map(String::as_str).filter(|m| MARKS.contains(m)) else { eprintln!("--feedback mark start|wow|stuck|done [--pack <name>]"); return Some(2) };
            extra["kind"] = json!("mark"); extra["mark"] = json!(m);
            match add(home, extra) { Ok(true) => { println!("Marked {m}."); 0 } Ok(false) => { eprintln!("{off_msg}"); 1 } Err(e) => { eprintln!("Could not keep it: {e}"); 1 } }
        }
        "show" => {
            let all = read_all(home);
            if crate::tell::json_wanted(args) { for e in &all { println!("{e}"); } return Some(0); }
            if all.is_empty() { println!("No feedback notes yet."); }
            for (i, e) in all.iter().enumerate() {
                let when = e["t"].as_f64().map(|t| crate::record::local(t)).map(|s| s.get(..16).unwrap_or("").replace('T', " ")).unwrap_or_default();
                let what = match e["kind"].as_str() { Some("mark") => format!("marked {}", e["mark"].as_str().unwrap_or("")), _ => e["text"].as_str().unwrap_or("").to_string() };
                let extra = [e["pack"].as_str().map(|p| format!("pack {p}")), e["score"].as_u64().map(|n| format!("score {n} of 5"))].into_iter().flatten().collect::<Vec<_>>();
                println!("{}. {when}: {what}{}", i + 1, if extra.is_empty() { String::new() } else { format!(" ({})", extra.join(", ")) });
            }
            for (p, s) in time_to_wow(&all) { println!("time to wow{}: {s} s", if p.is_empty() { String::new() } else { format!(" ({p})") }); }
            0
        }
        "export" => {
            let Some(out) = args.get(i + 2) else { eprintln!("--feedback export <file>"); return Some(2) };
            match std::fs::copy(file(home), out) {
                Ok(_) => { println!("Wrote {out}. Read it first; send it yourself only if you want to."); 0 }
                Err(e) => { eprintln!("Nothing to export ({e})."); 1 }
            }
        }
        "clear" => { let _ = std::fs::remove_file(file(home)); println!("Feedback notes deleted."); 0 }
        "help" | "--help" | "-h" => { println!("{FEEDBACK_HELP}"); 0 }
        _ => { eprintln!("{FEEDBACK_HELP}"); 2 }
    };
    Some(code)
}
