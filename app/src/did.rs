//! What it did here, each with its way back (deck card "Undo Everything"): files put somewhere, moved or renamed, plans, what
//! it learned and what it remembered. Nothing is kept twice for it: the list is read from where each of these is kept
//! (filing.rs, clock.rs, abilities.rs, notebook.rs, play.rs) and the way back is the one each of them has already.
//! What can't be taken back (a paper it wrote, a button it pressed elsewhere) stands there too, without a button.
//! "What did you do today?" is answered from it without an AI (one_mind.rs); other words for that go through TakeBack.
use crate::record::at;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

/// More than this is no list any more.
const MOST: usize = 12;
/// How the key of a rule begins: something it may do, not something it did.
const RULE: &str = "always-";
/// The kind of a line in the Record: a button pressed in another program.
pub const PRESSED: &str = "pressed";

/// `look`: the file it is about; of a job, its own id: what came of it can be read again.
struct Did { key: String, what: String, at: f64, day: String, back: &'static str, look: String }

/// How many days back the question goes, today being 1. None: it asks something else, or for more than a list.
pub fn span(asked: &str) -> Option<i64> {
    let l = asked.trim().trim_end_matches(['.', '!', '?']).to_lowercase();
    if l.len() > 80 { return None; }
    if ["what can i undo", "what can you undo", "what can i take back", "what can you take back", "was kann ich rückgängig machen"].contains(&l.as_str()) { return Some(7); }
    if let Some(r) = ["was hast du heute", "was hast du diese woche"].iter().enumerate().find_map(|(i, p)| l.strip_prefix(p).filter(|r| [" gemacht", " getan", " geändert", " alles gemacht"].contains(r)).map(|_| [1, 7][i])) { return Some(r); }
    let l = ["please ", "show me ", "tell me "].iter().fold(l.as_str(), |l, p| l.strip_prefix(p).unwrap_or(l));
    let rest = ["what did you do", "what have you done", "what you did", "what did you change", "what have you changed", "what you changed", "everything you did", "everything you changed"].iter().find_map(|p| l.strip_prefix(p))?;
    match rest.trim() { "today" | "today for me" | "for me today" | "so far today" => Some(1), "since yesterday" => Some(2), "this week" | "in the last week" | "in the last seven days" | "in the last 7 days" | "for me this week" => Some(7), _ => None }
}

/// The newest first. `who`: the raptr that is asked; the person's own one answers for all of them.
fn all(home: &Path, who: &str, days: i64, now: f64, zone: i64) -> Vec<Did> {
    let me = crate::herd::me(home);
    let mine = who.is_empty() || who == me;
    let who = if mine { me.as_str() } else { who };
    let of = |by: &str| mine || by == who;
    let by = |g: &str| if !mine || g.is_empty() || g == me { String::new() } else { format!(" ({})", crate::herd::name_of(home, g)) };
    let day = |t: f64| at(t, zone)[..10].to_string();
    let from = day(now - (days - 1) as f64 * 86400.0);
    let mut out: Vec<Did> = vec![];
    let mut add = |key: String, what: String, t: f64, back: &'static str, look: String| { let d = day(t); if d >= from { out.push(Did { key, what, at: t, day: d, back, look }); } };
    for (id, to, what, t, lies, last) in crate::filing::did(home) { if of(&to) { add(id, what + &by(&to), t, if last { "Put back" } else { "" }, lies); } }
    for c in crate::clock::all(home) {
        let t = c.id.split('-').nth(1).and_then(|n| n.parse::<f64>().ok()).unwrap_or(0.0) / 1000.0;
        if of(&c.by) { let w = c.when(); add(c.id.clone(), format!("Planned: {}, {}{}", crate::play::title(&c.words).trim_end_matches('.'), w[..1].to_lowercase() + &w[1..], by(&c.by)), t, "Stop", String::new()); }
    }
    for p in crate::play::all(home).into_iter().filter(|p| !p.quiet && of(&p.by)) {
        let Some(t) = p.ended else { continue };
        let how = match p.state.as_str() { "done" => "Done", "failed" => "Not finished", _ => continue };
        add(String::new(), format!("{how}: {}{}", crate::play::title(&p.words), by(&p.by)), t, "", if p.state == "done" { p.id.clone() } else { String::new() });
    }
    if mine {
        // Only the newest step can go: the ones before it lie below it.
        let mut newest = true;
        for (n, names, t) in crate::abilities::Abilities::new(&home.join("mind"), vec![]).steps().into_iter().rev() {
            add(format!("learned-{n}"), format!("Learned: {}", names.join(", ")), t, if newest { "Take back" } else { "" }, String::new()); newest = false;
        }
        for (name, t) in crate::filing::made_since(home, now - days as f64 * 86400.0) { let at = home.join("given").join("filled").join(&name).to_string_lossy().into_owned(); add(String::new(), format!("Made: {name}"), t, "", at); }
        for e in crate::record::read_from(home, &from).events.iter().filter(|e| e.kind == PRESSED) {
            out.push(Did { key: String::new(), what: e.what.clone(), at: crate::past::secs(&e.time).unwrap_or(0) as f64 - zone as f64, day: e.day().into(), back: "", look: String::new() });
        }
    }
    // A word of theirs that holds until they take it back: it stands there whatever day it is from.
    if mine { let today = day(now); for (p, _) in crate::filing::always(home) { out.push(Did { key: format!("{RULE}{p}"), what: format!("I may change {} without asking", p.rsplit(['/', '\\']).next().unwrap_or("")), at: 0.0, day: today.clone(), back: "Ask again", look: String::new() }); } }
    let book = crate::notebook::Notebook::new(crate::notebook::of_home(&home.join("mind/homes").join(who)), None);
    // Its clock is not told apart from UTC everywhere, so only the day is taken from it: these stand after the others of that day.
    for (id, words, d) in book.since(&from) { out.push(Did { key: format!("known-{id}"), what: format!("Remembered: {}", crate::play::title(&words)), at: 0.0, day: d, back: "Forget", look: String::new() }); }
    if mine && crate::gateway::on(home) { for (id, words, d) in crate::bring::since(home, &from) { out.push(Did { key: format!("known-{id}"), what: format!("Remembered: {}", crate::play::title(&words)), at: 0.0, day: d, back: "Forget", look: String::new() }); } }
    out.sort_by(|a, b| b.day.cmp(&a.day).then(b.at.total_cmp(&a.at)));
    out
}

fn head(days: i64, n: usize) -> String {
    let span = match days { 1 => "Today", 2 => "Since yesterday", _ => "In the last seven days" };
    if n == 0 { return format!("{span} I changed nothing: no file, no plan, nothing learned or remembered."); }
    format!("{span} I did {}:", if n == 1 { "this".into() } else { format!("these {n} things") })
}
fn when(d: &Did, today: &str, zone: i64) -> String {
    let t = if d.at > 0.0 { crate::clock::hour(at(d.at, zone).get(11..16).unwrap_or("")) } else { String::new() };
    if d.day == today { return t; }
    let day = crate::clock::spoken(&d.day);
    if t.is_empty() { day } else { format!("{day}, {t}") }
}

/// The whole answer in words: for the voice, another program, and an old talk that is opened again.
pub fn answer(home: &Path, who: &str, asked: &str) -> Option<String> {
    let days = span(asked)?;
    let (now, zone) = (crate::jobs::now(), crate::record::offset());
    let v = all(home, who, days, now, zone);
    let today = at(now, zone)[..10].to_string();
    let mut say = head(days, v.iter().filter(|d| !d.key.starts_with(RULE)).count());
    for d in v.iter().take(MOST) { let w = when(d, &today, zone); say += &format!("\n- {}{}{}", w, if w.is_empty() { "" } else { ": " }, d.what); }
    if v.len() > MOST { say += &format!("\n- and {} before that", v.len() - MOST); }
    Some(say)
}
/// The same for the window, with the button of each.
fn shown(home: &Path, who: &str, days: i64) -> Vec<Value> {
    let (now, zone) = (crate::jobs::now(), crate::record::offset());
    let today = at(now, zone)[..10].to_string();
    let v = all(home, who, days, now, zone);
    v.iter().take(MOST).map(|d| json!({"key": d.key, "what": d.what, "when": when(d, &today, zone), "back": d.back, "look": d.look})).collect()
}
/// Under an answer: what it did, when that was asked for or TakeBack showed it. The words are then only the first line.
pub fn under(home: &Path, to: Option<&str>, asked: &str, logs: &str) -> Option<(Option<String>, Vec<Value>)> {
    let who = to.unwrap_or("");
    if let Some(days) = span(asked) { let v = shown(home, who, days); return (!v.is_empty()).then(|| (Some(answer(home, who, asked).unwrap_or_default().lines().next().unwrap_or("").into()), v)); }
    let asks = crate::mind::agent_calls(logs).into_iter().find_map(|(n, r)| (n == "TakeBack").then(|| serde_json::from_str::<Value>(&r).ok()).flatten()?["days"].as_i64())?;
    let v = shown(home, who, asks.clamp(1, 7));
    (!v.is_empty()).then_some((None, v))
}

/// The person pressed the way back of one line. It comes from the window and from nowhere else.
pub fn handle(home: &Path, m: &Value) -> Value {
    let key = m["key"].as_str().unwrap_or("");
    let who = m["who"].as_str().and_then(crate::herd::guid).unwrap_or_else(|| crate::herd::me(home));
    // Only to read what came of a job, also after they said Good to it.
    if m["read"] == true { return match crate::play::card_of(home, key) { Some(t) => json!({"ok": true, "text": t}), None => json!({"ok": false, "sentence": "That is not kept any more."}) }; }
    let gone = || json!({"ok": true, "sentence": "That is gone already."});
    let r = if key.starts_with("filing-") { return crate::filing::handle(home, &json!({"t": "file-back", "key": key})); }
        else if let Some(p) = key.strip_prefix(RULE) { json!({"ok": true, "sentence": if crate::filing::ask_again(home, p) { "I ask again before I change it." } else { "That is gone already." }}) }
        else if key.starts_with("clock-") { match crate::clock::stopped(home, key) { Some(more) => json!({"ok": true, "sentence": format!("Stopped. {more}").trim_end()}), None => gone() } }
        else if let Some(n) = key.strip_prefix("learned-") {
            let a = crate::abilities::Abilities::new(&home.join("mind"), vec![]);
            // Something newer lies above it since: that one is not what the person pressed.
            if a.steps().last().is_none_or(|(x, ..)| x.to_string() != n) { json!({"ok": true, "sentence": "It learned something newer since, so ask me for the list again."}) }
            else { let names = a.take_back("the person asked"); if names.is_empty() { gone() } else { json!({"ok": true, "sentence": format!("Taken back: {}. It is kept aside.", names.join(", "))}) } }
        }
        else if let Some(id) = key.strip_prefix("known-") {
            let mut r = crate::herd::handle(home, &json!({"t": "known-forget", "key": who, "line": id}));
            if r["ok"] == true { r["sentence"] = json!(if r["back"].is_null() { "That is gone already." } else { "Forgotten." }); r["line"] = json!(id); }
            r
        } else { json!({"ok": false}) };
    // The talk knows it, without the words of something forgotten.
    if let Some(s) = r["sentence"].as_str() { crate::transcript::pressed(&if who == crate::herd::me(home) { home.to_owned() } else { crate::herd::talks(home, &who) }, crate::chat::WINDOW, s); }
    r
}

/// Where this one keeps what belongs to its person, as (key, what it is, folder). Only what is really there.
fn kept(home: &Path, who: &str) -> Vec<(&'static str, &'static str, PathBuf)> {
    let mine = who.is_empty() || who == crate::herd::me(home); let me = crate::herd::me(home); let who = if mine { me.as_str() } else { who };
    let talk = if mine { home.to_owned() } else { crate::herd::talks(home, who) };
    [("talk", "Our talk", crate::transcript::folder(&talk)),
        ("talk-here", "What we said only on this computer", if mine { crate::transcript::apart(home) } else { PathBuf::new() }),
        ("known", "What I remember", crate::notebook::of_home(&home.join("mind").join("homes").join(who)).parent().map(Path::to_path_buf).unwrap_or_default()),
        ("made", "What I made for you", home.join("given").join("filled")),
        ("before", "Your files as they were before I changed them", home.join("given").join("before")),
        ("abilities", "Abilities", home.join("mind").join("agents")),
        ("record", "The list of what I did", crate::record::dir(home))]
        .into_iter().filter(|(.., p)| std::fs::read_dir(p).is_ok_and(|mut d| d.next().is_some())).collect()
}
/// The same for the window, when the question was asked: each with its place, and a button that shows it.
pub fn kept_under(home: &Path, to: Option<&str>, logs: &str) -> Option<Vec<Value>> {
    crate::mind::agent_calls(logs).into_iter().find(|(n, r)| n == "TakeBack" && serde_json::from_str::<Value>(r).is_ok_and(|r| r["kept"].is_array()))?;
    let v = rows(home, to.unwrap_or("")); (!v.is_empty()).then_some(v)
}
fn rows(home: &Path, who: &str) -> Vec<Value> {
    let root = crate::needs::home();
    kept(home, who).into_iter().map(|(k, w, p)| json!({"key": k, "what": w, "at": p.strip_prefix(&root).map_or_else(|_| p.display().to_string(), |r| format!("~/{}", r.display()))})).collect()
}
/// The folder behind one button. The window names a key, never a place.
pub fn kept_at(home: &Path, who: &str, key: &str) -> Option<PathBuf> { kept(home, &crate::herd::guid(who).unwrap_or_default()).into_iter().find(|k| k.0 == key).map(|k| k.2) }

/// `openrappter --did [days]`: the list as JSON, for TakeBack. It only shows; the way back is pressed by the person.
pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    if args.iter().any(|a| a == "--where-kept") {
        println!("{}", json!({"kept": rows(home, &crate::play::who_here(home).0)})); return Some(0);
    }
    let i = args.iter().position(|a| a == "--did")?;
    let days = args.get(i + 1).and_then(|n| n.parse().ok()).unwrap_or(1i64).clamp(1, 7);
    let (who, _) = crate::play::who_here(home);
    let v: Vec<Value> = shown(home, &who, days).into_iter().map(|d| json!({"what": d["what"], "when": d["when"], "can be taken back": d["back"] != ""})).collect();
    println!("{}", json!({"days": days, "did": v}));
    Some(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_question_for_the_list_is_one() {
        for (q, n) in [("What did you do today?", 1), ("show me what you did today", 1), ("What have you changed this week?", 7), ("Was hast du heute gemacht?", 1), ("what can I undo", 7), ("everything you did since yesterday", 2)] { assert_eq!(span(q), Some(n), "{q}"); }
        for q in ["what did you do?", "what did you do to my file today", "undo", "what did you do today and why did it take so long", "what did I do today?"] { assert_eq!(span(q), None, "{q}"); }
    }
    #[test]
    fn where_it_is_kept_stands_there_and_the_window_names_no_place() {
        let h = std::env::temp_dir().join(format!("or-kept-{}", std::process::id())); let _ = std::fs::remove_dir_all(&h);
        std::fs::create_dir_all(h.join("mind")).unwrap(); std::fs::write(h.join("mind/me.guid"), "6faba43e-1111-4222-8333-bbbbbbbbbbbb").unwrap(); let other = "6faba43e-1111-4222-8333-cccccccccccc";
        assert!(rows(&h, "").is_empty(), "nothing there yet, so nothing is shown");
        for f in ["transcripts/openrappter-app.json", "given/before/1/a before.txt"] { let p = h.join(f); std::fs::create_dir_all(p.parent().unwrap()).unwrap(); std::fs::write(p, "x").unwrap(); }
        assert_eq!(rows(&h, "").iter().map(|k| k["what"].as_str().unwrap().to_string()).collect::<Vec<_>>(), ["Our talk", "Your files as they were before I changed them"]);
        assert_eq!(kept_at(&h, "", "talk"), Some(h.join("transcripts"))); assert!(kept_at(&h, "", "../mind").is_none() && kept_at(&h, other, "talk").is_none(), "another dino's talk is its own");
        let log = |r: &str| format!("[TakeBack] {r}");
        assert!(kept_under(&h, None, &log(r#"{"status":"success","kept":[]}"#)).is_some() && kept_under(&h, None, &log(r#"{"status":"success","did":[]}"#)).is_none());
        let _ = std::fs::remove_dir_all(&h);
    }
    #[test]
    fn each_thing_stands_there_and_goes_back() {
        let h = std::env::temp_dir().join(format!("or-did-{}", std::process::id())); let _ = std::fs::remove_dir_all(&h);
        std::fs::create_dir_all(h.join("mind")).unwrap(); std::fs::write(h.join("mind/me.guid"), "6faba43e-1111-4222-8333-bbbbbbbbbbbb").unwrap(); let me = crate::herd::me(&h);
        assert!(answer(&h, "", "what did you do today").unwrap().starts_with("Today I changed nothing"));
        // Something it remembers, a plan, an ability, and a file of theirs that got another name.
        let mem = crate::notebook::of_home(&h.join("mind/homes").join(&me)); std::fs::create_dir_all(mem.parent().unwrap()).unwrap();
        let (now, zone) = (crate::jobs::now(), crate::record::offset()); let today = at(now, zone)[..10].to_string();
        std::fs::write(&mem, json!({"a": {"message": "The person sells boats.", "date": today, "time": "10:00:00"}, "b": {"message": "Old.", "date": "2020-01-01", "time": "10:00:00"}}).to_string()).unwrap();
        let c = crate::clock::plan(&h, "Water the plants", None, "", &crate::clock::When { time: "09:00", days: "every day", date: "" }, &crate::clock::now()).unwrap();
        let ab = h.join("mind/agents"); std::fs::create_dir_all(&ab).unwrap(); let a = crate::abilities::Abilities::new(&h.join("mind"), vec![ab.clone()]);
        let was = a.look(); std::fs::write(ab.join("tides_agent.py"), "# tides").unwrap(); assert_eq!(a.learned(&was, "tides").len(), 1);
        let said = answer(&h, "", "what did you do today").unwrap();
        assert!(said.starts_with("Today I did these 3 things:") && said.contains("Planned: Water the plants, every day at ") && said.contains("Learned: ") && said.contains("Remembered: You sell boats.") && !said.contains("Old."), "{said}");
        let v = shown(&h, "", 1); let key = |b: &str| v.iter().find(|d| d["back"] == b).unwrap()["key"].clone();
        assert!(handle(&h, &json!({"key": key("Stop")}))["sentence"].as_str().unwrap().starts_with("Stopped.") && crate::clock::get(&h, &c.id).is_none());
        assert!(handle(&h, &json!({"key": key("Take back")}))["sentence"].as_str().unwrap().starts_with("Taken back") && !ab.join("tides_agent.py").exists());
        let r = handle(&h, &json!({"key": key("Forget")})); assert!(r["sentence"] == "Forgotten." && r["back"]["message"] == "The person sells boats.", "{r}");
        assert!(shown(&h, "", 1).is_empty(), "{:?}", shown(&h, "", 1));
        // What it may do without asking is no thing it did, stands there each day, and goes with a button.
        std::fs::write(h.join("mind/always.json"), json!({"/Users/me/todo.txt": 5.0}).to_string()).unwrap();
        let said = answer(&h, "", "what did you do today").unwrap(); assert!(said.starts_with("Today I changed nothing") && said.ends_with("- I may change todo.txt without asking"), "{said}");
        assert_eq!(handle(&h, &json!({"key": "always-/Users/me/todo.txt"}))["sentence"], "I ask again before I change it."); assert!(shown(&h, "", 1).is_empty());
        assert_eq!(handle(&h, &json!({"key": "../../x"}))["ok"], false);
        let _ = std::fs::remove_dir_all(&h);
    }
}
