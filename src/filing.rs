//! Filing what the person handed over: "move the bills to 2027 and name them by who and when".
//!
//! An ability (`agents/file_away_agent.py`) may only propose. What moves is what the person sees in the window and says yes
//! to there; no AI can say it for them. Only files that were given to that raptr (given.rs) are moved, and only into folders
//! that were given to it too. As `agents/tidy_agent.py`: what is done is written down before it is done, nothing is deleted
//! or replaced, and one press puts all of it back. One file each: `<home>/mind/filing/filing-<n>.json`.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Component, Path, PathBuf};

const MOST: usize = 100;
const KEPT: usize = 200;
static ONE: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[derive(Serialize, Deserialize, Clone, Debug)]
struct Move { from: String, to: String, #[serde(default)] size: u64, #[serde(default)] done: bool }
#[derive(Serialize, Deserialize, Clone, Debug)]
struct Filing {
    id: String,
    /// The raptr it is for, and the long job that proposed it, if one did.
    to: String, #[serde(default)] job: String,
    /// asked, moved, left (the person said no) or back.
    state: String,
    moves: Vec<Move>,
    /// Folders made for it, taken away again with it when they are empty.
    #[serde(default)] made: Vec<String>,
    /// It stood under an answer already.
    #[serde(default)] shown: bool,
    at: f64,
}

fn dir(home: &Path) -> PathBuf { home.join("mind").join("filing") }
fn is_id(id: &str) -> bool { id.strip_prefix("filing-").is_some_and(|n| !n.is_empty() && n.len() < 40 && n.bytes().all(|b| b.is_ascii_digit())) }
fn get(home: &Path, id: &str) -> Option<Filing> { if !is_id(id) { return None; } serde_json::from_slice(&std::fs::read(dir(home).join(format!("{id}.json"))).ok()?).ok() }
fn save(home: &Path, f: &Filing) -> std::io::Result<()> {
    std::fs::create_dir_all(dir(home))?;
    crate::kept::write_private(&dir(home).join(format!("{}.json", f.id)), &serde_json::to_vec_pretty(f)?)
}
/// The newest first.
fn all(home: &Path) -> Vec<Filing> {
    let mut v: Vec<Filing> = std::fs::read_dir(dir(home)).into_iter().flatten().flatten().filter_map(|e| get(home, e.file_name().to_str()?.strip_suffix(".json")?)).collect();
    v.sort_by(|a, b| b.id.cmp(&a.id)); v
}

/// One name for a file or a folder, as a person would write it: nothing that leads elsewhere, is hidden or that Windows refuses.
fn plain(n: &str) -> Option<String> {
    let n: String = n.trim().chars().map(|c| if c.is_control() || r#"/\:*?"<>|"#.contains(c) { '-' } else { c }).collect();
    let n = n.trim_end_matches(['.', ' ']).to_string();
    (!n.is_empty() && !n.starts_with('.') && n.chars().count() <= 120).then_some(n)
}
fn within(p: &Path, d: &Path) -> bool { p.strip_prefix(d).is_ok_and(|r| r.components().all(|c| matches!(c, Component::Normal(_)))) }
/// Nothing on the way from the given folder down to `d` is a link: a link may lead out of it.
fn no_link(base: &Path, d: &Path) -> bool {
    d.ancestors().take_while(|a| *a != base).all(|a| !std::fs::symlink_metadata(a).is_ok_and(|m| m.file_type().is_symlink() || !m.is_dir()))
}
fn free(p: &Path, taken: &[Move]) -> PathBuf {
    let there = |p: &Path| std::fs::symlink_metadata(p).is_ok() || taken.iter().any(|m| m.to.to_lowercase() == p.to_string_lossy().to_lowercase());
    if !there(p) { return p.to_owned(); }
    let (stem, ext) = (p.file_stem().unwrap_or_default().to_string_lossy().into_owned(), p.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default());
    (2..).map(|n| p.with_file_name(format!("{stem} ({n}){ext}"))).find(|p| !there(p)).expect("some number is free")
}

/// What an ability proposes, for the raptr `to`: `[{"file": …, "name": …, "folder": …}]`. Nothing moves by it.
fn propose(home: &Path, to: &str, job: &str, wanted: &[Value]) -> Result<Filing, String> {
    if wanted.is_empty() { return Err("Say which files, and where each one goes.".into()); }
    if wanted.len() > MOST { return Err(format!("At most {MOST} files at once.")); }
    let mut moves: Vec<Move> = vec![];
    for w in wanted {
        let said = w["file"].as_str().unwrap_or("").trim();
        let from = crate::given::file(home, to, said).ok_or(format!("{said} is not among the files the person gave you. Use the name as ReadFile shows it."))?;
        if moves.iter().any(|m| Path::new(&m.from) == from) { return Err(format!("{said} is in it twice.")); }
        let old = from.file_name().unwrap_or_default().to_string_lossy().into_owned();
        let mine = crate::given::folder_of(home, to, &from).ok_or(format!("{old} came without its folder, so I can't move it. Ask the person to drop the folder it lies in on the window."))?;
        // Under the folder it lies in, or under another one the person gave, when that is named first.
        let mut parts: Vec<&str> = w["folder"].as_str().unwrap_or("").split(['/', '\\']).filter(|p| !p.trim().is_empty() && *p != "~").collect();
        let mine_named = parts.first().is_some_and(|f| mine.file_name().is_some_and(|n| n.to_string_lossy().to_lowercase() == f.trim().to_lowercase()));
        let base = if mine_named { parts.remove(0); mine } else { match parts.first().and_then(|f| crate::given::folder(home, to, f)) { Some(d) => { parts.remove(0); d } None => mine } };
        if parts.len() > 4 { return Err("At most four folders deep.".into()); }
        let mut into = if parts.is_empty() && !mine_named && w["folder"].as_str().unwrap_or("").trim().is_empty() { from.parent().unwrap_or(&base).to_owned() } else { base.clone() };
        for p in parts { into.push(plain(p).ok_or(format!("{p} can't be the name of a folder."))?); }
        // What kind of file it is stays as it is.
        let ext = from.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
        let name = w["name"].as_str().map(str::trim).filter(|n| !n.is_empty()).unwrap_or(&old);
        let bare = if !ext.is_empty() && name.to_lowercase().ends_with(&ext.to_lowercase()) { name.get(..name.len() - ext.len()).unwrap_or(name) } else { name };
        let name = plain(bare).map(|b| format!("{b}{ext}")).ok_or(format!("{name} can't be the name of a file."))?;
        if !within(&into, &base) || !no_link(&base, &into) { return Err("That leads out of the folder the person gave.".into()); }
        let at = into.join(&name);
        if at == from { continue; }
        moves.push(Move { from: from.to_string_lossy().into(), to: free(&at, &moves).to_string_lossy().into(), size: std::fs::metadata(&from).map(|m| m.len()).unwrap_or(0), done: false });
    }
    if moves.is_empty() { return Err("They all lie there already, under these names.".into()); }
    let _g = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let before = all(home);
    // A new proposal for the same files takes the place of one nobody answered.
    for mut o in before.iter().filter(|o| o.state == "asked" && o.to == to && o.moves.iter().any(|m| moves.iter().any(|n| n.from == m.from))).cloned() { o.state = "left".into(); let _ = save(home, &o); }
    for o in before.iter().skip(KEPT) { let _ = std::fs::remove_file(dir(home).join(format!("{}.json", o.id))); }
    let mut n = (crate::jobs::now() * 1000.0) as u64;
    while dir(home).join(format!("filing-{n}.json")).exists() { n += 1; }
    let f = Filing { id: format!("filing-{n}"), to: to.into(), job: job.into(), state: "asked".into(), moves, made: vec![], shown: false, at: crate::jobs::now() };
    save(home, &f).map_err(|e| e.to_string())?;
    Ok(f)
}

/// Move one file without ever putting it over another.
fn go(from: &Path, to: &Path) -> Result<(), ()> {
    if !std::fs::symlink_metadata(from).is_ok_and(|m| m.is_file()) || std::fs::symlink_metadata(to).is_ok() { return Err(()); }
    std::fs::rename(from, to).map_err(|_| ())
}
/// The person said yes to what they saw. How many moved, and how many could not.
fn yes(home: &Path, id: &str) -> Option<(usize, usize)> {
    let _g = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let mut f = get(home, id).filter(|f| f.state == "asked")?;
    f.state = "moved".into();
    for i in 0..f.moves.len() {
        let (from, to) = (PathBuf::from(&f.moves[i].from), PathBuf::from(&f.moves[i].to));
        // Changed since it was shown, or no longer given: left where it is.
        let Some(into) = to.parent() else { continue };
        let Some(base) = crate::given::folder_of(home, &f.to, &to) else { continue };
        if std::fs::metadata(&from).map(|m| m.len()).ok() != Some(f.moves[i].size) || !no_link(&base, into) { continue; }
        let mut new: Vec<String> = into.ancestors().take_while(|a| !a.is_dir()).map(|a| a.to_string_lossy().into_owned()).collect();
        new.reverse(); f.made.extend(new);
        f.moves[i].done = true;
        if save(home, &f).is_err() { return None; }   // without a way back nothing moves
        if std::fs::create_dir_all(into).is_err() || go(&from, &to).is_err() { f.moves[i].done = false; let _ = save(home, &f); continue; }
        crate::given::moved(home, &from, &to);
        crate::clock::known(home, &to);
    }
    let _ = save(home, &f);
    let done = f.moves.iter().filter(|m| m.done).count();
    Some((done, f.moves.len() - done))
}
/// All of it back to where it lay.
fn back(home: &Path, id: &str) -> Option<(usize, usize)> {
    let _g = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let mut f = get(home, id).filter(|f| f.state == "moved")?;
    let (mut n, mut stuck) = (0, 0);
    for i in (0..f.moves.len()).rev() {
        if !f.moves[i].done { continue; }
        let (from, to) = (PathBuf::from(&f.moves[i].from), PathBuf::from(&f.moves[i].to));
        crate::clock::known(home, &from);
        if go(&to, &from).is_err() { stuck += 1; continue; }
        crate::given::moved(home, &to, &from);
        f.moves[i].done = false; n += 1;
        let _ = save(home, &f);
    }
    for d in f.made.iter().rev() { let _ = std::fs::remove_dir(d); }   // only when it is empty
    if stuck == 0 { f.state = "back".into(); }
    let _ = save(home, &f);
    Some((n, stuck))
}

/// Where a file lies, from the folder the person gave: `Bills › 2027`. Without one, the folder it lies in.
fn place(home: &Path, to: &str, p: &Path) -> String {
    let name = |p: Option<&Path>| p.and_then(|p| p.file_name()).map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let Some(base) = crate::given::folder_of(home, to, p) else { return name(p.parent()) };
    let way = p.parent().and_then(|d| d.strip_prefix(&base).ok()).map(|r| r.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect::<Vec<_>>()).unwrap_or_default();
    std::iter::once(name(Some(&base))).chain(way).collect::<Vec<_>>().join(" › ")
}
/// The files that were read for an answer, for under it: name, where it lies, and its path to open it by.
pub fn read_for(home: &Path, to: &str, logs: &str) -> Vec<Value> {
    let one = |n: &String, made: bool| { let p = crate::given::file(home, to, n)?; Some(json!({"name": p.file_name()?.to_string_lossy(), "in": place(home, to, &p), "path": p.to_string_lossy(), "made": made})) };
    let made = crate::mind::files_made(logs);
    // A letter or a mail an ability wrote itself is noted here as the person's, so that it opens and can be read again.
    for n in made.iter().filter(|n| Path::new(n).file_name().is_some_and(|f| f == n.as_str()) && crate::given::file(home, to, n).is_none()) {
        let _ = crate::given::hand(home, to, &[home.join("given").join("filled").join(n).to_string_lossy().into_owned()]);
    }
    made.iter().filter_map(|n| one(n, true)).chain(crate::mind::files_read(logs).iter().filter(|n| !made.contains(n)).filter_map(|n| one(n, false))).collect()
}
/// It lies where only what was made for the person to look at lies (forms::place).
pub fn made_here(home: &Path, p: &Path) -> bool { p.parent().and_then(|d| d.canonicalize().ok()).is_some_and(|d| home.join("given").join("filled").canonicalize().is_ok_and(|f| f == d)) }
/// What pressing one opens: the file itself when it is a paper, a picture or a recording; else the folder it lies in, so that a
/// program that calls itself a bill never starts from here. Only files that were handed over.
pub fn to_open(home: &Path, path: &str) -> Option<PathBuf> {
    let p = PathBuf::from(path);
    if !crate::given::was_given(home, &p) || !p.is_file() { return None; }
    const PAPERS: [&str; 33] = ["pdf", "png", "jpg", "jpeg", "heic", "gif", "tif", "tiff", "webp", "bmp", "txt", "md", "csv", "rtf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "pages", "numbers",
        "m4a", "mp3", "wav", "aif", "aiff", "aac", "flac", "mp4", "m4v", "mov", "3gp"];
    // A calendar file (dates.rs) or a mail (mail.rs) only when it was made here: one from elsewhere may ask for more.
    let ours = p.extension().is_some_and(|e| e == "ics" || e == "eml") && made_here(home, &p);
    if ours || p.extension().is_some_and(|e| PAPERS.contains(&e.to_string_lossy().to_lowercase().as_str())) { Some(p) } else { p.parent().map(Path::to_owned) }
}

/// As the window shows it: from which name to which, as the person knows their folders.
fn shown(home: &Path, f: &Filing) -> Value {
    json!({"key": f.id, "by": if f.to == crate::herd::me(home) { Value::Null } else { crate::herd::name_of(home, &f.to).into() }, "moves": f.moves.iter().map(|m| {
        let (from, to) = (Path::new(&m.from), Path::new(&m.to));
        json!({"from": from.file_name().unwrap_or_default().to_string_lossy(), "to": to.file_name().unwrap_or_default().to_string_lossy(), "in": place(home, &f.to, to), "stays": from.parent() == to.parent()})
    }).collect::<Vec<_>>()})
}
/// What was proposed in this turn, for under the answer. Each one once.
/// The person's own raptr may have asked another one, so in its talk (`to`: None) that one's stands too.
pub fn fresh(home: &Path, to: Option<&str>) -> Option<Value> {
    let _g = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let mut f = all(home).into_iter().find(|f| f.state == "asked" && to.is_none_or(|t| f.to == t) && f.job.is_empty() && !f.shown)?;
    f.shown = true; let _ = save(home, &f);
    Some(shown(home, &f))
}
/// What a long job proposed and nobody has answered.
pub fn of_job(home: &Path, job: &str) -> Option<Value> { all(home).iter().find(|f| f.state == "asked" && f.job == job && !job.is_empty()).map(|f| shown(home, f)) }
/// What waits for a word longer than `secs` and stands under no finished job.
pub fn waiting(home: &Path, secs: f64) -> Vec<Value> { all(home).iter().filter(|f| f.state == "asked" && f.job.is_empty() && crate::jobs::now() - f.at >= secs).take(20).map(|f| shown(home, f)).collect() }

/// The window's words: `file-yes`, `file-no`, `file-back`. Only the window sends them.
pub fn handle(home: &Path, m: &Value) -> Value {
    let id = m["key"].as_str().unwrap_or("");
    let v = answered(home, id, m);
    // The talk knows what became of it, so "file the next one the same way" means something.
    if let (Some(s), Some(f)) = (v["sentence"].as_str(), get(home, id)) {
        let names: Vec<String> = f.moves.iter().take(8).map(|m| { let n = |p: &str| Path::new(p).file_name().unwrap_or_default().to_string_lossy().into_owned(); if f.state == "moved" { format!("{} is now {}", n(&m.from), n(&m.to)) } else { n(&m.from) } }).collect();
        let me = f.to == crate::herd::me(home);
        crate::transcript::add(&if me { home.to_owned() } else { crate::herd::talks(home, &f.to) }, crate::chat::WINDOW, &format!("{s} {}.", names.join(", ")));
    }
    v
}
fn answered(home: &Path, id: &str, m: &Value) -> Value {
    let files = |n: usize| format!("{n} file{}", if n == 1 { "" } else { "s" });
    let say = |r: Option<(usize, usize)>, did: &str| match r {
        None => json!({"ok": false}),
        Some((n, 0)) => json!({"ok": true, "n": n, "sentence": format!("{did} {}.", files(n))}),
        Some((n, s)) => json!({"ok": true, "n": n, "sentence": format!("{did} {}. {} stayed: changed, gone, or something else has that name.", files(n), files(s))}),
    };
    match m["t"].as_str() {
        Some("file-yes") => say(yes(home, id), "Moved"),
        Some("file-back") => say(back(home, id), "Put back"),
        Some("file-no") => {
            let _g = ONE.lock().unwrap_or_else(|e| e.into_inner());
            let Some(mut f) = get(home, id).filter(|f| f.state == "asked") else { return json!({"ok": false}) };
            f.state = "left".into(); json!({"ok": save(home, &f).is_ok()})
        }
        _ => json!({"ok": false}),
    }
}

/// `openrappter --file-away <moves as JSON>`: for the FileAway ability, which only proposes.
pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    let i = args.iter().position(|a| a == "--file-away")?;
    let moves: Vec<Value> = args.get(i + 1).and_then(|a| serde_json::from_str(a).ok()).unwrap_or_default();
    let (to, job) = crate::play::who_here(home);
    let (v, code) = match propose(home, &to, &job, &moves) {
        Ok(f) => (json!({"asked": f.moves.len(), "moves": shown(home, &f)["moves"], "note": format!("Nothing has moved yet. The person sees this list with a button and says yes or no there; you can't. Say in one line what you propose, not that it is done.{}", if job.is_empty() { "" } else { " Your job is over with that, as they answer on their own time: end with JOB: DONE and what you propose, never with JOB: NEEDS." })}), 0),
        Err(e) => (json!({"error": e}), 1),
    };
    println!("{v}");
    Some(code)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn home(n: &str) -> PathBuf { let h = std::env::temp_dir().join(format!("filing-{n}-{}", std::process::id())); let _ = std::fs::remove_dir_all(&h); std::fs::create_dir_all(h.join("Bills")).unwrap(); let h = h.canonicalize().unwrap(); PathBuf::from(h.to_string_lossy().trim_start_matches(r"\\?\")) }

    #[test]
    fn a_file_an_ability_made_stands_under_the_answer_and_opens() {
        let h = std::env::temp_dir().join(format!("or-made-{}", std::process::id())); let _ = std::fs::remove_dir_all(&h);
        let d = h.join("given/filled"); std::fs::create_dir_all(&d).unwrap(); std::fs::write(d.join("Letter.docx"), "x").unwrap(); std::fs::write(h.join("key"), "x").unwrap();
        let log = "[MakeFile] {\"status\":\"success\",\"made\":\"Letter.docx\"}\n[MakeFile] {\"status\":\"success\",\"made\":\"../../key\"}\n[DraftMail] {\"status\":\"success\",\"made\":\"gone.eml\"}";
        let under = read_for(&h, "a", log);
        assert_eq!(under.len(), 1, "{under:?}"); assert_eq!((&under[0]["name"], &under[0]["made"]), (&json!("Letter.docx"), &json!(true)));
        assert!(to_open(&h, under[0]["path"].as_str().unwrap()).unwrap().ends_with("Letter.docx"));
        assert!(crate::given::file(&h, "a", "Letter.docx").is_some() && crate::given::file(&h, "b", "Letter.docx").is_none());
        assert!(!crate::given::was_given(&h, &h.join("key").canonicalize().unwrap()));
        let _ = std::fs::remove_dir_all(&h);
    }
    #[test]
    fn proposed_said_yes_to_and_put_back() {
        let h = home("yes"); let d = h.join("Bills");
        for (n, w) in [("scan1.pdf", "water"), ("scan2.pdf", "power"), ("keep.txt", "k")] { std::fs::write(d.join(n), w).unwrap(); }
        let want = [json!({"file": "scan1.pdf", "name": "River Water 2027-01-03", "folder": "Bills/2027"}), json!({"file": "scan2.pdf", "name": "River Water 2027-01-03.PDF", "folder": "2027"})];
        assert!(propose(&h, "a", "", &want).unwrap_err().contains("not among the files"), "nobody gave them");
        crate::given::hand(&h, "a", &[d.to_string_lossy().into()]);
        assert!(propose(&h, "b", "", &want).is_err(), "another raptr has nothing of it");
        let f = propose(&h, "a", "", &want).unwrap();
        assert!(d.join("scan1.pdf").exists() && !d.join("2027").exists(), "nothing moved by itself");
        let v = fresh(&h, None).unwrap();
        assert_eq!((v["moves"][0]["to"].as_str(), v["moves"][0]["in"].as_str(), v["moves"][1]["to"].as_str()), (Some("River Water 2027-01-03.pdf"), Some("Bills › 2027"), Some("River Water 2027-01-03 (2).pdf")));
        assert!(fresh(&h, Some("a")).is_none() && waiting(&h, 0.0).len() == 1 && waiting(&h, 600.0).is_empty(), "under one answer, and in the list until it is answered");
        let say = |t: &str| handle(&h, &json!({"t": t, "key": f.id}));
        assert_eq!(say("file-back")["ok"], false);
        assert_eq!(say("file-yes")["sentence"], "Moved 2 files.");
        assert_eq!(std::fs::read_to_string(d.join("2027/River Water 2027-01-03 (2).pdf")).unwrap(), "power");
        assert!(crate::given::file(&h, "a", "River Water 2027-01-03.pdf").is_some(), "it can still be read");
        assert_eq!((say("file-yes")["ok"].clone(), say("file-no")["ok"].clone()), (json!(false), json!(false)), "once");
        let read = read_for(&h, "a", r#"[ReadFile] {"status": "success", "file": "River Water 2027-01-03.pdf", "text": "water"}"#);
        assert_eq!((read.len(), read[0]["in"].as_str()), (1, Some("Bills › 2027")));
        assert!(to_open(&h, read[0]["path"].as_str().unwrap()).is_some_and(|p| p.ends_with("2027/River Water 2027-01-03.pdf")));
        std::fs::write(d.join("bill.command"), "rm").unwrap(); let bad = d.join("bill.command").to_string_lossy().to_string();
        assert!(to_open(&h, &bad).is_none(), "nobody handed it over");
        crate::given::hand(&h, "a", std::slice::from_ref(&bad)); assert_eq!(to_open(&h, &bad), Some(d.clone()), "a program is shown, never started");
        assert_eq!(say("file-back")["sentence"], "Put back 2 files.");
        assert!(d.join("scan1.pdf").exists() && d.join("scan2.pdf").exists() && !d.join("2027").exists() && d.join("keep.txt").exists());
        assert_eq!(handle(&h, &json!({"t": "file-yes", "key": "../../x"}))["ok"], false);
        let _ = std::fs::remove_dir_all(&h);
    }

    #[test]
    fn nothing_is_replaced_and_nothing_leads_out() {
        let h = home("out"); let d = h.join("Bills"); std::fs::create_dir_all(h.join("Private")).unwrap();
        std::fs::write(d.join("a.pdf"), "a").unwrap(); std::fs::write(d.join("b.pdf"), "b").unwrap();
        crate::given::hand(&h, "a", &[d.to_string_lossy().into()]);
        let one = |name: &str, folder: &str| propose(&h, "a", "", &[json!({"file": "a.pdf", "name": name, "folder": folder})]);
        for (n, f) in [("x", "../Private"), ("x", ".."), ("x", ".hidden"), (".x", "2027"), ("x", "1/2/3/4/5")] { assert!(one(n, f).is_err(), "{n} {f}"); }
        let f = one("q/../../Private/x", "/etc").unwrap();
        assert!(f.moves[0].to.starts_with(&*d.to_string_lossy()) && !f.moves[0].to.contains("/../"), "{f:?}");
        assert!(one("b", "").unwrap().moves[0].to.ends_with("b (2).pdf"), "what is there keeps its name");
        assert!(one("a.exe", "").unwrap().moves[0].to.ends_with("a.exe.pdf"), "it stays the kind of file it is");
        #[cfg(unix)] {
            std::os::unix::fs::symlink(h.join("Private"), d.join("Out")).unwrap();
            assert!(one("x", "Out").is_err(), "a link leads out");
            let f = one("x", "New").unwrap(); std::os::unix::fs::symlink(h.join("Private"), d.join("New")).unwrap();
            assert_eq!(yes(&h, &f.id), Some((0, 1)), "also one that came later");
        }
        // Something came to that place, or the file changed, after the list was shown.
        let f = one("x", "").unwrap(); std::fs::write(d.join("x.pdf"), "other").unwrap();
        assert_eq!(yes(&h, &f.id), Some((0, 1))); assert_eq!(std::fs::read_to_string(d.join("x.pdf")).unwrap(), "other");
        let f = one("y", "").unwrap(); std::fs::write(d.join("a.pdf"), "longer now").unwrap();
        assert_eq!(yes(&h, &f.id), Some((0, 1)));
        // A file that came without its folder stays where it is.
        std::fs::write(h.join("Private/p.pdf"), "p").unwrap(); crate::given::hand(&h, "a", &[h.join("Private/p.pdf").to_string_lossy().into()]);
        assert!(propose(&h, "a", "", &[json!({"file": "p.pdf", "folder": "2027"})]).unwrap_err().contains("without its folder"));
        let _ = std::fs::remove_dir_all(&h);
    }
}
