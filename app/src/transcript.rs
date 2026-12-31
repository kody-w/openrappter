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

/// Where this program writes. With the gateway as the one mind (gateway.rs) the shared folder is the gateway's: it keeps
/// there what it was asked, and may read all of it. What was answered here, so also every private word, lies apart from it.
fn mine(home: &Path) -> PathBuf { if crate::gateway::on(home) { away(home) } else { home.into() } }
fn away(home: &Path) -> PathBuf { home.join("mind").join("synapse").join("talks").join("private") }
pub fn apart(home: &Path) -> PathBuf { folder(&away(home)) }

/// A talk as the person had it: from before the gateway, what stayed here, and what the gateway answered, in the order it was said.
fn whole(home: &Path, id: &str) -> Vec<Value> {
    let turns = |at: &Path, id: &str| read(at, id).and_then(|v| v["turns"].as_array().cloned()).unwrap_or_default();
    let mut all = turns(home, id);
    if crate::gateway::on(home) {
        all.extend(turns(&mine(home), id));
        all.sort_by_key(when);
        let there = turns(home, &crate::gateway::talk(id));
        let again = told_again(&all, &there);
        all.extend(there.into_iter().skip(again).filter(|t| !held_back(t)));
        // An answer goes with its question also when the clock of one side has no parts of a second.
        all.sort_by_key(when);
    }
    all
}

fn when(t: &Value) -> i64 { t["timestamp"].as_str().and_then(crate::hold::parse_iso).map_or(0, |s| s as i64) }

/// With its first question the gateway is told what was said before, and keeps that too: how many of its turns that are.
fn told_again(before: &[Value], there: &[Value]) -> usize {
    // A day may stand before the words (`with_days`).
    fn words(t: &Value) -> &str { let w = t["content"].as_str().unwrap_or("").trim(); w.strip_prefix('[').and_then(|r| r.split_once("]\n")).map_or(w, |(_, r)| r.trim()) }
    let Some(began) = there.first().map(when) else { return 0 };
    let mut old = before.iter().filter(|t| when(t) <= began);
    there.iter().take_while(|t| old.any(|o| o["role"] == t["role"] && (held_back(t) || words(o) == words(t)))).count()
}
/// What the gateway was told in the place of something private: the person has the words themselves, here.
fn held_back(t: &Value) -> bool { let w = crate::one_mind::WITHHELD; [w.0, w.1].contains(&t["content"].as_str().unwrap_or("").trim()) }

/// One writer at a time.
static ONE: Mutex<()> = Mutex::new(());

/// The last `limit` turns of a conversation, oldest first, as (role, words).
pub fn said_before(home: &Path, id: &str, limit: usize) -> Vec<(String, String)> {
    let all: Vec<_> = whole(home, id).iter().filter_map(|t| {
        let (role, words) = (t["role"].as_str()?, t["content"].as_str()?.trim());
        (["user", "assistant"].contains(&role) && !words.is_empty()).then(|| (role.to_string(), words.to_string()))
    }).collect();
    all[all.len().saturating_sub(limit)..].to_vec()
}

/// The note of a reminder (clock.rs) is written for the mind; the person reads "Reminder, 9:00 AM: call Ann".
fn a_reminder(note: &str) -> Option<String> {
    let (at, words) = note.strip_prefix("(At ")?.strip_suffix(')')?.split_once(" you reminded them, as they had asked: ")?;
    Some(format!("Reminder, {at}: {words}"))
}
/// What the person's first dino asks another one (herd.rs, `ask_cli`) says so: it was not typed by the person.
pub fn asks_for(who: &str, words: &str) -> String { format!("({who} asks this for the person:) {words}") }
fn asked_by(said: &str) -> Option<(&str, &str)> { said.strip_prefix('(')?.split_once(" asks this for the person:) ").filter(|(w, _)| w.chars().count() <= 40 && !w.contains(['\n', '(', ')'])) }
/// The talk as a window shows it: words without marks, and the page that came with an answer.
pub fn shown_before(app: &Path, home: &Path, id: &str, to: &str, limit: usize) -> Vec<Value> {
    let all: Vec<_> = whole(home, id).into_iter()
        .filter(|t| matches!(t["role"].as_str(), Some("user" | "assistant")) && t["content"].as_str().is_some_and(|c| !c.trim().is_empty())).collect();
    all[all.len().saturating_sub(limit)..].iter().map(|t| {
        let said = t["content"].as_str().unwrap_or("").trim();
        if t["role"] == "user" { return match asked_by(said) { Some((who, words)) => json!({"role": "user", "by": who, "content": words}), None => json!({"role": "user", "content": said}) }; }
        // The person reads what came of their press, not the words the mind needs around it.
        if let Some(w) = said.strip_prefix(BY_THE_WINDOW).and_then(|w| w.strip_suffix(')')) { return json!({"role": "assistant", "note": true, "content": w}); }
        let (words, page) = crate::ui_page::in_talk(app, said, t["agent_logs"].as_str().unwrap_or(""));
        let mut one = json!({"role": "assistant", "content": a_reminder(&words).unwrap_or(words)});
        if let Some(p) = page { one["page"] = p; }
        // What it made for them is still there tomorrow.
        let made: Vec<Value> = crate::filing::read_for(app, to, t["agent_logs"].as_str().unwrap_or("")).into_iter().filter(|f| f["made"] == true).collect();
        if !made.is_empty() { one["read"] = made.into(); }
        one
    }).collect()
}

/// The same turns as they go back to the mind: with what its abilities did, in the form `mind::history_messages` takes.
/// Words alone make it doubt, and then deny, that it ever looked.
pub fn turns_before(home: &Path, id: &str, limit: usize) -> Vec<std::collections::BTreeMap<String, String>> {
    let zone = crate::record::offset();
    let mut turns = plain_before(home, id, limit);
    with_days(&mut turns, &crate::record::at(crate::jobs::now(), zone)[..10], zone);
    turns
}

/// One talk goes on over many days. Without a date it took what was said yesterday for today's, and begged pardon for a
/// reminder that had come at the right time. So where a day begins its date stands before the first words of the person (or a reminder's own line, clock.rs);
/// a talk that is all from today stays as it is.
fn with_days(turns: &mut [std::collections::BTreeMap<String, String>], today: &str, zone: i64) {
    let days: Vec<Option<String>> = turns.iter_mut().map(|t| t.remove("at").and_then(|a| crate::hold::parse_iso(&a)).map(|s| crate::record::at(s, zone)[..10].to_string())).collect();
    if days.iter().flatten().all(|d| d == today) { return; }
    let mut last = String::new();
    for (t, day) in turns.iter_mut().zip(days) {
        let Some(day) = day.filter(|d| *d != last && (t["role"] == "user" || t["content"].starts_with("(At "))) else { continue };
        let words = t["content"].clone();
        t.insert("content".into(), format!("[{}{}]\n{words}", if day == today { "Today, " } else { "" }, crate::clock::spoken(&day)));
        last = day;
    }
}

fn plain_before(home: &Path, id: &str, limit: usize) -> Vec<std::collections::BTreeMap<String, String>> {
    let all: Vec<_> = whole(home, id).iter().filter_map(|t| {
        let (role, words) = (t["role"].as_str()?, t["content"].as_str()?.trim());
        if !["user", "assistant"].contains(&role) || words.is_empty() { return None; }
        let mut one = std::collections::BTreeMap::from([("role".to_string(), role.to_string()), ("content".to_string(), words.to_string())]);
        if let Some(l) = t["agent_logs"].as_str().filter(|l| !l.is_empty()) { one.insert("agent_logs".into(), l.into()); }
        if t["calls"].is_array() { one.insert("calls".into(), t["calls"].to_string()); }
        if let Some(at) = t["timestamp"].as_str() { one.insert("at".into(), at.into()); }
        Some(one)
    }).collect();
    all[all.len().saturating_sub(limit)..].to_vec()
}

/// A talk that the other side begins (a raptr that just hatched).
pub fn begin(home: &Path, id: &str, words: &str) {
    let home = &mine(home);
    let now = crate::hold::now_iso();
    let whole = json!({"exported_at": now, "session_id": id, "brainstem_version": format!("openrappter {}", env!("CARGO_PKG_VERSION")), "model": "unknown",
        "turns": [{"role": "assistant", "content": words, "session_id": id, "timestamp": now}]});
    let made = std::fs::create_dir_all(folder(home)).and_then(|_| crate::kept::write_private(&file(home, id), format!("{whole:#}").as_bytes()));
    if let Err(e) = made { eprintln!("could not keep the chat: {e}"); }
}

/// Something the other side says by itself, in a talk that may be under way already.
pub fn add(home: &Path, id: &str, words: &str) {
    let home = &mine(home);
    let _g = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let Some(mut whole) = read(home, id).filter(|v| v["turns"].is_array()) else { drop(_g); return begin(home, id, words) };
    if let Some(t) = whole["turns"].as_array_mut() { t.push(json!({"role": "assistant", "content": words, "session_id": id, "timestamp": crate::hold::now_iso()})); }
    if let Err(e) = crate::kept::write_private(&file(home, id), format!("{whole:#}").as_bytes()) { eprintln!("could not keep the chat: {e}"); }
}

/// What a button did, for the talk to know. It says where it comes from, or the AI takes it for a sentence of its own.
pub fn pressed(home: &Path, id: &str, words: &str) { add(home, id, &format!("{BY_THE_WINDOW}{words})")) }
const BY_THE_WINDOW: &str = "(Written by the window after they pressed a button, not by you: ";

/// Add one ask and its answer. Never in the way of an answer: a disk that is full or shut is only said in the log.
/// `calls`: what each ability was asked for it, as the door saw it; kept beside what came back.
pub fn keep(home: &Path, id: &str, alone: bool, asked: &str, reply: &Value, calls: &Value) {
    let home = &mine(home);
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_question_of_another_dino_is_not_the_persons() {
        let (h, own) = (std::env::temp_dir().join(format!("or-asked-{}", std::process::id())), "0b9f"); let _ = std::fs::remove_dir_all(&h);
        let made = h.join("given/filled"); std::fs::create_dir_all(&made).unwrap(); std::fs::write(made.join("Plan.docx"), "x").unwrap();
        keep(&h, "w", false, &asks_for("Rappter", "Run the tests in shop/"), &json!({"response": "Both pass.", "agent_logs": "[MakeFile] {\"status\":\"success\",\"made\":\"Plan.docx\"}"}), &Value::Null);
        keep(&h, "w", false, "(I think) it asks this for the person:) no", &json!({"response": "Yes."}), &Value::Null);
        let v = shown_before(&h, &h, "w", own, 9);
        assert_eq!((v[0]["by"].as_str(), v[0]["content"].as_str(), v[2]["by"].as_str()), (Some("Rappter"), Some("Run the tests in shop/"), None), "{v:?}");
        pressed(&h, "w", "Saved in Taxes: Plan.docx."); let n = shown_before(&h, &h, "w", own, 9);
        assert_eq!((n[4]["note"].as_bool(), n[4]["content"].as_str(), n[4]["role"].as_str()), (Some(true), Some("Saved in Taxes: Plan.docx."), Some("assistant")), "the words around it are for the mind: {n:?}");
        // The file it made then is still under that answer.
        assert_eq!((v[1]["read"][0]["name"].as_str(), v[3].get("read")), (Some("Plan.docx"), None), "{v:?}");
        let _ = std::fs::remove_dir_all(&h);
    }
    #[test]
    fn a_talk_over_days_says_which_day_was_which() {
        let turn = |role: &str, words: &str, at: &str| std::collections::BTreeMap::from([("role".to_string(), role.to_string()), ("content".to_string(), words.to_string()), ("at".to_string(), at.to_string())]);
        let talk = || vec![turn("user", "remind me tomorrow", "2026-12-25T17:00:00+00:00"), turn("assistant", "I will.", "2026-12-25T17:00:00+00:00"),
            turn("assistant", "(At 09:00 you reminded them, as they had asked: rent)", "2026-12-26T14:00:00+00:00"), turn("user", "thanks", "2026-12-27T03:30:00+00:00"), turn("user", "and now", "2026-12-27T15:00:00+00:00")];
        let said = |today: &str| { let mut t = talk(); with_days(&mut t, today, -5 * 3600); t.iter().map(|x| x["content"].clone()).collect::<Vec<_>>() };
        assert_eq!(said("2026-12-27"), ["[Friday 25 December]\nremind me tomorrow", "I will.", "[Saturday 26 December]\n(At 09:00 you reminded them, as they had asked: rent)", "thanks", "[Today, Sunday 27 December]\nand now"]);
        let mut one = talk()[..2].to_vec();
        with_days(&mut one, "2026-12-25", -5 * 3600);
        assert_eq!(one[0]["content"], "remind me tomorrow", "a talk that is all from today stays as it is");
        assert!(one.iter().all(|t| !t.contains_key("at")), "the time itself goes to no AI");
    }
}
