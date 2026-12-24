//! Every chat is kept as the file a Brainstem exports (brainstem.json): what was asked, what ran, and the answer. So it
//! can be backed up, opened in a Brainstem, or run again on any of the two. Same folder, names and shape as the
//! TypeScript gateway's (`gateway/transcript.ts`), so the history it kept carries on here.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Of the asks that stood alone (no conversation named), only the newest stay.
const MOST_ALONE: usize = 500;
const MOST_IN_ONE: u64 = 4 << 20;

pub fn folder(home: &Path) -> PathBuf { home.join("transcripts") }

/// The id comes from whoever asks: only a plain one is a file name as it stands. Not one with capitals: many disks
/// take `Work` and `work` for the same.
pub fn file(home: &Path, id: &str) -> PathBuf {
    let device = ["con", "prn", "aux", "nul"].contains(&id)
        || (id.len() == 4 && (id.starts_with("com") || id.starts_with("lpt")) && id.as_bytes()[3].is_ascii_digit());
    let plain = !device && (1..=80).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-');
    if plain { return folder(home).join(format!("{id}.json")); }
    let mut name = String::new();
    for c in id.chars() {
        if c.is_ascii_alphanumeric() || c == '_' || c == '-' { name.push(c) } else if !name.ends_with('_') { name.push('_') }
    }
    let name: String = name.chars().take(40).collect();
    folder(home).join(format!("{name}-{}.json", &crate::premium::sha256_hex(id.as_bytes())[..12]))
}

fn read(home: &Path, id: &str) -> Option<Value> {
    serde_json::from_slice::<Value>(&std::fs::read(file(home, id)).ok()?).ok().filter(|v| v["turns"].is_array())
}

/// One writer at a time.
static ONE: Mutex<()> = Mutex::new(());

/// The last `limit` turns of a conversation, oldest first, as (role, words).
pub fn said_before(home: &Path, id: &str, limit: usize) -> Vec<(String, String)> {
    let all: Vec<_> = read(home, id).and_then(|v| v["turns"].as_array().cloned()).unwrap_or_default().iter().filter_map(|t| {
        let (role, words) = (t["role"].as_str()?, t["content"].as_str()?.trim());
        (["user", "assistant"].contains(&role) && !words.is_empty()).then(|| (role.to_string(), words.to_string()))
    }).collect();
    all[all.len().saturating_sub(limit)..].to_vec()
}

/// The talk as a window shows it: words without marks, and the page that came with an answer.
pub fn shown_before(app: &Path, home: &Path, id: &str, limit: usize) -> Vec<Value> {
    let all: Vec<_> = read(home, id).and_then(|v| v["turns"].as_array().cloned()).unwrap_or_default().into_iter()
        .filter(|t| matches!(t["role"].as_str(), Some("user" | "assistant")) && t["content"].as_str().is_some_and(|c| !c.trim().is_empty())).collect();
    all[all.len().saturating_sub(limit)..].iter().map(|t| {
        let said = t["content"].as_str().unwrap_or("").trim();
        if t["role"] == "user" { return json!({"role": "user", "content": said}); }
        let (words, page) = crate::ui_page::in_talk(app, said, t["agent_logs"].as_str().unwrap_or(""));
        let mut one = json!({"role": "assistant", "content": words});
        if let Some(p) = page { one["page"] = p; }
        one
    }).collect()
}

/// The same turns as they go back to the mind: with what its abilities did, in the form `mind::history_messages` takes.
/// Words alone make it doubt, and then deny, that it ever looked.
pub fn turns_before(home: &Path, id: &str, limit: usize) -> Vec<std::collections::BTreeMap<String, String>> {
    let all: Vec<_> = read(home, id).and_then(|v| v["turns"].as_array().cloned()).unwrap_or_default().iter().filter_map(|t| {
        let (role, words) = (t["role"].as_str()?, t["content"].as_str()?.trim());
        if !["user", "assistant"].contains(&role) || words.is_empty() { return None; }
        let mut one = std::collections::BTreeMap::from([("role".to_string(), role.to_string()), ("content".to_string(), words.to_string())]);
        if let Some(l) = t["agent_logs"].as_str().filter(|l| !l.is_empty()) { one.insert("agent_logs".into(), l.into()); }
        if t["calls"].is_array() { one.insert("calls".into(), t["calls"].to_string()); }
        Some(one)
    }).collect();
    all[all.len().saturating_sub(limit)..].to_vec()
}

/// A talk that the other side begins (a raptr that just hatched).
pub fn begin(home: &Path, id: &str, words: &str) {
    let now = crate::hold::now_iso();
    let whole = json!({"exported_at": now, "session_id": id, "brainstem_version": format!("openrappter {}", env!("CARGO_PKG_VERSION")), "model": "unknown",
        "turns": [{"role": "assistant", "content": words, "session_id": id, "timestamp": now}]});
    let made = std::fs::create_dir_all(folder(home)).and_then(|_| crate::kept::write_private(&file(home, id), format!("{whole:#}").as_bytes()));
    if let Err(e) = made { eprintln!("could not keep the chat: {e}"); }
}

/// Something the other side says by itself, in a talk that may be under way already.
pub fn add(home: &Path, id: &str, words: &str) {
    let _g = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let Some(mut whole) = read(home, id).filter(|v| v["turns"].is_array()) else { drop(_g); return begin(home, id, words) };
    if let Some(t) = whole["turns"].as_array_mut() { t.push(json!({"role": "assistant", "content": words, "session_id": id, "timestamp": crate::hold::now_iso()})); }
    if let Err(e) = crate::kept::write_private(&file(home, id), format!("{whole:#}").as_bytes()) { eprintln!("could not keep the chat: {e}"); }
}

/// Add one ask and its answer. Never in the way of an answer: a disk that is full or shut is only said in the log.
/// `calls`: what each ability was asked for it, as the door saw it; kept beside what came back.
pub fn keep(home: &Path, id: &str, alone: bool, asked: &str, reply: &Value, calls: &Value) {
    let _g = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let name = if alone { format!("once_{id}") } else { id.to_string() };
    let now = crate::hold::now_iso();
    let mut turns = read(home, &name).and_then(|v| v["turns"].as_array().cloned()).unwrap_or_default();
    // It is read and written whole each time: a very long talk is put away under the day, and goes on with its last turns.
    let at = file(home, &name);
    if std::fs::metadata(&at).is_ok_and(|m| m.len() > MOST_IN_ONE) && std::fs::rename(&at, at.with_extension(format!("{}.json", now.chars().filter(char::is_ascii_digit).collect::<String>()))).is_ok() {
        turns.drain(..turns.len().saturating_sub(40));
    }
    turns.push(json!({"role": "user", "content": asked, "timestamp": now}));
    turns.push(json!({"role": "assistant", "content": reply["response"], "agent_logs": reply["agent_logs"].as_str().filter(|l| !l.is_empty()),
        "model": reply["model"], "session_id": id, "timestamp": now}));
    let calls: Vec<Value> = calls.as_array().into_iter().flatten().filter(|c| c["args"].is_object()).map(|c| json!({"name": c["name"], "args": c["args"], "round": c["round"]})).collect();
    if !calls.is_empty() { if let Some(t) = turns.last_mut() { t["calls"] = json!(calls); } }
    let whole = json!({"exported_at": now, "session_id": id, "brainstem_version": format!("openrappter {}", env!("CARGO_PKG_VERSION")),
        "model": reply["model"].as_str().unwrap_or("unknown"), "turns": turns});
    let dir = folder(home);
    let made = std::fs::create_dir_all(&dir).and_then(|_| crate::kept::write_private(&file(home, &name), format!("{whole:#}").as_bytes()));
    if let Err(e) = made { eprintln!("could not keep the chat: {e}"); return; }
    #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700)); }
    if alone { drop_oldest_alone(&dir); }
}

fn drop_oldest_alone(dir: &Path) {
    let mut alone: Vec<_> = std::fs::read_dir(dir).into_iter().flatten().flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with("once_"))
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path()))).collect();
    if alone.len() <= MOST_ALONE { return; }
    alone.sort();
    for (_, p) in &alone[..alone.len() - MOST_ALONE] { let _ = std::fs::remove_file(p); }
}
