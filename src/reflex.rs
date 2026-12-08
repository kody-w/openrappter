//! The body between model turns (Living Holograms, "two clocks"). Model turns are the mind: slow and recorded.
//! Reflexes are the body: plain rules kept as data in `reflexes.json`, run with no model, no network and no files
//! beyond what they watch. What they did is kept in `reflex-log.jsonl` and handed to the next model turn, which may
//! change a rule (within limits, with one-step undo). Nothing a reflex does is final until a model turn has seen it.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// The kinds of thing a reflex may watch. Closed on purpose: a model turn cannot invent a new kind.
pub const WATCHES: [&str; 3] = ["new_files", "hour", "idle_minutes"];
/// At most this many rules; a model turn may not grow the body past it.
pub const MAX_RULES: usize = 12;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Rule {
    /// What it watches: one of WATCHES.
    pub watch: String,
    /// For new_files: the folder (under home); for hour: the hour 0-23; for idle_minutes: the minutes.
    pub at: String,
    /// The plain line it says when it fires.
    pub say: String,
    /// Who set it: "start" (shipped) or "mind" (a model turn).
    #[serde(default = "start")]
    pub by: String,
}
fn start() -> String { "start".into() }

/// The rules a new creature starts with.
pub fn starting_rules() -> Vec<Rule> {
    vec![
        Rule { watch: "new_files".into(), at: "Downloads".into(), say: "{n} new files landed in Downloads.".into(), by: start() },
        Rule { watch: "idle_minutes".into(), at: "50".into(), say: "You've been at it a while. Stretch?".into(), by: start() },
    ]
}

pub fn rules_path(home: &Path) -> PathBuf { home.join("reflexes.json") }
pub fn log_path(home: &Path) -> PathBuf { home.join("reflex-log.jsonl") }

pub fn load(home: &Path) -> Vec<Rule> {
    fs::read_to_string(rules_path(home)).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_else(starting_rules)
}

fn save(home: &Path, rules: &[Rule]) -> std::io::Result<()> {
    let p = rules_path(home);
    if p.exists() { let _ = fs::copy(&p, home.join("reflexes.before.json")); }
    fs::write(p, serde_json::to_vec_pretty(rules).unwrap_or_default())
}

/// The world as one tick sees it. Gathered by the caller, so firing is a pure function of rules + world + memory.
#[derive(Clone, Debug, Default)]
pub struct World { pub files: Vec<(String, usize)>, pub hour: u32, pub idle_minutes: u64 }

/// Pure: which rules fire, given what they last saw (`seen`, one value per rule). Returns lines said and the new `seen`.
pub fn fire(rules: &[Rule], world: &World, seen: &[String]) -> (Vec<String>, Vec<String>) {
    let mut said = vec![]; let mut now = vec![];
    for (i, r) in rules.iter().enumerate() {
        let before = seen.get(i).cloned().unwrap_or_default();
        let (value, fires, n) = match r.watch.as_str() {
            "new_files" => {
                let c = world.files.iter().find(|(f, _)| *f == r.at).map(|x| x.1).unwrap_or(0);
                let was: usize = before.parse().unwrap_or(c);
                (c.to_string(), c > was, c.saturating_sub(was))
            }
            "hour" => { let v = world.hour.to_string(); (v.clone(), r.at == v && before != v, 0) }
            "idle_minutes" => {
                let over = r.at.parse::<u64>().map(|m| world.idle_minutes >= m).unwrap_or(false);
                (over.to_string(), over && before != "true", 0)
            }
            _ => (before.clone(), false, 0),
        };
        if fires { said.push(r.say.replace("{n}", &n.to_string())); }
        now.push(value);
    }
    (said, now)
}

fn secs() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) }

/// Look at the world as the person's computer has it. Counting files only; nothing is read or moved.
pub fn look(user_home: &Path, rules: &[Rule], hour: u32, idle_minutes: u64) -> World {
    let files = rules.iter().filter(|r| r.watch == "new_files").map(|r| {
        let n = fs::read_dir(user_home.join(&r.at)).map(|d| d.filter_map(Result::ok).filter(|e| !e.file_name().to_string_lossy().starts_with('.')).count()).unwrap_or(0);
        (r.at.clone(), n)
    }).collect();
    World { files, hour, idle_minutes }
}

/// One tick: fire, remember what was seen, and log anything said. Returns the lines said.
pub fn tick(home: &Path, world: &World) -> Vec<String> {
    let rules = load(home);
    let seen_p = home.join("reflex-seen.json");
    let seen: Vec<String> = fs::read_to_string(&seen_p).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
    let (said, now) = fire(&rules, world, &seen);
    let _ = fs::write(&seen_p, serde_json::to_vec(&now).unwrap_or_default());
    if !said.is_empty() {
        use std::io::Write;
        if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(log_path(home)) {
            for s in &said { let _ = writeln!(f, "{}", json!({"at": secs(), "said": s})); }
        }
    }
    said
}

/// What the body did since the last model turn, as one plain paragraph for the mind, and the log is closed off.
/// None when nothing happened. The closed log is kept beside it (`reflex-log.seen.jsonl`) so nothing is lost.
pub fn hand_to_mind(home: &Path) -> Option<String> {
    let p = log_path(home);
    let lines: Vec<String> = fs::read_to_string(&p).ok()?.lines()
        .filter_map(|l| serde_json::from_str::<Value>(l).ok()).filter_map(|v| v["said"].as_str().map(str::to_string)).collect();
    if lines.is_empty() { return None; }
    let old = fs::read_to_string(home.join("reflex-log.seen.jsonl")).unwrap_or_default();
    let _ = fs::write(home.join("reflex-log.seen.jsonl"), old + &fs::read_to_string(&p).unwrap_or_default());
    let _ = fs::remove_file(&p);
    let rules: Vec<String> = load(home).iter().map(|r| format!("{} {} -> \"{}\"", r.watch, r.at, r.say)).collect();
    Some(format!("[While you were between turns, your reflexes noticed: {}. Your reflexes now: {}. To change one, add one line to your reply: REFLEX {{\"watch\": one of {:?}, \"at\": \"...\", \"say\": \"...\"}}. Mention what they noticed only if it helps.]",
        lines.join(" "), rules.join("; "), WATCHES))
}

/// A model turn changing the body: the first `REFLEX {...}` line in its reply. Checked against the limits; the old
/// rules are kept for one-step undo. Returns the reply without that line, and what changed (if anything).
pub fn take_from_mind(home: &Path, reply: &str) -> (String, Option<String>) {
    let mut changed = None; let mut kept = vec![];
    for line in reply.lines() {
        let t = line.trim();
        if changed.is_none() && t.starts_with("REFLEX ") {
            changed = Some(match serde_json::from_str::<Rule>(&t[7..]).ok().filter(|r| WATCHES.contains(&r.watch.as_str()) && !r.say.trim().is_empty() && r.say.len() <= 160 && r.at.len() <= 40 && !r.at.contains("..")) {
                Some(mut r) if r.watch != "hour" || hour_of(&r.at).is_some() => {
                    r.by = "mind".into();
                    if r.watch == "hour" { r.at = hour_of(&r.at).unwrap_or_default(); }
                    let mut rules = load(home);
                    rules.retain(|x| !(x.watch == r.watch && x.at == r.at));
                    if rules.len() >= MAX_RULES { "That would be too many habits; none changed.".to_string() }
                    else { let s = format!("New habit: {} ({} {}).", r.say, r.watch, r.at); rules.push(r); let _ = save(home, &rules); s }
                }
                _ => "A habit change was not allowed; none changed.".to_string(),
            });
            continue;
        }
        kept.push(line);
    }
    (kept.join("\n").trim().to_string(), changed)
}

/// "17", "17:00", "5pm", "5 pm" -> "17". None when it is not an hour of the day.
pub fn hour_of(at: &str) -> Option<String> {
    let t = at.trim().to_lowercase().replace(' ', "");
    let (num, pm, am) = (t.trim_end_matches("pm").trim_end_matches("am"), t.ends_with("pm"), t.ends_with("am"));
    let h: u32 = num.split(':').next()?.parse().ok()?;
    let h = if pm && h < 12 { h + 12 } else if am && h == 12 { 0 } else { h };
    (h < 24 && (!(pm || am) || (1..=12).contains(&num.split(':').next()?.parse::<u32>().ok()?))).then(|| h.to_string())
}

/// One-step undo of the last change to the rules.
pub fn undo(home: &Path) -> bool {
    let b = home.join("reflexes.before.json");
    b.exists() && fs::rename(&b, rules_path(home)).is_ok()
}
