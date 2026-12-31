//! The files a person hands over: dropped on the window, pasted into it, or named by their path in what they say.
//!
//! Only these can be read (`agents/read_file_agent.py`, the ReadFile ability), and only by the raptr they were given to and
//! the long jobs it began. The list is `<home>/mind/given.json`. What has no file of its own (a pasted picture) is kept in
//! `<home>/given/`. PDFs and pictures are read here, on this Mac, by `openrappter --words-in <file>`; recordings are listened to there.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

const KEPT: usize = 400;
/// The most files one folder brings along.
const IN_A_FOLDER: usize = 100;
/// The largest thing that may be pasted or dropped without a file of its own.
pub const MOST: usize = 40 * 1024 * 1024;
static ONE: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// The names of the files that were made while a talk stayed here: they are private too.
pub fn private_names(home: &Path) -> Vec<String> {
    let all: Vec<Value> = std::fs::read(list(home)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    let names: Vec<String> = all.iter().filter(|g| g["private"] == true).filter_map(|g| Some(Path::new(g["path"].as_str()?).file_name()?.to_string_lossy().into_owned())).collect();
    names[names.len().saturating_sub(40)..].to_vec()
}
fn list(home: &Path) -> PathBuf { home.join("mind").join("given.json") }

/// The files in a folder that was handed over, and in those right inside it: nothing hidden, by name. None when it holds too
/// many to have been meant: a whole home, a whole disk.
pub(crate) fn in_folder(d: &Path) -> Option<Vec<PathBuf>> {
    let look = |d: &Path| { let mut v: Vec<PathBuf> = std::fs::read_dir(d).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.file_name().is_some_and(|n| !n.to_string_lossy().starts_with('.'))).take(2000).collect(); v.sort(); v };
    let mut out = vec![];
    for p in look(d) {
        // A link may lead anywhere: only what truly lies here was handed over.
        let Ok(is) = std::fs::symlink_metadata(&p) else { continue };
        if is.is_file() { out.push(p); } else if is.is_dir() { out.extend(look(&p).into_iter().filter(|q| std::fs::symlink_metadata(q).is_ok_and(|m| m.is_file()))); }
        if out.len() > IN_A_FOLDER { return None; }
    }
    Some(out)
}

/// Note that the person gave these files to the raptr `to`, a folder as the files in it. Those that are there, by their names.
pub fn hand(home: &Path, to: &str, files: &[String]) -> Vec<String> {
    let _g = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let mut all = read_list(home);
    let mut names = vec![];
    for f in files {
        let Ok(p) = std::fs::canonicalize(f) else { continue };
        let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let some = if p.is_file() { names.push(name); vec![p] } else if p.is_dir() {
            note_folder(&mut all, to, &p, true);
            match in_folder(&p) {
                Some(v) if !v.is_empty() => { names.push(format!("the folder {name} with {} file{}", v.len(), if v.len() == 1 { "" } else { "s" })); v }
                Some(_) => { names.push(format!("the folder {name}, which is empty")); vec![] }
                None => { names.push(format!("the folder {name}, which holds over {IN_A_FOLDER} files: too many to read one by one, so ask for the ones that matter; FileAway can still sort all of them by day, month, year or kind, and ReadFile can search it")); vec![] }
            }
        } else { continue };
        for p in some {
            // As the person knows it: without Windows' long form.
            let path = p.to_string_lossy().trim_start_matches(r"\\?\").to_string();
            let private = all.iter().any(|g| g["path"] == path.as_str() && g["private"] == true);
            all.retain(|g| !(g["path"] == path.as_str() && g["to"] == to));
            let mut one = json!({"path": path, "to": to, "at": crate::jobs::now()});
            if private { one["private"] = json!(true); }
            all.push(one);
        }
    }
    if !names.is_empty() { keep_list(home, all); }
    names
}
/// These were made while the talk stayed on this computer: no AI outside gets to know their names (synapse/gate.py, `made_here`).
pub fn made_in_private(home: &Path, to: &str, names: &[String]) {
    let at: Vec<String> = names.iter().filter(|n| Path::new(n).file_name().is_some_and(|f| f == n.as_str())).map(|n| home.join("given").join("filled").join(n).to_string_lossy().into_owned()).collect();
    if hand(home, to, &at).is_empty() { return; }
    let there: Vec<String> = at.iter().filter_map(|p| std::fs::canonicalize(p).ok()).map(|p| p.to_string_lossy().trim_start_matches(r"\\?\").to_string()).collect();
    let _g = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let mut all = read_list(home);
    for g in all.iter_mut().filter(|g| there.iter().any(|p| g["path"] == p.as_str())) { g["private"] = json!(true); }
    keep_list(home, all);
}
fn keep_list(home: &Path, mut all: Vec<Value>) {
    let from = all.len().saturating_sub(KEPT);
    let _ = std::fs::create_dir_all(home.join("mind"));
    if let Err(e) = crate::kept::write_private(&list(home), Value::from(all.split_off(from)).to_string().as_bytes()) { eprintln!("could not note what was handed over: {e}"); }
}
/// `whole`: it was handed over itself, not only named.
fn note_folder(all: &mut Vec<Value>, to: &str, p: &Path, whole: bool) {
    let path = p.to_string_lossy().trim_start_matches(r"\\?\").to_string();
    let whole = whole || all.iter().any(|g| g["folder"] == path.as_str() && g["to"] == to && g["whole"] == true);
    all.retain(|g| !(g["folder"] == path.as_str() && g["to"] == to));
    all.push(json!({"folder": path, "to": to, "at": crate::jobs::now(), "whole": whole}));
}
/// The folders the person's words name: `~/Bills`, "my Downloads folder", or "my notes folder" when there is one of that name. They may be watched (clock.rs); what lies in
/// them already is not handed over by that.
pub fn name_folders(home: &Path, to: &str, words: &str) { name_folders_of(&crate::needs::home(), home, to, words) }
fn name_folders_of(mine: &Path, home: &Path, to: &str, words: &str) {
    let bare = |w: &str| w.trim_matches(|c: char| "\"'`,;:!?().".contains(c)).to_string();
    let mut found: Vec<PathBuf> = words.split(['"', '\'', '`']).skip(1).step_by(2).map(str::to_string).chain(words.split_whitespace().map(bare))
        .filter_map(|w| Some(match w.strip_prefix("~/") { Some(r) => mine.join(r), None => PathBuf::from(&w) }).filter(|p| p.is_absolute())).collect();
    let said: Vec<String> = words.split_whitespace().map(|w| bare(w).to_lowercase()).collect();
    for name in ["Downloads", "Desktop", "Documents"] { if said.iter().any(|w| *w == name.to_lowercase()) { found.push(mine.join(name)); } }
    // "Save it in my notes folder": one of that name in the home, or in one of the places everybody uses.
    for i in 0..said.len() {
        if !["folder", "folder's", "ordner"].contains(&said[i].as_str()) { continue; }
        for w in [i.checked_sub(1), Some(i + 1)].into_iter().flatten().filter_map(|n| said.get(n)).filter(|w| w.len() > 1 && !w.contains(['/', '\\', '~', '.'])) {
            for d in ["", "Documents", "Desktop"] {
                let Some(p) = std::fs::read_dir(mine.join(d)).into_iter().flatten().flatten().map(|e| e.path()).find(|p| p.file_name().is_some_and(|n| n.to_string_lossy().to_lowercase() == *w)) else { continue };
                if p.is_dir() && may_be_given(mine, &p) { found.push(p); break; }
            }
        }
    }
    // A "/" alone between two words is no folder, and nobody means the whole disk or their whole home by it.
    let whole = mine.canonicalize().unwrap_or_else(|_| mine.to_path_buf());
    let some: Vec<PathBuf> = found.iter().filter_map(|p| p.canonicalize().ok()).filter(|p| p.is_dir() && !whole.starts_with(p)).take(5).collect();
    if some.is_empty() { return; }
    let _g = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let mut all = read_list(home);
    for p in some { note_folder(&mut all, to, &p, false); }
    keep_list(home, all);
}
/// What `words` name of the files and folders the person handed to `from`, by name or place: another raptr that `from` asks
/// may open these too. Never more than `from` was handed itself: these words are an AI's, not the person's.
pub fn pass_on(home: &Path, from: &str, words: &str) -> Vec<String> {
    let bare = |w: &str| w.trim_matches(|c: char| "\"'`,;:!?().".contains(c)).trim_end_matches(['/', '\\']).to_string();
    let said: Vec<String> = words.split_whitespace().map(bare).collect();
    let named = |p: &Path| { let (at, n) = (p.to_string_lossy().into_owned(), p.file_name().unwrap_or_default().to_string_lossy().into_owned());
        !n.is_empty() && (words.contains(&at) || said.contains(&n) || (n.contains(' ') && words.contains(&n)) || said.iter().any(|w| w.strip_prefix("~/").is_some_and(|r| p == crate::needs::home().join(r)))
        || said.iter().any(|w| Path::new(w).is_absolute() && Path::new(w).canonicalize().is_ok_and(|c| c.to_string_lossy().trim_start_matches(r"\\?\") == at))) };
    let all = read_list(home); let mine = || all.iter().rev().filter(|g| g["to"] == from);
    let mut out: Vec<String> = mine().filter(|g| g["whole"] == true).filter_map(|g| g["folder"].as_str()).filter(|f| named(Path::new(f))).map(String::from).collect();
    for f in mine().filter_map(|g| g["path"].as_str()) { if !out.iter().any(|o| Path::new(f).starts_with(o)) && named(Path::new(f)) { out.push(f.into()); } }
    out.truncate(10); out
}
/// A folder the person handed to this raptr or named to it, by its name or its place. The newest first.
pub fn folder(home: &Path, to: &str, name: &str) -> Option<PathBuf> {
    let all = read_list(home);
    let want = name.trim().trim_end_matches(['/', '\\']);
    let place = match want.strip_prefix("~/") { Some(r) => crate::needs::home().join(r), None => PathBuf::from(want) };
    let place = place.is_absolute().then(|| place.canonicalize().ok()).flatten().map(|p| PathBuf::from(p.to_string_lossy().trim_start_matches(r"\\?\")));
    let want = want.to_lowercase();
    all.iter().rev().filter(|g| g["to"] == to).filter_map(|g| g["folder"].as_str()).map(PathBuf::from)
        .find(|p| place.as_ref() == Some(p) || p.file_name().is_some_and(|n| n.to_string_lossy().to_lowercase() == want)).filter(|p| p.is_dir())
}

fn read_list(home: &Path) -> Vec<Value> {
    let mut v: Vec<Value> = std::fs::read(list(home)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    v.retain(|g| g["whole"] == true || g["folder"].as_str().is_none_or(|f| Path::new(f).parent().is_some()));   // "/" named by mistake (before 4.67.0)
    v
}
/// A name as the ear hears it: small letters, one kind of apostrophe, an umlaut written one way (a Mac's disk knows two).
pub fn plain(name: &str) -> String {
    let mut out = String::new();
    for c in name.trim().chars().flat_map(char::to_lowercase) {
        let joined = match c { '\u{308}' => Some(["aeiouy", "äëïöüÿ"]), '\u{301}' => Some(["aeiouyn", "áéíóúýń"]), '\u{300}' => Some(["aeiou", "àèìòù"]), '\u{302}' => Some(["aeiou", "âêîôû"]), '\u{303}' => Some(["ano", "ãñõ"]), '\u{327}' => Some(["c", "ç"]), '\u{30a}' => Some(["a", "å"]), _ => None };
        match joined.and_then(|[from, to]| out.chars().last().and_then(|l| from.chars().position(|f| f == l)).and_then(|n| to.chars().nth(n))) {
            Some(one) => { out.pop(); out.push(one); }
            None => out.push(if matches!(c, '\u{2018}' | '\u{2019}' | '`') { '\'' } else { c }),
        }
    }
    out
}
/// A file this raptr was given, by its name as ReadFile shows it (the second of one name is `bill.pdf (2)`) or its place.
pub fn file(home: &Path, to: &str, said: &str) -> Option<PathBuf> {
    let (mut seen, mut near): (Vec<PathBuf>, Option<PathBuf>) = (vec![], None);
    for g in read_list(home).iter().rev().filter(|g| g["to"] == to) {
        let Some(p) = g["path"].as_str().map(PathBuf::from).filter(|p| !seen.contains(p) && p.is_file()) else { continue };
        let name = p.file_name().unwrap_or_default().to_string_lossy().into_owned();
        let n = 1 + seen.iter().filter(|q| q.file_name() == p.file_name()).count();
        let name = if n == 1 { name } else { format!("{name} ({n})") };
        if said == p.to_string_lossy() || said == name { return Some(p); }
        if near.is_none() && plain(said) == plain(&name) { near = Some(p.clone()); }   // the same name with another apostrophe or umlaut
        seen.push(p);
    }
    near
}
/// How long after the person named a folder it may be searched. One they dropped on the window may be searched any time.
const NAMED: f64 = 15.0 * 60.0;
/// Enough for the bills of some years: a sum needs them all.
const FOUND: usize = 60;
/// How long the PDFs and pictures are read that the Mac's index knows no words of.
const READING: std::time::Duration = std::time::Duration::from_secs(12);
/// What a search found: the best of them, how many there were, how many PDFs and pictures nobody looked into, and
/// whether they are being read now.
#[derive(Debug, PartialEq)]
struct Found { best: Vec<PathBuf>, all: usize, left: usize, on: bool, every: bool }
/// What the Mac's index holds words of.
const KNOWS: &str = "kMDItemTextContent == \"*\"";
/// Whether this folder may be searched: dropped on the window, watched, or named a moment ago (by that raptr's person, or by anybody here).
pub fn may_search(home: &Path, to: Option<&str>, at: &Path) -> bool {
    let path = at.to_string_lossy();
    read_list(home).iter().any(|g| to.is_none_or(|t| g["to"] == t) && g["folder"] == *path && (g["whole"] == true || crate::jobs::now() - g["at"].as_f64().unwrap_or(0.0) < NAMED)) || crate::clock::watches(home, to, &path)
}
/// The PDFs, pictures and recordings in a folder that neither the index nor we know the words of.
pub fn not_read(home: &Path, at: &Path) -> Vec<PathBuf> {
    let known: std::collections::BTreeSet<PathBuf> = indexed(at, KNOWS).into_iter().collect();
    let (_, mut pdfs, pictures, sounds) = walked(at, &["\n".into()]);   // no name and no text of ours holds that, so nothing is a hit
    pdfs.extend(pictures); pdfs.extend(sounds);
    pdfs.retain(|p| !known.contains(p) && crate::read_before::kept(home, p).is_none());
    pdfs
}
fn holds(p: &Path, words: &str, few: &[String]) -> bool {
    let (w, name) = (words.to_lowercase(), p.file_name().unwrap_or_default().to_string_lossy().to_lowercase());
    few.iter().all(|f| w.contains(f.as_str()) || name.contains(f.as_str()))
}
/// Look for words in a folder, also deep inside: by the Mac's own index of what is in the files, by the names of the files and
/// the words of plain texts. The index can be late, and knows no scans: those PDFs are read here, and the pictures and
/// then the recordings too when nothing else holds the words. The best are handed to the raptr, so that it can read them.
fn search(home: &Path, to: &str, name: &str, words: &str) -> Result<Found, String> {
    let at = folder(home, to, name).ok_or("I only search a folder the person dropped on the window or names, like \"in my Documents folder\". Ask them which one.")?;
    if !may_search(home, Some(to), &at) { return Err("The person named this folder a while ago, for something else. Ask them whether you may search it now; when they name it again, you can.".into()); }
    let few: Vec<String> = words.split(|c: char| !c.is_alphanumeric()).filter(|w| w.chars().count() > 1).take(8).map(str::to_lowercase).collect();
    if few.is_empty() { return Err("Say which words to look for.".into()); }
    // The words are letters and figures only, so none of them can end the question and begin another.
    let ask = few.iter().map(|w| format!("(kMDItemTextContent == \"{w}*\"cdw || kMDItemFSName == \"*{w}*\"cd)")).collect::<Vec<_>>().join(" && ");
    let mut all: Vec<PathBuf> = indexed(&at, &ask);
    let (hits, mut pdfs, mut pictures, mut sounds) = walked(&at, &few);
    all.extend(hits);
    let known: std::collections::BTreeSet<PathBuf> = indexed(&at, KNOWS).into_iter().collect();
    for v in [&mut pdfs, &mut pictures, &mut sounds] {
        // What was read before answers at once.
        v.retain(|p| !known.contains(p) && !all.contains(p) && match crate::read_before::kept(home, p) { Some(w) => { if w.is_ok_and(|w| holds(p, &w, &few)) { all.push(p.clone()); } false } None => true });
    }
    let end = std::time::Instant::now() + READING;
    let mut left = 0;
    for v in [pdfs, pictures, sounds] {
        if v.is_empty() || (!all.is_empty() && kind(&v[0]) != Kind::Pdf) { left += v.len(); continue; }
        let (hits, rest) = read_through(home, v, &few, end);
        all.extend(hits); left += rest;
    }
    let mut once = std::collections::BTreeSet::new();
    all.retain(|p| once.insert(p.clone()));
    // Only what truly lies in it: no link that leads out, nothing hidden, no parts of a program.
    // Both sides spelled out in full: Windows has two ways to write one place.
    let root = at.canonicalize().map_err(|e| e.to_string())?;
    all.retain(|p| p.is_file() && p.canonicalize().is_ok_and(|c| c.starts_with(&root)) && p.strip_prefix(&at).is_ok_and(shown));
    let when = |p: &PathBuf| std::fs::metadata(p).and_then(|m| m.modified()).ok();
    // A letter says "we hold 1,940 for you" and never "deposit": the texts of a small folder are read whole before anybody says no.
    let every = all.is_empty() && { all = all_of_it(&at); !all.is_empty() };
    let by_name = |p: &PathBuf| { let n = p.file_name().unwrap_or_default().to_string_lossy().to_lowercase(); few.iter().filter(|w| n.contains(w.as_str())).count() };
    all.sort_by_key(|p| std::cmp::Reverse((by_name(p), when(p))));
    let n = if every { 0 } else { all.len() };
    all.truncate(FOUND);
    // The best comes first in the list of what was handed over, so it goes in last.
    let _ = hand(home, to, &all.iter().rev().map(|p| p.to_string_lossy().into_owned()).collect::<Vec<_>>());
    let on = left > 0 && crate::read_before::go_on(home, &at);
    Ok(Found { best: all, all: n, left, on, every })
}
#[derive(PartialEq)]
enum Kind { Plain, Pdf, Picture, Sound, Other }
fn kind(p: &Path) -> Kind {
    match p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default().as_str() {
        "txt" | "md" | "csv" => Kind::Plain,
        "pdf" => Kind::Pdf,
        "png" | "jpg" | "jpeg" | "heic" | "heif" | "tif" | "tiff" => Kind::Picture,
        "m4a" | "mp3" | "wav" | "aif" | "aiff" | "caf" | "aac" | "flac" | "opus" | "ogg" | "amr" | "mp4" | "m4v" | "mov" | "3gp" | "qta" => Kind::Sound,
        _ => Kind::Other,
    }
}
/// Read these on this Mac, the newest first, four at a time, until the time is over. Those that hold the words, and how many were left.
pub fn read_through(home: &Path, mut v: Vec<PathBuf>, few: &[String], end: std::time::Instant) -> (Vec<PathBuf>, usize) {
    v.sort_by_key(|p| std::fs::metadata(p).and_then(|m| m.modified()).ok());   // taken from the back
    let (n, todo, few) = (v.len(), std::sync::Arc::new(std::sync::Mutex::new(v)), std::sync::Arc::new(few.to_vec()));
    let (tell, hear) = std::sync::mpsc::channel();
    for _ in 0..4 {
        let (home, todo, few, tell) = (home.to_owned(), todo.clone(), few.clone(), tell.clone());
        std::thread::spawn(move || while std::time::Instant::now() < end {
            let Some(p) = todo.lock().unwrap_or_else(|e| e.into_inner()).pop() else { return };
            let small = std::fs::metadata(&p).is_ok_and(|m| m.len() < if kind(&p) == Kind::Sound { 600 } else { 30 } * 1024 * 1024);
            let has = small && crate::read_before::words(&home, &p).is_ok_and(|w| holds(&p, &w, &few));
            if tell.send((p, small, has)).is_err() { return; }
        });
    }
    drop(tell);
    let (mut out, mut done) = (vec![], 0);
    while let Ok((p, looked, has)) = hear.recv_timeout(end.saturating_duration_since(std::time::Instant::now())) { done += usize::from(looked); if has { out.push(p); } }
    (out, n - done)
}
fn shown(inside: &Path) -> bool {
    inside.components().all(|c| { let n = c.as_os_str().to_string_lossy(); !n.starts_with('.') && !["node_modules", "target", "__pycache__", "Library"].contains(&&*n) && ![".app", ".bundle", ".photoslibrary"].iter().any(|e| n.ends_with(e)) })
}
/// The texts of a folder that is small enough to be read whole; none of a larger one.
fn all_of_it(at: &Path) -> Vec<PathBuf> {
    let v: Vec<PathBuf> = walked(at, &[]).0.into_iter().filter(|p| matches!(kind(p), Kind::Plain | Kind::Other) && is_text(p)).collect();
    let much: u64 = v.iter().filter_map(|p| p.metadata().ok()).map(|m| m.len()).sum();
    if v.len() <= FOUND && much <= 40_000 { v } else { vec![] }
}
fn is_text(p: &Path) -> bool {
    let mut b = [0u8; 1024];
    std::fs::File::open(p).and_then(|mut f| std::io::Read::read(&mut f, &mut b)).is_ok_and(|n| !b[..n].contains(&0))
}
/// What the Mac's own index knows. Nothing where there is none.
fn indexed(at: &Path, ask: &str) -> Vec<PathBuf> {
    if !cfg!(target_os = "macos") { return vec![]; }
    let mut c = std::process::Command::new("/usr/bin/mdfind");
    c.arg("-onlyin").arg(at).arg(ask);
    let out = crate::procs::run_within(&mut c, std::time::Duration::from_secs(10)).filter(|o| o.status.success());
    out.map_or(vec![], |o| String::from_utf8_lossy(&o.stdout).lines().take(20_000).map(PathBuf::from).collect())
}
/// The files whose name or plain text holds the words, and the PDFs, pictures and recordings that do not say so by their name.
fn walked(at: &Path, few: &[String]) -> (Vec<PathBuf>, Vec<PathBuf>, Vec<PathBuf>, Vec<PathBuf>) {
    let (mut pdfs, mut pictures, mut sounds) = (vec![], vec![], vec![]);
    let (mut out, mut dirs, mut left, end) = (vec![], vec![(at.to_owned(), 0)], 20_000usize, std::time::Instant::now() + std::time::Duration::from_secs(6));
    while let Some((d, deep)) = dirs.pop() {
        for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
            if left == 0 || std::time::Instant::now() > end { return (out, pdfs, pictures, sounds); }
            left -= 1;
            let (p, Ok(is)) = (e.path(), e.file_type()) else { continue };
            if !shown(Path::new(&e.file_name())) { continue; }
            if is.is_dir() { if deep < 12 { dirs.push((p, deep + 1)); } continue; }
            if !is.is_file() { continue; }
            let mut has = e.file_name().to_string_lossy().to_lowercase();
            // A program, a web page, a list of settings: whatever is text, by what is in it and not by its ending.
            let plain = matches!(kind(&p), Kind::Plain | Kind::Other) && e.metadata().is_ok_and(|m| m.len() < 300_000) && is_text(&p);
            if plain { has += &std::fs::read(&p).map(|b| String::from_utf8_lossy(&b).to_lowercase()).unwrap_or_default(); }
            if few.iter().all(|w| has.contains(w.as_str())) { out.push(p); } else { match kind(&p) { Kind::Pdf => pdfs.push(p), Kind::Picture => pictures.push(p), Kind::Sound => sounds.push(p), _ => {} } }
        }
    }
    (out, pdfs, pictures, sounds)
}
/// `openrappter --find-in <folder> <words>`: for the ReadFile ability.
pub fn find_cli(home: &Path, args: &[String]) -> Option<i32> {
    let i = args.iter().position(|a| a == "--find-in")?;
    let (to, _) = crate::play::who_here(home);
    let word = |n: usize| args.get(i + n).map_or("", String::as_str);
    let (v, code) = match search(home, &to, word(1), word(2)) {
        Ok(f) => (json!({"found": f.all, "not_looked_into": f.left, "reading_on": f.on, "every": f.every, "files": f.best.iter().map(|p| p.to_string_lossy()).collect::<Vec<_>>()}), 0),
        Err(e) => (json!({"error": e}), 1),
    };
    println!("{v}");
    Some(code)
}

/// Whether anybody of the herd was given that file.
pub fn was_given(home: &Path, p: &Path) -> bool { let p = p.to_string_lossy(); read_list(home).iter().any(|g| g["path"] == *p) }
/// The folder the person gave this raptr in which that lies or would lie; the widest one.
pub fn folder_of(home: &Path, to: &str, p: &Path) -> Option<PathBuf> {
    read_list(home).iter().filter(|g| g["to"] == to).filter_map(|g| g["folder"].as_str()).map(PathBuf::from).filter(|d| p.starts_with(d) && p != d).min_by_key(|d| d.components().count())
}
/// Where a changed file may take the place of theirs: in the folder they gave, or, for a file they dropped by itself, right where it lies.
pub fn own_place(home: &Path, to: &str, p: &Path) -> Option<PathBuf> {
    let kept = |p: &Path| p.starts_with(home) || home.canonicalize().is_ok_and(|h| p.starts_with(h));
    folder_of(home, to, p).or_else(|| { let s = p.to_string_lossy(); if kept(p) || !read_list(home).iter().any(|g| g["to"] == to && g["path"] == *s) { return None; } p.parent().map(Path::to_owned) })
}
/// Whose it is: the raptr it was handed to, or that made it.
pub fn whose(home: &Path, p: &Path) -> Option<String> { let p = p.to_string_lossy(); read_list(home).iter().rev().find(|g| g["path"] == *p).and_then(|g| g["to"].as_str().map(String::from)) }
/// The folders this raptr knows from the person, the newest first: one handed over whole, or where a file they gave lies.
pub fn places(home: &Path, to: &str) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = vec![];
    for g in read_list(home).iter().rev().filter(|g| g["to"] == to) {
        let d = match (g["folder"].as_str().filter(|_| g["whole"] == true), g["path"].as_str()) { (Some(f), _) => Some(PathBuf::from(f)), (None, Some(p)) => folder_of(home, to, Path::new(p)).or_else(|| Path::new(p).parent().map(Path::to_owned)), _ => None };
        if let Some(d) = d { if !out.contains(&d) { out.push(d); } }
    }
    out
}
/// It lies elsewhere now, and is still theirs to read.
pub fn moved(home: &Path, from: &Path, now: &Path) {
    let _g = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let (from, now) = (from.to_string_lossy(), now.to_string_lossy());
    let mut all = read_list(home);
    for g in all.iter_mut().filter(|g| g["path"] == *from) { g["path"] = json!(now); }
    keep_list(home, all);
}

/// A file or folder of the person's own that may be given by its name: in their home, nothing hidden, not the Library, not the
/// whole home nor one of the big folders everything lands in. Where a link leads counts, not where it lies.
pub fn may_be_given(home: &Path, p: &Path) -> bool {
    p.canonicalize().ok().zip(home.canonicalize().ok()).is_some_and(|(p, h)| p.strip_prefix(&h).is_ok_and(|r| {
        let parts: Vec<String> = r.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect();
        const BIG: [&str; 9] = ["Downloads", "Desktop", "Documents", "Pictures", "Movies", "Music", "Library", "Applications", "Public"];
        !parts.is_empty() && !parts.iter().any(|p| p.starts_with('.')) && parts[0] != "Library" && !(parts.len() == 1 && BIG.contains(&parts[0].as_str()))
    }))
}
/// The files that words name by their path: `~/Downloads/quote.pdf`, `/Users/me/a.txt`, or in quotes when it has spaces.
/// A folder of the person's own too, `~/shop` or `shop/`, as if it had been dropped here. Not the whole home and not the
/// big ones everything lands in: who says ~/Downloads means something in it.
pub fn named(words: &str) -> Vec<String> { named_in(&crate::needs::home(), words) }
fn named_in(home: &Path, words: &str) -> Vec<String> {
    let whole = |w: &str| -> Option<String> {
        let p = match w.strip_prefix("~/") { Some(r) => home.join(r), None if w.len() > 1 && w.ends_with('/') && !w.starts_with(['/', '.']) => home.join(w), None => PathBuf::from(w) };
        let own = |p: &Path| p.is_dir() && may_be_given(home, p);
        (p.is_absolute() && (p.is_file() || own(&p))).then(|| p.to_string_lossy().trim_end_matches('/').to_string())
    };
    let quoted = words.split(['"', '\'', '`']).skip(1).step_by(2).map(str::to_string);
    let plain = words.split_whitespace().map(|w| w.trim_matches(|c: char| "\"'`,;:!?()".contains(c)).to_string());
    let mut out: Vec<String> = vec![];
    let all: Vec<String> = quoted.chain(plain).collect();
    // Without the dot of the sentence first: Windows finds a folder with it as well.
    for w in &all { if let Some(p) = whole(w.trim_end_matches('.')).or_else(|| whole(w)) { if !out.contains(&p) { out.push(p); } } }
    // "Read inbox/acme.txt": a file by its way from the home folder. Never what hides behind a dot, nor the Library.
    for w in all.iter().map(|w| w.trim_end_matches('.')).filter(|w| w.contains('/') && !w.starts_with(['/', '~']) && !w.contains(['\\', ':'])) {
        if w.split('/').any(|p| p.is_empty() || p.starts_with('.')) || w.starts_with("Library/") { continue; }
        let there = home.join(w).to_string_lossy().into_owned();
        if home.join(w).is_file() && may_be_given(home, &home.join(w)) && !out.contains(&there) && !out.iter().any(|d| Path::new(&there).starts_with(d)) { out.push(there); }
    }
    // "Take it off my errands.txt": named outright, in a short word of their own, and there is one of that name where people put things.
    if words.chars().count() <= 300 && !words.trim().contains('\n') {
        for w in all.iter().map(|w| w.trim_end_matches('.')).filter(|w| !w.starts_with('.') && !w.contains(['/', '\\', ':', '@']) && w.rsplit_once('.').is_some_and(|(s, e)| !s.is_empty() && (1..=5).contains(&e.len()))) {
            let there: Vec<PathBuf> = ["", "Desktop", "Documents", "Downloads"].iter().map(|d| home.join(d).join(w)).filter(|p| p.is_file() && may_be_given(home, p)).collect();
            if let [p] = &there[..] { let p = p.to_string_lossy().into_owned(); if !out.contains(&p) { out.push(p); } }
        }
    }
    // "Check update.md against research/": a file they name lies beside that folder, or in it.
    let dirs: Vec<PathBuf> = out.iter().map(PathBuf::from).filter(|p| p.is_dir()).collect();
    for w in all.iter().map(|w| w.trim_end_matches('.')).filter(|w| !w.starts_with(['.', '/', '~']) && !w.contains("..") && !w.contains('\\') && w.rsplit_once('.').is_some_and(|(s, e)| !s.is_empty() && (1..=5).contains(&e.len()))) {
        let Some(p) = dirs.iter().flat_map(|d| [d.parent().map(|u| u.join(w)), Some(d.join(w))]).flatten().find(|p| p.is_file()) else { continue };
        let there = p.to_string_lossy().into_owned();
        if !out.contains(&there) && !dirs.iter().any(|d| p.starts_with(d)) { out.push(there); }
    }
    out.truncate(10);
    for p in loose(home, words) { if !out.contains(&p) { out.push(p); } }
    out
}
/// "Move all four txt files in my home folder into old-notes": those files are named, by their kind and the place they lie loose
/// in, and only those. Never the place itself, nor what lies deeper; and when there are very many, they are asked for instead.
fn loose(home: &Path, words: &str) -> Vec<String> {
    const KINDS: [&str; 15] = ["txt", "md", "csv", "tsv", "rtf", "pdf", "doc", "docx", "xlsx", "pptx", "jpg", "jpeg", "png", "heic", "json"];
    if words.chars().count() > 300 || words.trim().contains('\n') { return vec![]; }
    let said: Vec<String> = words.to_lowercase().split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).map(str::to_string).collect();
    let kinds: Vec<&str> = KINDS.into_iter().filter(|k| said.windows(2).any(|w| w[0] == *k && w[1].starts_with("file")) || said.iter().any(|w| w.strip_suffix('s') == Some(k))).collect();
    let place = if said.windows(2).any(|w| w[0] == "home" && ["folder", "directory"].contains(&w[1].as_str())) { "" } else {
        match ["Desktop", "Documents", "Downloads"].into_iter().find(|d| said.iter().any(|w| *w == d.to_lowercase())) { Some(d) => d, None => return vec![] }
    };
    if kinds.is_empty() { return vec![]; }
    let mut there: Vec<PathBuf> = std::fs::read_dir(home.join(place)).into_iter().flatten().flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_file())).map(|e| e.path())
        .filter(|p| !p.file_name().is_some_and(|n| n.to_string_lossy().starts_with('.')) && p.extension().is_some_and(|e| kinds.contains(&e.to_string_lossy().to_lowercase().as_str()))).collect();
    there.sort(); if there.len() > 40 { return vec![]; }
    there.iter().map(|p| p.to_string_lossy().into_owned()).collect()
}

/// What it is told with the question, so that it looks before it speaks.
pub fn note(names: &[String]) -> String { format!("the person handed you with this: {}. Read it with ReadFile before you say what is in it", names.join("; ").replace(['(', ')'], "")) }

/// Something pasted or dropped that has no file of its own: kept, and its path.
pub fn keep(home: &Path, name: &str, b64: &str) -> Option<String> {
    if b64.len() > MOST / 3 * 4 + 4 { return None; }
    let bytes = crate::ui_page::b64_decode(b64).filter(|b| !b.is_empty())?;
    let clean: String = name.rsplit(['/', '\\']).next().unwrap_or("").chars().filter(|c| c.is_alphanumeric() || " ._-".contains(*c)).collect();
    // A long name is cut, but keeps its ending: a mail is called by its whole subject, and the ending says that it is one.
    let clean = match clean.rsplit_once('.') {
        Some((stem, end)) if !stem.is_empty() && (1..=8).contains(&end.chars().count()) => format!("{}.{end}", stem.chars().take(80).collect::<String>().trim_end()),
        _ => clean.chars().take(80).collect(),
    };
    let clean = clean.trim_matches([' ', '.']).to_string();
    let clean = if clean.is_empty() { "pasted".into() } else { clean };
    let dir = home.join("given").join(&crate::premium::sha256_hex(&bytes)[..12]);
    std::fs::create_dir_all(&dir).ok()?;
    let to = dir.join(clean);
    crate::kept::write_private(&to, &bytes).ok()?;
    Some(to.to_string_lossy().into_owned())
}

/// The Mac loads its reader for pictures once for each new version of a program, which takes up to half a minute. That is
/// done a while after the first start of a version, in a program of its own, so nobody waits for it with a photo in hand.
#[cfg(target_os = "macos")]
pub fn warm(home: PathBuf) {
    let mark = home.join("given").join(".eyes");
    if !crate::no_ui::allowed() || std::fs::read_to_string(&mark).is_ok_and(|v| v == env!("CARGO_PKG_VERSION")) { return; }
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(90));
        let Some(up) = mark.parent().filter(|d| std::fs::create_dir_all(d).is_ok()) else { return };
        let picture = up.join(".eyes.jpg");
        let Ok(me) = std::env::current_exe() else { return };
        if std::fs::write(&picture, include_bytes!("../assets/welcome.jpg")).is_err() { return; }
        let mut c = std::process::Command::new("/usr/bin/nice");
        c.arg(me).arg("--words-in").arg(&picture);
        if crate::procs::run_within(&mut c, std::time::Duration::from_secs(300)).is_some_and(|o| o.status.success()) { let _ = std::fs::write(&mark, env!("CARGO_PKG_VERSION")); }
        let _ = std::fs::remove_file(&picture);
    });
}

/// `openrappter --words-in <file>`: the words in a PDF, a picture or a recording. 0 with the words, else 1 with why not.
/// `openrappter --picture-in <file> <copy.jpg> [whole] [page=2]`: a small copy of a picture, or one in its own size, with nothing in it but the picture; or that page of a PDF, drawn.
/// `openrappter --overview <sheet.jpg>`: up to twelve pictures on one sheet, [[path, name], ...] on the input.
/// `openrappter --alike`: which of the photos on the input (a JSON list of paths) are blurred, and which look alike, the best of each first.
/// `openrappter --pdf-unseen <file> [copy.pdf [black]]`: what goes along with a PDF unseen, as JSON, and a copy without it, in which
/// the words on the input (a JSON list) are blacked out.
pub fn cli(args: &[String]) -> Option<i32> {
    if let Some(i) = args.iter().position(|a| a == "--picture-in") {
        return Some(match (args.get(i + 1), args.get(i + 2)) { (Some(from), Some(to)) if crate::senses::picture_in(Path::new(from), Path::new(to), args[i + 3..].iter().any(|w| w == "whole"), args[i + 3..].iter().find_map(|w| w.strip_prefix("page=")?.parse().ok()).unwrap_or(0)) => 0, _ => 1 });
    }
    if let Some(i) = args.iter().position(|a| a == "--overview") {
        let mut which = String::new();
        let _ = std::io::Read::read_to_string(&mut std::io::Read::take(std::io::stdin(), 1 << 20), &mut which);
        return Some(i32::from(!args.get(i + 1).is_some_and(|to| crate::senses::overview(&which, Path::new(to)))));
    }
    if args.iter().any(|a| a == "--alike") {
        let mut which = String::new();
        let _ = std::io::Read::read_to_string(&mut std::io::Read::take(std::io::stdin(), 1 << 20), &mut which);
        let told = crate::senses::alike(&which);
        println!("{}", told.as_deref().unwrap_or("{}"));
        return Some(i32::from(told.is_none()));
    }
    if let Some(i) = args.iter().position(|a| a == "--pdf-unseen") {
        // The words to black out come on the input: a list of programs that run would show them to everybody on this computer.
        let mut black = String::new();
        if args.get(i + 3).is_some_and(|a| a == "black") { let _ = std::io::Read::read_to_string(&mut std::io::Read::take(std::io::stdin(), 1 << 20), &mut black); }
        let told = args.get(i + 1).and_then(|f| crate::senses::pdf_unseen(Path::new(f), args.get(i + 2).map(Path::new), (!black.is_empty()).then_some(&black)));
        return Some(match told { Some(t) => { println!("{t}"); 0 } None => 1 });
    }
    let i = args.iter().position(|a| a == "--words-in")?;
    let r = args.get(i + 1).ok_or_else(|| "Which file?".to_string()).and_then(|f| crate::read_before::words(&crate::record::default_home(), Path::new(f)));
    let (words, code) = match r { Ok(w) => (w, 0), Err(e) => (e, 1) };
    println!("{words}");
    Some(code)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_file_is_found_with_another_apostrophe_or_umlaut() {
        let home = std::env::temp_dir().join(format!("rappter-plain-{}", std::process::id()));
        std::fs::create_dir_all(home.join("mind")).unwrap();
        let at = home.join("Grandma\u{2019}s Fru\u{308}hstu\u{308}ck.pdf"); std::fs::write(&at, "x").unwrap();
        hand(&home, "me", &[at.to_string_lossy().into_owned()]);
        for said in ["Grandma's Frühstück.pdf", "grandma\u{2019}s fru\u{308}hstück.pdf"] { assert!(file(&home, "me", said).is_some_and(|p| p.is_file()), "{said}"); }
        assert!(file(&home, "me", "Grandmas Frühstück.pdf").is_none() && file(&home, "you", "Grandma's Frühstück.pdf").is_none());
        let _ = std::fs::remove_dir_all(&home);
    }
    #[test]
    fn only_what_was_handed_over_is_on_the_list_and_each_raptr_has_its_own() {
        let h = std::env::temp_dir().join(format!("given-{}", std::process::id())); let _ = std::fs::remove_dir_all(&h);
        std::fs::create_dir_all(&h).unwrap();
        let f = h.join("roof quote.txt"); std::fs::write(&f, "12,400").unwrap();
        let s = f.to_string_lossy().into_owned();
        assert_eq!(hand(&h, "a", &[s.clone(), h.join("none.txt").to_string_lossy().into()]), ["roof quote.txt"]);
        for to in ["a", "b"] { hand(&h, to, std::slice::from_ref(&s)); }
        let v: Vec<Value> = serde_json::from_slice(&std::fs::read(list(&h)).unwrap()).unwrap();
        assert_eq!(v.iter().map(|g| g["to"].as_str().unwrap()).collect::<Vec<_>>(), ["a", "b"], "each once");
        assert_eq!(named(&format!("what is in \"{s}\"?")), std::slice::from_ref(&s));
        // A folder: what lies in it and right inside it, nothing hidden, no link out of it; not one with a whole life in it.
        let d = h.join("bills"); std::fs::create_dir_all(d.join("2026/deep")).unwrap();
        for f in ["b.txt", "a.txt", ".hidden", "2026/c.txt", "2026/deep/d.txt"] { std::fs::write(d.join(f), "1").unwrap(); }
        #[cfg(unix)] std::os::unix::fs::symlink(&f, d.join("link.txt")).unwrap();
        assert_eq!(hand(&h, "c", &[d.to_string_lossy().into()]), ["the folder bills with 3 files"]);
        let v: Vec<Value> = serde_json::from_slice(&std::fs::read(list(&h)).unwrap()).unwrap();
        assert_eq!(v.iter().filter(|g| g["to"] == "c").filter_map(|g| Path::new(g["path"].as_str()?).file_name()?.to_str()).collect::<Vec<_>>(), ["c.txt", "a.txt", "b.txt"]);
        // Asked by the one it was given to, another may open it, when the words name it; nothing that the asker was not given.
        for w in ["Run the tests in bills/ please", &format!("Look at {}.", d.display())] { assert_eq!(pass_on(&h, "c", w).len(), 1, "{w}"); }
        assert_eq!(pass_on(&h, "a", "What does \"roof quote.txt\" say?").len(), 1); assert_eq!(pass_on(&h, "c", "Only a.txt, please."), pass_on(&h, "c", "a.txt")); assert_eq!(pass_on(&h, "c", "a.txt").len(), 1);
        assert!(pass_on(&h, "a", "Look at bills/").is_empty() && pass_on(&h, "c", "Look at all the billses and at roof quote.txt").is_empty());
        // It may be watched, by the raptr it was given to; one that was only named holds nothing out.
        assert!(folder(&h, "c", "Bills").is_some() && folder(&h, "c", &d.to_string_lossy()).is_some() && folder(&h, "a", "bills").is_none() && folder(&h, "c", "2026").is_none());
        let n = h.join("letters"); std::fs::create_dir_all(&n).unwrap(); std::fs::write(n.join("private.txt"), "1").unwrap();
        name_folders(&h, "c", &format!("when a letter lands in {}, tell me", n.display()));
        std::fs::create_dir_all(h.join("person/Downloads")).unwrap();
        name_folders_of(&h.join("person"), &h, "c", "Also watch my downloads folder, for invoices.");
        for w in ["Fix calc.py / test_calc.py, please", "What is in / ?", "Look in ~/ for it"] { name_folders_of(&h.join("person"), &h, "c", w); }
        assert!(!read_list(&h).iter().any(|g| g["to"] == "c" && (g["folder"] == "/" || g["folder"].as_str().is_some_and(|f| f.ends_with("person")))), "the whole disk was not named");
        for d in ["Notes", "Documents/Kids", "Library/Mail", ".ssh", "music box"] { std::fs::create_dir_all(h.join("person").join(d)).unwrap(); }
        name_folders_of(&h.join("person"), &h, "c", "Please save this in my notes folder, and that in the folder Kids. My mail folder, my .ssh folder and the box folder stay out.");
        assert!(folder(&h, "c", "notes").is_some_and(|p| p.ends_with("person/Notes")) && folder(&h, "c", "kids").is_some() && ["mail", ".ssh", "Library", "music box"].iter().all(|n| folder(&h, "c", n).is_none()));
        assert!(folder(&h, "c", "Downloads").is_some_and(|p| p.ends_with("person/Downloads")) && folder(&h, "a", "Downloads").is_none() && folder(&h, "c", "Desktop").is_none());
        assert!(folder(&h, "c", "letters").is_some() && !std::fs::read_to_string(list(&h)).unwrap().contains("private.txt"));
        let many = h.join("many"); std::fs::create_dir_all(&many).unwrap();
        for i in 0..=IN_A_FOLDER { std::fs::write(many.join(i.to_string()), "1").unwrap(); }
        assert!(hand(&h, "d", &[many.to_string_lossy().into()])[0].contains("too many to read") && !std::fs::read_to_string(list(&h)).unwrap().contains("/many/"));
        // Searched by words, deep inside too: only a folder that was handed over, or named a moment ago; nothing hidden, no link out.
        let found = |to: &str, name: &str, words: &str| search(&h, to, name, words).map(|Found { best: v, all: n, .. }| (v.iter().map(|p| p.file_name().unwrap().to_string_lossy().into_owned()).collect::<Vec<_>>(), n));
        std::fs::write(d.join("2026/deep/Lease.txt"), "Rent 1450 a month").unwrap(); std::fs::write(d.join(".lease.txt"), "rent").unwrap();
        #[cfg(unix)] std::os::unix::fs::symlink(&n, d.join("lease")).unwrap();
        assert_eq!(found("c", "bills", "lease, 1450"), Ok((vec!["Lease.txt".to_string()], 1)));
        assert!(read_list(&h).iter().any(|g| g["to"] == "c" && g["path"].as_str().is_some_and(|p| p.ends_with("Lease.txt"))), "now it may be read");
        // Nobody's words, but a small folder: all its texts come, and it is said that none of them holds the words.
        let whole = search(&h, "c", "bills", "lease refund").unwrap(); assert!(whole.every && whole.all == 0 && whole.best.iter().any(|p| p.ends_with("2026/deep/Lease.txt")), "{whole:?}");
        std::fs::write(d.join("long.txt"), "word ".repeat(9000)).unwrap(); assert_eq!(found("c", "bills", "lease refund"), Ok((vec![], 0)), "not of a large one"); std::fs::remove_file(d.join("long.txt")).unwrap();
        // A program is text too; what is not text is not read for it.
        std::fs::write(d.join("2026/sum.py"), "def lease_total(xs):\n    return sum(xs)\n").unwrap(); std::fs::write(d.join("2026/sum.bin"), b"def lease_total\0").unwrap();
        assert_eq!(found("c", "bills", "def total"), Ok((vec!["sum.py".to_string()], 1)));
        std::fs::remove_file(d.join("2026/sum.py")).unwrap();
        assert!(found("a", "bills", "lease").unwrap_err().contains("only search a folder") && found("c", "bills", "\" || *").unwrap_err().contains("which words"));
        assert_eq!(found("c", "letters", "private").unwrap().1, 1);
        let later: Vec<Value> = read_list(&h).into_iter().map(|mut g| { g["at"] = json!(1.0); g }).collect(); keep_list(&h, later);
        assert!(found("c", "letters", "private").unwrap_err().contains("a while ago") && found("c", "bills", "lease").is_ok());
        assert!(named("what is in quote.txt or /not/there.pdf?").is_empty());
        // A folder by its path is as good as dropped; the whole home, a hidden one and where everything lands are not.
        let mine = std::env::temp_dir().join(format!("orp-mine-{}", std::process::id()));
        for d in ["shop/tests", "Downloads", ".ssh", "Documents/Tax"] { std::fs::create_dir_all(mine.join(d)).unwrap(); }
        let at = |d: &str| mine.join(d).to_string_lossy().into_owned();
        assert_eq!(named_in(&mine, "run the tests in shop/ and look at ~/Documents/Tax."), [at("shop"), at("Documents/Tax")]);
        std::fs::write(mine.join("update.md"), "x").unwrap(); std::fs::write(mine.join("shop/till.md"), "x").unwrap(); std::fs::write(mine.join(".ssh/key.txt"), "x").unwrap();
        assert_eq!(named_in(&mine, "Check update.md and till.md against shop/ tonight."), [at("shop"), at("update.md")], "one beside it, and the other came with the folder");
        assert_eq!(named_in(&mine, "Check update.md, please."), [at("update.md")], "named outright");
        std::fs::write(mine.join("Downloads/update.md"), "y").unwrap(); assert!(named_in(&mine, "Check update.md, please.").is_empty(), "two of that name: it asks which"); std::fs::remove_file(mine.join("Downloads/update.md")).unwrap();
        assert!(named_in(&mine, "Hi all,\nplease check update.md today.").is_empty() && named_in(&mine, "mail update.md@example.com").is_empty(), "words from somewhere else name nothing");
        assert!(named_in(&mine, "see shop/ and .ssh/key.txt or ../x.md").len() == 1);
        // A kind of loose files in one place: those, right there, and nothing for a word that only sounds like it.
        for n in ["l1.rtf", "l2.RTF", ".l3.rtf", "l4.pptx", "shop/l5.rtf", "Downloads/l6.rtf"] { std::fs::write(mine.join(n), "x").unwrap(); }
        let ends = |w: &str| named_in(&mine, w).iter().map(|p| Path::new(p).strip_prefix(&mine).unwrap().to_string_lossy().replace('\\', "/")).collect::<Vec<_>>();
        assert_eq!(ends("Could you move all the rtf files in my home folder into old-notes?"), ["l1.rtf", "l2.RTF"]);
        assert_eq!(ends("put the RTFs from my downloads away"), ["Downloads/l6.rtf"]);
        for w in ["is my home folder full?", "write an rtf about my home folder", "sort the rtf files", "the files in my home folder"] { assert!(ends(w).is_empty(), "{w}"); }
        std::fs::create_dir_all(mine.join("inbox")).unwrap(); std::fs::write(mine.join("inbox/acme.txt"), "a").unwrap(); std::fs::create_dir_all(mine.join(".hid")).unwrap(); std::fs::write(mine.join(".hid/k.txt"), "a").unwrap();
        assert_eq!(named_in(&mine, "Read inbox/acme.txt, inbox/none.txt, .hid/k.txt and inbox/../.hid/k.txt now, and/or 3/4."), [at("inbox/acme.txt")]);
        #[cfg(unix)] { std::os::unix::fs::symlink(mine.join(".hid"), mine.join("inbox/way")).unwrap(); assert!(named_in(&mine, "read inbox/way/k.txt").is_empty(), "a link does not lead behind the dot"); }
        assert!(named_in(&mine, "watch ~/Downloads, ~/.ssh, ~/ and/or shop, or Downloads/").is_empty(), "{:?}", named_in(&mine, "watch ~/Downloads, ~/.ssh, ~/ and/or shop, or Downloads/"));
        let _ = std::fs::remove_dir_all(&mine);
        let kept = keep(&h, "../../../x: my shot.png", "aGk=").unwrap();
        assert!(kept.ends_with("x my shot.png") && Path::new(&kept).starts_with(h.join("given")) && std::fs::read(&kept).unwrap() == b"hi", "{kept}");
        let long = keep(&h, &format!("{} payment.eml", "Re: your overdue account needs your attention today ".repeat(4)), "aGk=").unwrap();
        assert!(long.ends_with(".eml") && Path::new(&long).file_name().unwrap().len() < 90, "{long}");
        assert!(keep(&h, "x", "").is_none() && keep(&h, "x", "no!").is_none() && keep(&h, "", "aGk=").unwrap().ends_with("pasted"));
        assert!(note(&["a (1).pdf".into()]).contains("a 1.pdf"));
        let _ = std::fs::remove_dir_all(&h);
    }
}
