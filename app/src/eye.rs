//! "Keep an eye on it": an ability that looks at something looks again and again by itself. No AI is asked, and the person hears once when
//! something is wrong, and again only after it was well in between.
//!
//! Each is a folder `mind/eyes/<name>/` with `card.json` (`minutes`), the ability's file as it was when the person said yes, and `now.json`,
//! what it found last. An ability says `{"needs": [{"what", "met", "why"}]}` for what it looked at, or simply `"status": "error"` with a message.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

const EVERY: u64 = 60;
const MOST: usize = 32;

fn secs() -> u64 { crate::jobs::now() as u64 }
fn folder(home: &Path) -> PathBuf { home.join("mind").join("eyes") }

struct Eye { name: String, at: PathBuf, minutes: u64 }
fn eyes(home: &Path) -> Vec<Eye> {
    let mut out: Vec<Eye> = std::fs::read_dir(folder(home)).into_iter().flatten().flatten().filter_map(|d| {
        let c: Value = serde_json::from_slice(&std::fs::read(d.path().join("card.json")).ok()?).ok()?;
        Some(Eye { name: d.file_name().to_str()?.into(), at: d.path(), minutes: c["minutes"].as_u64().unwrap_or(EVERY).clamp(5, 24 * 60) })
    }).collect();
    out.sort_by(|a, b| a.name.cmp(&b.name)); out.truncate(MOST); out
}
fn now_of(at: &Path) -> Option<Value> { serde_json::from_slice(&std::fs::read(at.join("now.json")).ok()?).ok() }
fn needs(v: &Value) -> Vec<&Value> { v["needs"].as_array().into_iter().flatten().collect() }

/// One look. What is wrong now and wasn't at the last look that could see it.
fn look(e: &Eye) -> Vec<String> {
    let said = crate::jobs::run_agent_file_within(&e.at.join("look_agent.py"), &json!({}), std::time::Duration::from_secs(300))
        .map(|v| match &v { Value::String(s) => serde_json::from_str(s).unwrap_or(v), _ => v });
    let short = |v: &Value| crate::past::one_line(v.as_str().unwrap_or(""), 200);
    let found: Vec<Value> = match &said {
        Ok(v) if v["needs"].is_array() => needs(v).iter().take(16).map(|n| json!({"what": n["what"].as_str().unwrap_or(&e.name), "met": n["met"].as_bool(), "why": short(&n["why"])})).collect(),
        Ok(v) => vec![json!({"what": e.name, "met": v["status"] != "error", "why": if v["status"] == "error" { short(&v["message"]) } else { String::new() }})],
        // It couldn't look. That is neither well nor wrong.
        Err(why) => vec![json!({"what": e.name, "met": null, "why": crate::past::one_line(why, 200)})],
    };
    // Told once: what it said of a thing before counts until it says something else. Not being able to look says nothing.
    let mut bad: Vec<Value> = now_of(&e.at).and_then(|n| n["bad"].as_array().cloned()).unwrap_or_default();
    let mut news = vec![];
    for n in &found {
        let known = bad.iter().any(|b| *b == n["what"]);
        if n["met"] == true { bad.retain(|b| *b != n["what"]); }
        if n["met"] == false && !known {
            bad.push(n["what"].clone());
            news.push(format!("{}: {}", e.name, n["why"].as_str().filter(|w| !w.is_empty()).or(n["what"].as_str()).unwrap_or("it needs a look")));
        }
    }
    bad.truncate(64);
    let _ = crate::kept::write_private(&e.at.join("now.json"), json!({"at": secs(), "needs": found, "bad": bad}).to_string().as_bytes());
    news
}
fn tell(home: &Path, words: &str) {
    use crate::needs::{Need, NeedOption, NeedsQueue};
    let card = Need::new(&format!("eye-{}", (crate::jobs::now() * 1e6) as u64), words, vec![NeedOption::new("OK").rec().action("remind-ok")]).source(crate::clock::REMINDS).created(crate::jobs::now());
    NeedsQueue::new(Some(home.join("needs"))).add(&card);
    crate::transcript::add(home, crate::chat::WINDOW, words);
}

/// Every one whose time has come, or all `at_once`. How many looked.
pub fn beat(home: &Path, at_once: bool) -> usize {
    static ONE: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let Ok(_one) = ONE.try_lock() else { return 0 };      // the last round is still at it
    let now = secs();
    let due: Vec<Eye> = eyes(home).into_iter().filter(|e| at_once || now_of(&e.at).is_none_or(|n| { let at = n["at"].as_u64().unwrap_or(0); at > now || now - at >= e.minutes * 60 })).collect();
    for e in &due { for w in look(e) { if e.at.join("card.json").is_file() { tell(home, &w); } } }
    due.len()
}
/// Called again and again by the one who looks after the jobs (play.rs); it looks once a minute, and not in the first one.
pub fn tick(home: &Path) {
    static LAST: AtomicU64 = AtomicU64::new(0);
    let now = secs();
    if LAST.compare_exchange(0, now, Ordering::SeqCst, Ordering::SeqCst).is_ok() || now.saturating_sub(LAST.load(Ordering::SeqCst)) < 60 { return; }
    LAST.store(now, Ordering::SeqCst);
    if eyes(home).is_empty() { return; }
    let home = home.to_path_buf();
    std::thread::spawn(move || beat(&home, false));
}

/// From now on. It looks at once, and one that can't look is laid aside again.
pub fn watch(home: &Path, ability: &str, minutes: u64) -> Result<String, String> {
    let d = crate::jobs::agents_on_offer(home).into_iter().find(|d| d["name"].as_str().is_some_and(|n| n.eq_ignore_ascii_case(ability.trim()))).ok_or_else(|| format!("There is no ability called {ability} here."))?;
    watch_file(home, d["name"].as_str().unwrap_or(""), Path::new(d["file"].as_str().unwrap_or("")), minutes)
}
fn watch_file(home: &Path, name: &str, file: &Path, minutes: u64) -> Result<String, String> {
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') { return Err(format!("{name} can't be looked at under that name.")); }
    let (at, minutes) = (folder(home).join(name), minutes.clamp(5, 24 * 60));
    if let Some(e) = eyes(home).iter().find(|e| e.at == at) { return Err(format!("{name} looks by itself already, every {} minutes.", e.minutes)); }
    if eyes(home).len() >= MOST { return Err("Thirty-two things are looked at already. Stop one first.".into()); }
    let words = std::fs::read(file).map_err(|e| e.to_string())?;
    let e = Eye { name: name.into(), at: at.clone(), minutes };
    let aside = |why: String| { let _ = std::fs::remove_dir_all(&at); Err(format!("{name} can't look by itself: {why}")) };
    if let Err(w) = std::fs::create_dir_all(&at).and_then(|_| crate::kept::write_private(&at.join("look_agent.py"), &words)) { return aside(w.to_string()); }
    let bad = look(&e);
    let n = now_of(&at).unwrap_or(Value::Null);
    if needs(&n).iter().all(|n| n["met"].is_null()) { return aside(needs(&n).first().and_then(|n| n["why"].as_str()).filter(|w| !w.is_empty()).unwrap_or("it says nothing").into()); }
    if let Err(w) = crate::kept::write_private(&at.join("card.json"), json!({"minutes": minutes, "since": secs()}).to_string().as_bytes()) { return aside(w.to_string()); }
    Ok(format!("{name} looks every {minutes} minutes from now on, without an AI. {}", if bad.is_empty() { "All is well now; you hear of it when it isn't.".to_string() } else { format!("Now: {}", bad.join(" ")) }))
}
pub fn unwatch(home: &Path, name: &str) -> Result<String, String> {
    let e = eyes(home).into_iter().find(|e| e.name.eq_ignore_ascii_case(name.trim())).ok_or_else(|| format!("{name} doesn't look by itself."))?;
    std::fs::remove_dir_all(&e.at).map_err(|e| e.to_string())?;
    Ok(format!("{} doesn't look by itself any more. The ability stays.", e.name))
}
fn all(home: &Path) -> String {
    let lines: Vec<String> = eyes(home).iter().map(|e| {
        let n = now_of(&e.at).unwrap_or(Value::Null);
        let wrong: Vec<&str> = needs(&n).iter().filter(|n| n["met"] != true).filter_map(|n| n["why"].as_str()).collect();
        format!("{}, every {} minutes: {}", e.name, e.minutes, if wrong.is_empty() { "well".into() } else { wrong.join(" ") })
    }).collect();
    if lines.is_empty() { "Nothing looks by itself.".into() } else { lines.join("\n") }
}

/// `openrappter --eye [beat | watch <ability> [minutes] | unwatch <ability>]`
pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    let i = args.iter().position(|a| a == "--eye")?;
    let said = match args[i + 1..].iter().map(String::as_str).collect::<Vec<_>>()[..] {
        [] => Ok(all(home)),
        ["beat"] => { beat(home, true); Ok(all(home)) }
        ["watch", a] => watch(home, a, EVERY),
        ["watch", a, m] => m.parse().map_err(|_| format!("{m} is no number of minutes.")).and_then(|m| watch(home, a, m)),
        ["unwatch", a] => unwatch(home, a),
        _ => { eprintln!("There is --eye, --eye beat, --eye watch <ability> [minutes] and --eye unwatch <ability>."); return Some(2); }
    };
    Some(match said { Ok(t) => { println!("{t}"); 0 } Err(e) => { println!("{e}"); 1 } })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn cards(h: &Path) -> usize { std::fs::read_dir(h.join("needs")).into_iter().flatten().flatten().filter(|f| f.file_name().to_string_lossy().starts_with("eye-")).count() }
    #[test]
    fn it_is_told_once_and_again_after_it_was_well() {
        let h = std::env::temp_dir().join(format!("orp-eye-{}", std::process::id())); let _ = std::fs::remove_dir_all(&h); std::fs::create_dir_all(&h).unwrap();
        let (file, state) = (h.join("boiler_agent.py"), h.join("state"));
        std::fs::write(&file, format!("import json\nfrom agents.basic_agent import BasicAgent\nclass Boiler(BasicAgent):\n    def __init__(self):\n        self.name = 'Boiler'\n        self.metadata = {{'name': 'Boiler', 'description': '', 'parameters': {{}}}}\n        super().__init__(self.name, self.metadata)\n    def perform(self, **k):\n        s = open({:?}).read()\n        if s == 'blind': raise OSError('no line to the boiler')\n        return json.dumps({{'status': 'success' if s == 'warm' else 'error', 'message': 'The boiler is ' + s}})\n", state.display().to_string())).unwrap();
        let is = |s: &str| std::fs::write(&state, s).unwrap();
        is("blind"); assert!(watch_file(&h, "Boiler", &file, 60).unwrap_err().contains("no line to the boiler") && eyes(&h).is_empty(), "one that can't look is laid aside");
        is("warm"); let said = watch_file(&h, "Boiler", &file, 1).unwrap(); assert!(said.contains("every 5 minutes") && said.contains("All is well"), "{said}");
        assert!(watch_file(&h, "Boiler", &file, 60).is_err() && watch_file(&h, "../x", &file, 60).is_err());
        assert_eq!((beat(&h, false), cards(&h)), (0, 0), "not before its time");
        is("cold"); assert_eq!((beat(&h, true), cards(&h)), (1, 1)); beat(&h, true); assert_eq!(cards(&h), 1, "told once");
        is("blind"); beat(&h, true); is("cold"); beat(&h, true); assert_eq!(cards(&h), 1, "not being able to look is no news, and makes none");
        is("warm"); beat(&h, true); is("cold"); beat(&h, true); assert_eq!(cards(&h), 2, "again after it was well");
        std::fs::write(&file, "broken").unwrap(); beat(&h, true); assert!(all(&h).contains("The boiler is cold"), "the file they said yes to: {}", all(&h));
        unwatch(&h, "boiler").unwrap(); assert_eq!((beat(&h, true), all(&h).as_str()), (0, "Nothing looks by itself."));
        let _ = std::fs::remove_dir_all(&h);
    }
}
