//! One memory (docs/one-product.md, step 4). What this program knows about the person is copied into the gateway's
//! memory, `memory.json` in the shared home, before the first question goes there. Copied, never moved: the notebook and
//! the fact book here stay as they are, so a way back finds them. What the person changes or forgets on the page "What I
//! remember" changes or goes in both.
//!
//! What this program's own gate calls private is not copied and stays with the AI on this computer, and so does what was
//! noted in a talk that had to stay here (`private`, synapse/worker.py). Each line goes once:
//! what the person has the gateway forget does not come back from here. `mind/brought.json` holds which line went and which
//! stayed, by its mark and without its words.
use crate::factbook::FactBook;
use crate::notebook::{of_home, same, theirs, to_you, Notebook};
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Before the id of a line of the gateway's, on the page "What I remember".
pub const THERE: &str = "gateway:";
static ONE: Mutex<()> = Mutex::new(());

fn record(home: &Path) -> PathBuf { home.join("mind").join("brought.json") }
pub fn mark(words: &str) -> String { crate::premium::sha256_hex(words.trim().as_bytes())[..16].to_string() }
fn key(words: &str) -> String { format!("window_{}", mark(words)) }

/// The gateway's memory. Err when there is one that cannot be read: it is never written over.
fn there(home: &Path) -> Result<Map<String, Value>, String> {
    let bytes = match std::fs::read(home.join("memory.json")) { Ok(b) => b, Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Map::new()), Err(e) => return Err(e.to_string()) };
    match serde_json::from_slice(&bytes) { Ok(Value::Object(o)) => Ok(o), _ => Err("The gateway's memory cannot be read.".into()) }
}
/// Change it in one step. The gateway does the same without a lock, so it is read again after a moment and done once more
/// when a change of the gateway's at that very moment has gone over this one.
fn change(home: &Path, name: &str, work: impl Fn(&mut Map<String, Value>)) -> Result<(), String> {
    let file = home.join(name);
    let file = std::fs::canonicalize(&file).unwrap_or(file);
    for _ in 0..4 {
        let had = if name == "memory.json" { there(home)? } else { std::fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default() };
        let mut now = had.clone();
        work(&mut now);
        if now == had { return Ok(()); }
        crate::kept::write_private(&file, &serde_json::to_vec_pretty(&now).unwrap_or_default()).map_err(|e| e.to_string())?;
        std::thread::sleep(std::time::Duration::from_millis(60));
    }
    Ok(())
}

/// One thing known here.
struct Known { words: String, day: String, time: String, private: bool }
fn book(home: &Path) -> Notebook { Notebook::new(of_home(&home.join("mind").join("homes").join(crate::herd::me(home))), Some(FactBook::for_this_mind(home))) }
/// What is known here: the notebook of the person's own raptr, and their fact book.
fn here(home: &Path) -> Vec<Known> {
    let notes: Map<String, Value> = std::fs::read(book(home).file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    let text = |v: &Value| v.as_str().unwrap_or("").to_string();
    let mut all: Vec<_> = notes.values().map(|v| Known { words: text(&v["message"]), day: text(&v["date"]), time: text(&v["time"]), private: v["private"] == true }).collect();
    all.extend(FactBook::for_this_mind(home).facts().iter().map(|f| Known { words: theirs(f), day: String::new(), time: String::new(), private: false }));
    all.retain(|k| !k.words.trim().is_empty());
    all
}
fn looked_at(home: &Path) -> Map<String, Value> { std::fs::read(record(home)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default() }

/// Copy what has not been looked at yet. How many went. `plain`: which of these lines the gateway may have as they are.
pub fn bring(home: &Path, plain: impl Fn(&[&str]) -> Option<Vec<bool>>) -> Result<usize, String> {
    if crate::gateway::careful(home) { return Ok(0); }
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let mut seen: Map<String, Value> = match std::fs::read(record(home)) {
        // One that cannot be read would bring back what was forgotten since.
        Ok(b) => serde_json::from_slice(&b).map_err(|_| "The list of what was copied cannot be read.".to_string())?,
        Err(_) => Map::new(),
    };
    let fresh: Vec<_> = here(home).into_iter().filter(|k| !seen.contains_key(&mark(&k.words))).collect();
    if fresh.is_empty() { return Ok(0); }
    let words: Vec<&str> = fresh.iter().map(|k| k.words.as_str()).collect();
    let goes = plain(&words).ok_or("It could not be told what is private.")?;
    let now = crate::hold::now_iso();
    let had = there(home)?;
    let known = |w: &str| had.values().any(|v| v["message"].as_str().is_some_and(|m| same(&to_you(m), &to_you(w))));
    let mut go = Map::new();
    for (Known { words: w, day, time, private }, may) in fresh.iter().zip(&goes) {
        let may = *may && !private;
        let went = may && !known(w);
        if went {
            let (day, time) = (if day.is_empty() { &now[..10] } else { day }, if time.is_empty() { &now[11..19] } else { time });
            go.insert(key(w), json!({"id": mark(w), "message": w, "theme": "fact", "importance": 3, "tags": ["window"], "date": day, "time": time,
                "timestamp": format!("{day}T{time}Z"), "accessed": 0}));
        }
        seen.insert(mark(w), json!(if !may { "stays here" } else if went { "copied" } else { "known there" }));
    }
    change(home, "memory.json", |all| for (k, v) in &go { all.entry(k.clone()).or_insert_with(|| v.clone()); })?;
    crate::kept::write_private(&record(home), &serde_json::to_vec_pretty(&seen).unwrap_or_default()).map_err(|e| e.to_string())?;
    Ok(go.len())
}

/// A line that stays here stays when it is corrected, whatever the new words look like. Said before the book is written.
pub fn keep_here(home: &Path, line: &str) -> bool {
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let mut seen: Map<String, Value> = match std::fs::read(record(home)) { Ok(b) => match serde_json::from_slice(&b) { Ok(m) => m, Err(_) => return false }, Err(_) => Map::new() };
    for w in [line.to_string(), theirs(line)] { seen.insert(mark(&w), json!("stays here")); }
    if let Some(d) = record(home).parent() { let _ = std::fs::create_dir_all(d); }
    crate::kept::write_private(&record(home), &serde_json::to_vec_pretty(&seen).unwrap_or_default()).is_ok()
}

/// Whether it was looked at before and stayed.
pub fn is_kept_here(home: &Path, line: &str) -> bool { looked_at(home).get(&mark(&theirs(line))).is_some_and(|v| v == "stays here") }

/// Whether they ask about something that stayed here ("what is my alarm code?"): the gateway does not know it, and must not
/// be told that there is one. Two words of the line in common are enough, or all that the question has.
pub fn about_what_stayed(home: &Path, asked: &str) -> bool { which_stayed(home, asked).is_some() }
/// That line, as the book has it when it is in the book: the one with the most words in common, and of those the newest.
pub fn which_stayed(home: &Path, asked: &str) -> Option<String> {
    let seen = looked_at(home);
    let asks = |w: &String| !["what", "what's", "whats", "who", "where", "when", "which", "how", "tell", "do", "you", "your", "know", "can", "please", "person"].contains(&w.as_str());
    let q: std::collections::BTreeSet<String> = crate::factbook::stems(asked).into_iter().filter(asks).collect();
    if q.is_empty() { return None; }
    let mut near: Vec<(usize, String)> = here(home).into_iter().map(|k| (crate::factbook::stems(&k.words).intersection(&q).count(), k.words))
        .filter(|(n, w)| (*n >= 2 || *n == q.len()) && seen.get(&mark(w)).is_none_or(|v| v == "stays here")).collect();
    // One noted just now was not looked at yet (bring): it is looked at here, all of them in one go.
    let new: Vec<&str> = near.iter().map(|(_, w)| w.as_str()).filter(|w| !seen.contains_key(&mark(w))).collect();
    if !new.is_empty() {
        let goes: Vec<String> = crate::one_mind::each_plain(&new, &crate::brainstem::python()).unwrap_or_default()
            .iter().zip(&new).filter(|(v, _)| **v).map(|(_, w)| w.to_string()).collect();
        near.retain(|(_, w)| !goes.contains(w));
    }
    let words = near.into_iter().max_by_key(|(n, _)| *n)?.1;
    Some(FactBook::for_this_mind(home).facts().into_iter().rfind(|f| theirs(f) == words).unwrap_or(words))
}

// ---- the page "What I remember": the gateway's lines first, then what stayed here ----

pub fn lines(home: &Path, book: &Notebook) -> Vec<(String, String)> {
    let mut all: Vec<(String, String, String)> = there(home).unwrap_or_default().into_iter()
        .filter_map(|(k, v)| Some((v["timestamp"].as_str().unwrap_or("").to_string(), format!("{THERE}{k}"), to_you(v["message"].as_str()?)))).collect();
    all.sort_by(|a, b| b.0.cmp(&a.0));
    let mut out: Vec<(String, String)> = all.into_iter().map(|(_, k, w)| (k, w)).collect();
    // A line that went is shown once, and one that was forgotten there is not shown from the copy left here.
    let seen = looked_at(home);
    let went: Vec<String> = here(home).into_iter().filter(|k| seen.get(&mark(&k.words)).is_some_and(|v| v != "stays here")).map(|k| to_you(&k.words)).collect();
    out.extend(book.lines().into_iter().filter(|l| !went.iter().any(|w| same(w, &to_you(&l.text)))).map(|l| (l.id, l.text)));
    out
}
/// What the gateway was told from this day on: the line, its words, the day.
pub fn since(home: &Path, day: &str) -> Vec<(String, String, String)> {
    there(home).unwrap_or_default().into_iter().filter(|(k, _)| !k.starts_with("window_"))
        .filter_map(|(k, v)| { let d = v["date"].as_str().filter(|d| *d >= day)?.to_string(); Some((format!("{THERE}{k}"), to_you(v["message"].as_str()?), d)) }).collect()
}
/// The lines here that say the same: a change of the person's is for both.
fn same_here(home: &Path, words: &str) -> (Notebook, Vec<String>) {
    let b = book(home);
    let ids = b.lines().into_iter().filter(|l| same(&to_you(&l.text), &to_you(words))).map(|l| l.id).collect();
    (b, ids)
}
/// Said again in other words. `plain`: whether the gateway may have them; when not, the line moves here and stays.
pub fn fix(home: &Path, k: &str, words: &str, plain: impl Fn(&[&str]) -> Option<Vec<bool>>) -> Result<(), String> {
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let Some(was) = there(home)?.get(k).and_then(|v| v["message"].as_str()).map(str::to_string) else { return Err("That line is gone.".into()) };
    let may = !crate::gateway::careful(home) && plain(&[words]).is_some_and(|v| v == [true]);
    let (b, ids) = same_here(home, &was);
    for id in &ids { b.fix(id, words)?; }
    if !may && ids.is_empty() { b.add(words)?; }
    let mut seen = looked_at(home);
    for w in [words.to_string(), theirs(words)] { seen.insert(mark(&w), json!(if may { "copied" } else { "stays here" })); }
    crate::kept::write_private(&record(home), &serde_json::to_vec_pretty(&seen).unwrap_or_default()).map_err(|e| e.to_string())?;
    if !may { return gone(home, k, &was); }
    change(home, "memory.json", |all| if let Some(v) = all.get_mut(k) { v["message"] = json!(theirs(words)); })
}
/// The way back of `forget`: what that gave.
pub fn put_back(home: &Path, k: &str, back: &Value) -> Result<(), String> {
    if !back["there"]["message"].is_string() { return Err("There is nothing to put back.".into()); }
    let b = book(home);
    for l in back["here"].as_array().into_iter().flatten() {
        match l[0].as_str().unwrap_or("") { id if id.starts_with("fact:") => b.add(&id[5..])?, id => b.put_back(id, l[1].clone())? }
    }
    change(home, "memory.json", |all| { all.insert(k.into(), back["there"].clone()); })
}
/// Gone means gone: there, here, and from what a clean-up of the gateway's put aside. What it gives is the way back.
pub fn forget(home: &Path, k: &str) -> Result<Value, String> {
    let Some(was) = there(home)?.get(k).cloned() else { return Ok(Value::Null) };
    let words = was["message"].as_str().unwrap_or("").to_string();
    let (b, ids) = same_here(home, &words);
    let copies: Vec<Value> = ids.iter().map(|id| json!([id, b.whole(id)])).collect();
    for id in &ids { b.forget(id)?; }
    gone(home, k, &words)?;
    Ok(json!({"there": was, "here": copies}))
}
fn gone(home: &Path, k: &str, words: &str) -> Result<(), String> {
    change(home, "memory.json", |all| { all.remove(k); })?;
    if home.join("memory-removed.json").is_file() { change(home, "memory-removed.json", |all| all.retain(|_, v| !v["message"].as_str().is_some_and(|m| same(m, words))))?; }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    const ME: &str = "6faba43e-1111-4222-8333-bbbbbbbbbbbb";
    fn home(tag: &str) -> PathBuf {
        let h = std::env::temp_dir().join(format!("orp-bring-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&h);
        std::fs::create_dir_all(h.join("mind/homes").join(ME)).unwrap();
        std::fs::write(h.join("mind/me.guid"), ME).unwrap();
        std::fs::write(h.join("settings.json"), r#"{"gateway": true}"#).unwrap();
        h
    }
    fn note(h: &Path, all: Value) { let f = of_home(&h.join("mind/homes").join(ME)); std::fs::create_dir_all(f.parent().unwrap()).unwrap(); std::fs::write(f, all.to_string()).unwrap(); }
    fn memory(h: &Path) -> Vec<String> { let mut v: Vec<String> = there(h).unwrap().values().map(|v| v["message"].as_str().unwrap().into()).collect(); v.sort(); v }
    /// The real gate: a stand-in here once hid that it did not know how a note is written.
    fn plain(all: &[&str]) -> Option<Vec<bool>> { crate::one_mind::each_plain(all, &crate::brainstem::python()) }
    fn page(h: &Path, t: &str, line: &str, more: Value) -> Value { let mut m = json!({"t": t, "key": "", "line": line}); for (k, v) in more.as_object().into_iter().flatten() { m[k] = v.clone(); } crate::herd::handle(h, &m) }
    fn shown(h: &Path) -> Vec<(String, String)> { page(h, "known", "", json!({}))["lines"].as_array().unwrap().iter().map(|l| (l["line"].as_str().unwrap().into(), l["words"].as_str().unwrap().into())).collect() }

    #[test]
    fn what_is_known_is_copied_once_and_what_is_private_stays() {
        let h = home("once");
        note(&h, json!({"a": {"message": "The person lives in Denver.", "date": "2026-12-01", "time": "08:00:00"}, "b": {"message": "The person's alarm code is 4411."}, "c": {"message": "Sam has the spare key."}}));
        FactBook::for_this_mind(&h).add("the van is due in May");
        let mine = std::fs::read(of_home(&h.join("mind/homes").join(ME))).unwrap();
        std::fs::write(h.join("memory.json"), json!({"mem_1": {"id": "x", "message": "Sam has the spare key", "theme": "fact", "timestamp": "2026-01-01T00:00:00Z"}}).to_string()).unwrap();
        assert_eq!(bring(&h, plain).unwrap(), 2, "Denver and the van; the key was known, the code is private");
        assert_eq!(memory(&h), ["Sam has the spare key", "The person lives in Denver.", "the van is due in May"]);
        assert!(there(&h).unwrap().values().any(|v| v["timestamp"] == "2026-12-01T08:00:00Z"), "with the day it is from");
        assert_eq!(std::fs::read(of_home(&h.join("mind/homes").join(ME))).unwrap(), mine, "copied, not moved");
        assert!(!std::fs::read_to_string(record(&h)).unwrap().contains("4411"), "the list has no words");
        assert_eq!(bring(&h, plain).unwrap(), 0);
        // Forgotten there: it does not come back from here, and is not shown.
        let denver = shown(&h).into_iter().find(|(_, w)| w.contains("Denver")).unwrap().0;
        let gone = page(&h, "known-forget", &denver, json!({}));
        assert_eq!(bring(&h, plain).unwrap(), 0);
        assert!(!shown(&h).iter().any(|(_, w)| w.contains("Denver")) && !memory(&h).iter().any(|w| w.contains("Denver")));
        assert_eq!(page(&h, "known-back", &denver, json!({"back": gone["back"]}))["ok"], true);
        assert_eq!(page(&h, "known-fix", &denver, json!({"words": "I live in Boulder."}))["ok"], true);
        let at_home = || book(&h).lines().into_iter().map(|l| l.text).collect::<Vec<_>>().join("\n");
        assert!(at_home().contains("Boulder") && !at_home().contains("Denver"), "the copy here, too: {}", at_home());
        // Something private written into a line there comes here, and does not go back.
        let key = shown(&h).into_iter().find(|(_, w)| w.contains("spare key")).unwrap().0;
        assert_eq!(page(&h, "known-fix", &key, json!({"words": "my PIN is 9921"}))["ok"], true);
        assert_eq!(bring(&h, plain).unwrap(), 0);
        assert!(at_home().contains("9921") && !std::fs::read_to_string(h.join("memory.json")).unwrap().contains("9921"));
        // Gone in both, and back in both.
        let van = shown(&h).into_iter().find(|(_, w)| w.contains("van")).unwrap().0;
        let gone = page(&h, "known-forget", &van, json!({}));
        assert!(!at_home().contains("van") && !memory(&h).iter().any(|w| w.contains("van")));
        assert_eq!(page(&h, "known-back", &van, json!({"back": gone["back"]}))["ok"], true);
        assert!(at_home().contains("van") && memory(&h).iter().any(|w| w.contains("van")));
        // The page has each line once, the private one too.
        let mut all: Vec<String> = shown(&h).into_iter().map(|(_, w)| w).collect(); all.sort();
        assert_eq!(all, ["I live in Boulder.", "Your alarm code is 4411.", "my PIN is 9921", "the van is due in May"]);
        let _ = std::fs::remove_dir_all(&h);
    }

    #[test]
    fn notes_about_the_person_are_judged_as_theirs() {
        let h = home("notes");
        let stay = ["The person has HIV and takes Biktarvy.", "The person's alarm code is 4411.", "The person was diagnosed with depression.", "The person's mother has dementia.", "The person sees an oncologist on Monday.",
            "The person's PIN is 9921.", "The person's mail is jane@example.com.", "The person's garage code: 77#12", "The person kissed Alex."];
        let mut all: Map<String, Value> = stay.iter().enumerate().map(|(i, w)| (i.to_string(), json!({"message": w}))).collect();
        all["8"]["private"] = json!(true);   // nothing in the words says so: the talk did
        for (i, w) in ["The person lives in Denver.", "The person likes tea.", "Their daughter Ada plays chess."].iter().enumerate() { all.insert(format!("go{i}"), json!({"message": w})); }
        note(&h, Value::Object(all));
        assert_eq!(bring(&h, plain).unwrap(), 3);
        assert_eq!(memory(&h), ["The person likes tea.", "The person lives in Denver.", "Their daughter Ada plays chess."]);
        let _ = std::fs::remove_dir_all(&h);
    }

    #[test]
    fn a_question_about_what_stayed_stays_too() {
        let h = home("about");
        note(&h, json!({"b": {"message": "The person's alarm code is 4411."}, "c": {"message": "Sam has the spare key."}}));
        assert!(about_what_stayed(&h, "what is my alarm code?") && !about_what_stayed(&h, "who has the spare key?"), "noted just now: it is looked at here");
        bring(&h, plain).unwrap();
        for q in ["what is my alarm code?", "Tell me the code for the alarm", "what's the code?"] { assert!(about_what_stayed(&h, q), "{q}"); }
        for q in ["who has the spare key?", "plan my week", "write a small program that prints a code page", ""] { assert!(!about_what_stayed(&h, q), "{q}"); }
        let _ = std::fs::remove_dir_all(&h);
    }

    #[test]
    fn a_memory_that_cannot_be_read_is_left_alone() {
        let h = home("broken");
        note(&h, json!({"c": {"message": "Sam has the spare key."}}));
        std::fs::write(h.join("memory.json"), "{half").unwrap();
        assert!(bring(&h, plain).is_err());
        assert_eq!(std::fs::read_to_string(h.join("memory.json")).unwrap(), "{half");
        std::fs::write(h.join("memory.json"), "{}").unwrap();
        assert!(bring(&h, |_| None).is_err(), "nobody could say what is private");
        assert_eq!(bring(&h, plain).unwrap(), 1, "tried again later");
        // Whoever keeps everything on this computer: nothing is copied.
        std::fs::remove_file(record(&h)).unwrap();
        std::fs::write(h.join("memory.json"), "{}").unwrap();
        std::fs::write(h.join("settings.json"), r#"{"gateway": true, "privacy": "here"}"#).unwrap();
        assert_eq!(bring(&h, plain).unwrap(), 0);
        let _ = std::fs::remove_dir_all(&h);
    }
}
