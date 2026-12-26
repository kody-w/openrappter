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
/// A whole folder sorted by one rule: as many as a long trip has photos.
const WHOLE: usize = 1000;
const KEPT: usize = 200;
static ONE: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[derive(Serialize, Deserialize, Clone, Debug)]
struct Move { from: String, to: String, #[serde(default)] size: u64, #[serde(default)] done: bool }
/// One of some photos that look alike: where it would go, and whether it goes. The person says which of them stay.
#[derive(Serialize, Deserialize, Clone, Debug)]
struct One { mv: Move, goes: bool }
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
    /// The rule a whole folder was sorted by.
    #[serde(default)] by: String,
    /// Photos that look alike, the best of each first: `moves` are those of them that go.
    #[serde(default, skip_serializing_if = "Vec::is_empty")] alike: Vec<Vec<One>>,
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
        // A file they gave or named by itself may go into a folder right beside it.
        let mine = crate::given::own_place(home, to, &from).ok_or(format!("{old} came without its folder, so I can't move it. Ask the person to drop the folder it lies in on the window."))?;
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
        if !within(&into, &base) || !no_link(&base, &into) || crate::needs::home().canonicalize().is_ok_and(|h| into.strip_prefix(&h).is_ok_and(|r| r.components().next().is_some_and(|c| c.as_os_str().eq_ignore_ascii_case("Library")))) { return Err("That leads out of the folder the person gave.".into()); }
        let at = into.join(&name);
        if at == from { continue; }
        moves.push(Move { from: from.to_string_lossy().into(), to: free(&at, &moves).to_string_lossy().into(), size: std::fs::metadata(&from).map(|m| m.len()).unwrap_or(0), done: false });
    }
    asked(home, to, job, moves, "")
}
/// A file an ability made (`given/filled`) takes the place of the person's own: theirs is kept here as `<name> before`
/// (`given/before`), not in their folder, where a second file of nearly that name is in the way of whatever reads all of them.
/// Two moves for each, so the window shows both and one press puts all back.
fn swap(home: &Path, to: &str, job: &str, pairs: &[Value]) -> Result<Filing, String> {
    let mut moves: Vec<Move> = vec![];
    let keep = kept_in(home).join(((crate::jobs::now() * 1000.0) as u64).to_string());
    for w in pairs.iter().take(20) {
        let (made, theirs) = (w["made"].as_str().unwrap_or(""), w["file"].as_str().unwrap_or(""));
        let new = home.join("given").join("filled").join(plain(made).unwrap_or_default());
        if !new.is_file() || !made_here(home, &new) { return Err(format!("{made} was not made here.")); }
        // Changed once more before they said yes: it is still about the same file of theirs.
        let once_more = |p: &Path| all(home).into_iter().filter(|f| f.by == "swap" && f.state == "asked" && f.to == to).flat_map(|f| f.moves).find(|m| Path::new(&m.from).file_name() == p.file_name() && made_here(home, Path::new(&m.from))).map(|m| PathBuf::from(m.to));
        let old = crate::given::file(home, to, theirs).or_else(|| Some(home.join("given").join("filled").join(plain(theirs)?)).filter(|p| p.is_file())).and_then(|p| if made_here(home, &p) { once_more(&p) } else { Some(p) }).ok_or(format!("{theirs} is not among the files the person gave you."))?;
        let name = old.file_name().unwrap_or_default().to_string_lossy().into_owned();
        let base = crate::given::own_place(home, to, &old).ok_or(format!("{name} came without its folder, so mine can't take its place. It stands under your answer; the person can drop the folder it lies in on the window."))?;
        if !no_link(&base, old.parent().unwrap_or(&base)) { return Err("That leads out of the folder the person gave.".into()); }
        if moves.iter().any(|m| Path::new(&m.from) == old) { continue; }
        let ext = old.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
        let aside = free(&keep.join(format!("{} before{ext}", old.file_stem().unwrap_or_default().to_string_lossy())), &moves);
        let size = |p: &Path| std::fs::metadata(p).map(|m| m.len()).unwrap_or(0);
        moves.push(Move { from: old.to_string_lossy().into(), to: aside.to_string_lossy().into(), size: size(&old), done: false });
        moves.push(Move { from: new.to_string_lossy().into(), to: old.to_string_lossy().into(), size: size(&new), done: false });
    }
    asked(home, to, job, moves, "swap")
}
/// What is different, line by line, to look at before the yes: `-` theirs, `+` the new one, `…` where lines are the same.
/// Texts only; of a Word or Excel file the answer says it.
fn differs(old: &Path, new: &Path) -> Vec<(char, String)> {
    let read = |p: &Path| std::fs::metadata(p).ok().filter(|m| m.len() < 300_000).and_then(|_| std::fs::read_to_string(p).ok()).filter(|t| !t.contains('\0'));
    let (Some(a), Some(b)) = (read(old), read(new)) else { return vec![] };
    let (a, b): (Vec<&str>, Vec<&str>) = (a.lines().collect(), b.lines().collect());
    let head = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    let tail = a[head..].iter().rev().zip(b[head..].iter().rev()).take_while(|(x, y)| x == y).count();
    let (x, y) = (&a[head..a.len() - tail], &b[head..b.len() - tail]);
    if x.len() * y.len() > 4_000_000 { return vec![]; }
    let w = y.len() + 1; let mut same = vec![0u32; (x.len() + 1) * w];
    for i in (0..x.len()).rev() { for j in (0..y.len()).rev() { same[i * w + j] = if x[i] == y[j] { same[(i + 1) * w + j + 1] + 1 } else { same[(i + 1) * w + j].max(same[i * w + j + 1]) }; } }
    let (mut i, mut j, mut out): (usize, usize, Vec<(char, String)>) = (0, 0, vec![]);
    let line = |t: &str| t.trim_end().chars().take(300).collect::<String>();
    while i < x.len() || j < y.len() {
        if i < x.len() && j < y.len() && x[i] == y[j] { if out.last().is_some_and(|l| l.0 != '\u{2026}') { out.push(('\u{2026}', String::new())); } i += 1; j += 1; }
        else if i < x.len() && (j == y.len() || same[(i + 1) * w + j] >= same[i * w + j + 1]) { out.push(('-', line(x[i]))); i += 1; }
        else { out.push(('+', line(y[j]))); j += 1; }
        if out.len() > 200 { break; }
    }
    out
}
fn kept_in(home: &Path) -> PathBuf { home.join("given").join("before") }
/// This home as `kept` spells it (`<home>/given/before/<when>/<name>`): the ability that proposed it may have come here by
/// another way, through a link. None: it lies elsewhere.
fn this_home(home: &Path, kept: &Path) -> Option<PathBuf> {
    let h = kept.ancestors().nth(4)?;
    (kept.parent()?.parent()? == kept_in(h) && h.canonicalize().ok()? == home.canonicalize().ok()?).then(|| h.to_owned())
}
fn asked(home: &Path, to: &str, job: &str, moves: Vec<Move>, by: &str) -> Result<Filing, String> {
    if moves.is_empty() { return Err("They all lie there already, under these names.".into()); }
    let _g = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let before = all(home);
    // A new proposal for the same files takes the place of one nobody answered.
    for mut o in before.iter().filter(|o| o.state == "asked" && o.to == to && o.moves.iter().any(|m| moves.iter().any(|n| n.from == m.from))).cloned() { o.state = "left".into(); let _ = save(home, &o); }
    for o in before.iter().skip(KEPT) { let _ = std::fs::remove_file(dir(home).join(format!("{}.json", o.id))); }
    let mut n = (crate::jobs::now() * 1000.0) as u64;
    while dir(home).join(format!("filing-{n}.json")).exists() { n += 1; }
    let f = Filing { id: format!("filing-{n}"), to: to.into(), job: job.into(), state: "asked".into(), moves, made: vec![], shown: false, by: by.into(), alike: vec![], at: crate::jobs::now() };
    save(home, &f).map_err(|e| e.to_string())?;
    Ok(f)
}

/// When a photo was taken, as its camera wrote it into it: `2026-07-12`.
fn taken(p: &Path) -> Option<String> {
    use std::io::Read;
    let e = p.extension()?.to_string_lossy().to_lowercase();
    let most = match e.as_str() { "jpg" | "jpeg" | "tif" | "tiff" | "png" => 256 << 10, "heic" | "heif" | "dng" => 4 << 20, _ => return None };
    let mut b = vec![]; std::fs::File::open(p).ok()?.take(most).read_to_end(&mut b).ok()?;
    let has = |a: usize, w: &[u8]| b.get(a..a + w.len()) == Some(w);
    // The word stands in a HEIC's own list of parts too; the one that counts is followed by the camera's data.
    let at = (0..b.len()).find(|&a| [&b"Exif\0\0II*\0"[..], b"Exif\0\0MM\0*"].iter().any(|w| has(a, w))).map(|a| a + 6)
        .or_else(|| (0..b.len()).find(|&a| [&b"eXIfII*\0"[..], b"eXIfMM\0*"].iter().any(|w| has(a, w))).map(|a| a + 4))
        .or_else(|| (has(0, b"II*\0") || has(0, b"MM\0*")).then_some(0))?;
    let d = &b[at..]; let little = d.starts_with(b"II");
    let num = |a: usize, k: usize| -> Option<usize> { let w = d.get(a..a.checked_add(k)?)?; let f = |n: usize, x: &u8| n << 8 | *x as usize; Some(if little { w.iter().rev().fold(0, f) } else { w.iter().fold(0, f) }) };
    let find = |list: usize, tag: usize| (0..num(list, 2)?.min(200)).map(|i| list + 2 + 12 * i).find(|a| num(*a, 2) == Some(tag)).and_then(|a| num(a + 8, 4));
    let first = num(4, 4)?;
    let when = find(first, 0x8769).and_then(|inner| find(inner, 0x9003)).or_else(|| find(first, 0x0132))?;
    day_in(&String::from_utf8_lossy(d.get(when..when + 10)?))
}
/// A day written in a name or by a camera: `IMG_20260712_101500`, `Screenshot 2026-07-12`, `2026:07:12`.
fn day_in(words: &str) -> Option<String> {
    let b = words.as_bytes();
    (0..b.len()).find_map(|a| {
        if a > 0 && b[a - 1].is_ascii_digit() { return None; }
        let n = |from: usize, k: usize| b.get(from..from + k).filter(|w| w.iter().all(u8::is_ascii_digit)).and_then(|w| std::str::from_utf8(w).ok()?.parse::<u32>().ok());
        let gap = usize::from(matches!(b.get(a + 4), Some(b'-' | b'_' | b':' | b'.')));
        let (y, m, d) = (n(a, 4)?, n(a + 4 + gap, 2)?, n(a + 6 + 2 * gap, 2)?);
        if gap == 1 && b.get(a + 7) != b.get(a + 4) || b.get(a + 8 + 2 * gap).is_some_and(u8::is_ascii_digit) { return None; }
        ((1990..2100).contains(&y) && (1..=12).contains(&m) && (1..=31).contains(&d)).then(|| format!("{y}-{m:02}-{d:02}"))
    })
}
/// The day of a file, and what tells it: its camera (0), its name (1), or its date on the disk (2).
fn day_of(p: &Path, zone: i64) -> Option<(usize, String)> {
    if let Some(d) = taken(p) { return Some((0, d)); }
    if let Some(d) = p.file_name().and_then(|n| day_in(&n.to_string_lossy())) { return Some((1, d)); }
    // Copying a file makes it look new, but never older than it is: the earlier of the two dates.
    let m = std::fs::metadata(p).ok()?;
    let s = [m.created().ok(), m.modified().ok()].into_iter().flatten().filter_map(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs_f64()).filter(|s| *s > 0.0).fold(f64::MAX, f64::min);
    (s < f64::MAX).then(|| (2, crate::record::at(s, zone)[..10].to_string()))
}
fn sort_of(p: &Path) -> &'static str {
    match p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default().as_str() {
        "jpg" | "jpeg" | "png" | "heic" | "heif" | "gif" | "tif" | "tiff" | "webp" | "bmp" | "dng" | "raw" => "Pictures",
        "mov" | "mp4" | "m4v" | "avi" | "mkv" | "3gp" => "Films",
        "m4a" | "mp3" | "wav" | "aif" | "aiff" | "flac" | "aac" | "ogg" | "opus" => "Sounds",
        "pdf" | "doc" | "docx" | "odt" | "rtf" | "txt" | "md" | "pages" => "Papers",
        "xls" | "xlsx" | "csv" | "ods" | "numbers" => "Tables",
        "ppt" | "pptx" | "key" | "odp" => "Slides",
        "zip" | "dmg" | "pkg" | "exe" | "msi" | "gz" | "tar" | "7z" => "Programs and archives",
        _ => "Other",
    }
}
/// Every file that lies right in a folder the person handed over or just named, into one folder in it for each day, month,
/// year or kind. No AI has to look at them for that, so nothing is guessed or left out. With what the days were read from.
fn propose_all(home: &Path, to: &str, job: &str, folder: &str, by: &str) -> Result<(Filing, Value), String> {
    let base = given_folder(home, to, folder)?;
    if by == "doubles" { return doubles(home, to, job, &base); }
    if by == "alike" { return alike(home, to, job, &base); }
    if !["day", "month", "year", "kind"].contains(&by) { return Err("Sort by day, month, year, kind, doubles or alike.".into()); }
    let mut there: Vec<PathBuf> = std::fs::read_dir(&base).map_err(|e| e.to_string())?.flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_file())).map(|e| e.path())
        .filter(|p| p.file_name().is_some_and(|n| { let n = n.to_string_lossy().to_lowercase(); !n.starts_with('.') && ![".part", ".download", ".crdownload"].iter().any(|e| n.ends_with(e)) && n != "desktop.ini" && n != "thumbs.db" })).collect();
    // Doubles that still wait for a yes keep their own list: this one is about the rest.
    let wait: std::collections::BTreeSet<String> = all(home).into_iter().filter(|f| f.state == "asked" && f.to == to && ["doubles", "alike"].contains(&f.by.as_str())).flat_map(|f| f.moves).map(|m| m.from).collect();
    let before = there.len(); there.retain(|p| !wait.contains(&*p.to_string_lossy())); let waiting = before - there.len();
    there.sort();
    let left = there.len().saturating_sub(WHOLE); there.truncate(WHOLE);
    let (mut moves, mut into, mut from) = (vec![], std::collections::BTreeMap::<String, usize>::new(), [0usize; 3]);
    let zone = crate::record::offset();
    for p in &there {
        let of = if by == "kind" { sort_of(p).to_string() } else {
            let Some((k, day)) = day_of(p, zone) else { continue };
            from[k] += 1;
            day[..match by { "year" => 4, "month" => 7, _ => 10 }].to_string()
        };
        let d = base.join(&of);
        if !no_link(&base, &d) { return Err(format!("{of} in that folder leads somewhere else.")); }
        *into.entry(of).or_default() += 1;
        moves.push(Move { from: p.to_string_lossy().into(), to: free(&d.join(p.file_name().unwrap_or_default()), &[]).to_string_lossy().into(), size: std::fs::metadata(p).map(|m| m.len()).unwrap_or(0), done: false });
    }
    if moves.is_empty() { return Err("No files lie right in that folder. What lies in folders inside it stays there.".into()); }
    let mut told = json!({"files": moves.len(), "into": into});
    if by != "kind" { told["days were read"] = json!({"from the camera's own note": from[0], "from the name": from[1], "from the file's date, which can be the day it was copied": from[2]}); }
    if waiting > 0 { told["not in it"] = json!(format!("{waiting} that are there twice or look alike: they wait for a yes on their own list, which still stands.")); }
    if left > 0 { told["not in it yet"] = json!(format!("{left} more. When these have moved, sort it again for the rest.")); }
    Ok((asked(home, to, job, moves, by)?, told))
}

/// What stands in it, as one number: the same only for files that are the same byte for byte.
fn print_of(p: &Path) -> Option<Vec<u8>> {
    use std::io::Read;
    let (mut f, mut h, mut b) = (std::fs::File::open(p).ok()?, ring::digest::Context::new(&ring::digest::SHA256), vec![0u8; 1 << 20]);
    loop { match f.read(&mut b).ok()? { 0 => return Some(h.finish().as_ref().to_vec()), n => h.update(&b[..n]) } }
}
/// Files that are there twice, in a folder and those right in it: one of each stays where it is, the others go into `Doubles`.
/// Nothing is deleted; whoever wants the room empties that folder.
fn doubles(home: &Path, to: &str, job: &str, base: &Path) -> Result<(Filing, Value), String> {
    let away = base.join("Doubles");
    if !no_link(base, &away) { return Err("Doubles in that folder leads somewhere else.".into()); }
    let mut by_size = std::collections::BTreeMap::<u64, Vec<PathBuf>>::new();
    for p in within_two(base).into_iter().filter(|p| !p.starts_with(&away)) { let n = std::fs::metadata(&p).map(|m| m.len()).unwrap_or(0); if n > 0 { by_size.entry(n).or_default().push(p); } }
    let (mut moves, mut same, mut room): (Vec<Move>, Vec<Value>, u64) = (vec![], vec![], 0);
    for (size, few) in by_size.into_iter().rev().filter(|(_, v)| v.len() > 1) {
        let mut alike = std::collections::BTreeMap::<Vec<u8>, Vec<PathBuf>>::new();
        for p in few { if let Some(k) = print_of(&p) { alike.entry(k).or_default().push(p); } }
        for mut v in alike.into_values().filter(|v| v.len() > 1) {
            // The one with the plainest name stays (`bill.pdf`, not `bill (1).pdf`), and of two of those the one somebody put in a folder.
            v.sort_by_key(|p| (p.file_name().map_or(0, |n| n.to_string_lossy().chars().count()), std::cmp::Reverse(p.components().count()), p.clone()));
            let name = |p: &PathBuf| p.strip_prefix(base).unwrap_or(p).to_string_lossy().into_owned();
            if same.len() < 40 { same.push(json!({"stays": name(&v[0]), "goes": v[1..].iter().take(10).map(name).collect::<Vec<_>>()})); }
            for p in &v[1..] {
                if moves.len() == WHOLE { break; }
                room += size;
                moves.push(Move { from: p.to_string_lossy().into(), to: free(&away.join(p.file_name().unwrap_or_default()), &moves).to_string_lossy().into(), size, done: false });
            }
        }
    }
    if moves.is_empty() { return Err("No file in it is there twice: I compared every one byte for byte. For photos that only look alike there is `by`: alike.".into()); }
    let told = json!({"files": moves.len(), "into": "Doubles", "room they take": format!("{:.1} MB", room as f64 / 1e6), "same byte for byte": same, "say": "One of each stays. Nothing is deleted: they go into the folder Doubles, which the person can empty."});
    Ok((asked(home, to, job, moves, "doubles")?, told))
}
/// So many photos in one list: more is more than anybody looks through at once.
const TO_LOOK_AT: usize = 150;
/// Photos that only look alike, in a folder and those right in it: compared on this Mac, no AI sees them. The best of each
/// stays, the others would go into `Alike`; the window shows them side by side, and the person says which.
fn alike(home: &Path, to: &str, job: &str, base: &Path) -> Result<(Filing, Value), String> {
    if !cfg!(target_os = "macos") { return Err("Comparing photos by their looks works only on a Mac so far. What is there twice byte for byte I find here too: `by`: doubles.".into()); }
    let aside = [base.join("Alike"), base.join("Doubles")];
    if !no_link(base, &aside[0]) { return Err("Alike in that folder leads somewhere else.".into()); }
    let mut all: Vec<PathBuf> = within_two(base).into_iter().filter(|p| sort_of(p) == "Pictures" && !aside.iter().any(|a| p.starts_with(a))).collect();
    if all.is_empty() { return Err("No photos lie in that folder.".into()); }
    let left = all.len().saturating_sub(WHOLE); all.truncate(WHOLE);
    let found: Value = crate::senses::alike(&json!(all.iter().map(|p| p.to_string_lossy()).collect::<Vec<_>>()).to_string()).and_then(|t| serde_json::from_str(&t).ok()).ok_or("I could not compare them.")?;
    let (mut sets, mut taken, mut later): (Vec<Vec<One>>, Vec<Move>, usize) = (vec![], vec![], 0);
    for set in found["alike"].as_array().into_iter().flatten() {
        let set: Vec<PathBuf> = set.as_array().into_iter().flatten().filter_map(|p| p.as_str().map(PathBuf::from)).filter(|p| all.contains(p)).collect();
        if set.len() < 2 { continue; }
        if taken.len() + set.len() > TO_LOOK_AT { later += 1; continue; }
        // Each has a place of its own there, so whichever the person sends, none is in another's way.
        sets.push(set.iter().enumerate().map(|(n, p)| {
            let mv = Move { from: p.to_string_lossy().into(), to: free(&aside[0].join(p.file_name().unwrap_or_default()), &taken).to_string_lossy().into(), size: std::fs::metadata(p).map(|m| m.len()).unwrap_or(0), done: false };
            taken.push(mv.clone()); One { mv, goes: n > 0 }
        }).collect());
    }
    if sets.is_empty() { return Err(format!("I compared {} photos and no two of them look alike{}.", all.len(), if found["pages"].as_u64().unwrap_or(0) > 0 { "; photos of pages with words are left out of that, as two bills look the same and are not" } else { "" })); }
    let name = |o: &One| Path::new(&o.mv.from).strip_prefix(base).unwrap_or(Path::new(&o.mv.from)).to_string_lossy().into_owned();
    let mut told = json!({"photos compared": all.len(), "sets in the window, all of them": sets.len(), "would go into Alike": goes(&sets).len(), "some of these sets, the one that stays first": sets.iter().take(20).map(|s| s.iter().take(8).map(name).collect::<Vec<_>>()).collect::<Vec<_>>(),
        "say": "The window shows each set side by side, the one I would keep marked; a tap on a photo changes whether it stays. Nothing is deleted. They were compared by their looks on this computer, so some may be different after all: you have not seen them."});
    if found["pages"].as_u64().unwrap_or(0) > 0 { told["left out"] = json!("Photos of pages with words: two bills look the same and are not."); }
    if later + left > 0 { told["not in it yet"] = json!(format!("{}. When these are answered, ask again for the rest.", [(later, "more sets"), (left, "photos not looked at yet")].iter().filter(|(n, _)| *n > 0).map(|(n, w)| format!("{n} {w}")).collect::<Vec<_>>().join(", "))); }
    let mut f = asked(home, to, job, goes(&sets), "alike")?;
    f.alike = sets; save(home, &f).map_err(|e| e.to_string())?;
    Ok((f, told))
}
fn goes(sets: &[Vec<One>]) -> Vec<Move> { sets.iter().flatten().filter(|o| o.goes).map(|o| o.mv.clone()).collect() }
/// Which of them go, as the person tapped it: their numbers, counted through all sets.
fn picked(home: &Path, id: &str, which: &[Value]) {
    let _g = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let Some(mut f) = get(home, id).filter(|f| f.state == "asked" && !f.alike.is_empty()) else { return };
    for (n, o) in f.alike.iter_mut().flatten().enumerate() { o.goes = which.iter().any(|w| w.as_u64() == Some(n as u64)); }
    f.moves = goes(&f.alike); let _ = save(home, &f);
}
/// The photos of one set, small, for the window: only those that stand in the list.
fn pictures(home: &Path, id: &str, set: usize) -> Value {
    let Some(set) = get(home, id).and_then(|f| f.alike.into_iter().nth(set)) else { return json!({"ok": false}) };
    let small = |n: usize, o: &One| {
        let to = std::env::temp_dir().join(format!("openrappter-small-{}-{id}-{n}.jpg", std::process::id()));
        let b = crate::senses::small(Path::new(&o.mv.from), &to, 360).then(|| std::fs::read(&to).ok()).flatten();
        let _ = std::fs::remove_file(&to);
        b.map(|b| format!("data:image/jpeg;base64,{}", crate::ui_page::b64_encode(&b)))
    };
    json!({"ok": true, "pictures": set.iter().enumerate().map(|(n, o)| small(n, o)).collect::<Vec<_>>()})
}
/// What can be looked at or read for its name.
const SPEAKS: [&str; 4] = ["Pictures", "Papers", "Tables", "Slides"];
/// A name for each photo and paper, as an AI that looked at them says what it is (agents/file_away_agent.py, `names`): each
/// stays in its folder, a photo with its day before or after those words. `names`: [[path, words, it is a paper], …].
fn named(home: &Path, to: &str, job: &str, folder: &str, names: &[Value], day: &str) -> Result<(Filing, Value), String> {
    let base = given_folder(home, to, folder)?;
    let (there, zone): (std::collections::BTreeSet<PathBuf>, i64) = (within_two(&base).into_iter().filter(|p| SPEAKS.contains(&sort_of(p))).collect(), crate::record::offset());
    let mut moves: Vec<Move> = vec![]; let mut some = vec![];
    for n in names.iter().take(WHOLE) {
        let (Some(from), Some(words)) = (n[0].as_str().map(PathBuf::from), n[1].as_str().and_then(|w| plain(w.trim_start_matches(['.', '/', '\\', '-', ' '])))) else { continue };
        if !there.contains(&from) || moves.iter().any(|m| Path::new(&m.from) == from) { continue; }
        let when = if day == "none" || n[2] == true { None } else { day_of(&from, zone).map(|(_, d)| d) };
        let words = match when { Some(d) if day == "after" => format!("{words} {d}"), Some(d) => format!("{d} {words}"), None => words };
        let ext = from.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
        let at = from.with_file_name(format!("{words}{ext}"));
        if at == from { continue; }
        let at = free(&at, &moves);
        if some.len() < 60 { some.push(json!([from.file_name().unwrap_or_default().to_string_lossy(), at.file_name().unwrap_or_default().to_string_lossy()])); }
        moves.push(Move { from: from.to_string_lossy().into(), to: at.to_string_lossy().into(), size: std::fs::metadata(&from).map(|m| m.len()).unwrap_or(0), done: false });
    }
    let told = json!({"files": moves.len(), "some of them": some});
    Ok((asked(home, to, job, moves, "names")?, told))
}
fn given_folder(home: &Path, to: &str, folder: &str) -> Result<PathBuf, String> {
    crate::given::folder(home, to, folder).filter(|d| crate::given::may_search(home, Some(to), d)).ok_or("That folder was not handed to me. Ask the person to drop it on the window.".into())
}
/// The files in a folder and in those right in it: nothing hidden, no links.
fn within_two(base: &Path) -> Vec<PathBuf> {
    let real = |d: &Path| { let mut v: Vec<(PathBuf, bool)> = std::fs::read_dir(d).into_iter().flatten().flatten().filter(|e| !e.file_name().to_string_lossy().starts_with('.')).filter_map(|e| Some((e.path(), e.file_type().ok()?))).filter(|(_, t)| t.is_file() || t.is_dir()).map(|(p, t)| (p, t.is_dir())).collect(); v.sort(); v };
    // A folder with an ending, like `Notes.app` or `Talk.key`, is one thing and no folder of the person's.
    let (mut all, whole) = (vec![], |p: &Path| p.extension().is_some_and(|e| ["app", "key", "pages", "numbers", "photoslibrary", "bundle", "framework", "rtfd", "logicx", "band"].iter().any(|x| e.eq_ignore_ascii_case(x))));
    for (p, is_dir) in real(base) { if !is_dir { all.push(p); } else if !whole(&p) { all.extend(real(&p).into_iter().filter(|(_, d)| !d).map(|(p, _)| p)); } }
    all.truncate(4 * WHOLE); all
}
/// As many photos as an AI sees at once, small on three sheets (agents/read_file_agent.py, `overview`).
const AT_ONCE: usize = 36;
/// The photos in a folder the person gave, and in the folders right in it, of one day (`2026-07-12`), month or year (or `*`),
/// in the order they were taken: that part of them, handed to the raptr to look at, and how many there are of all.
fn photos(home: &Path, to: &str, folder: &str, day: &str, part: usize) -> Result<(Vec<PathBuf>, usize), String> {
    let mut all = within_two(&given_folder(home, to, folder)?);
    all.retain(|p| sort_of(p) == "Pictures");
    let (day, zone) = (day.trim().trim_matches('*').to_string(), crate::record::offset());
    if !day.is_empty() { all.retain(|p| day_of(p, zone).is_some_and(|(_, d)| d.starts_with(&day))); }
    let n = all.len();
    let few: Vec<PathBuf> = all.into_iter().skip(part.saturating_sub(1).saturating_mul(AT_ONCE)).take(AT_ONCE).collect();
    let _ = crate::given::hand(home, to, &few.iter().rev().map(|p| p.to_string_lossy().into_owned()).collect::<Vec<_>>());
    Ok((few, n))
}
/// `openrappter --photos-in <folder> <day or *> <part>`: for the ReadFile ability.
fn photos_cli(home: &Path, args: &[String]) -> Option<i32> {
    let i = args.iter().position(|a| a == "--photos-in")?;
    let word = |n: usize| args.get(i + n).map_or("", String::as_str);
    if word(3) == "all" {   // only which there are, papers too: to look at some at a time, for a name each
        let r = given_folder(home, &crate::play::who_here(home).0, word(1)).map(|d| within_two(&d).into_iter().filter(|p| SPEAKS.contains(&sort_of(p))).collect::<Vec<_>>());
        println!("{}", match &r { Ok(v) => json!({"files": v.iter().take(WHOLE).map(|p| json!([p.to_string_lossy(), sort_of(p)])).collect::<Vec<_>>(), "more": v.len().saturating_sub(WHOLE)}), Err(e) => json!({"error": e}) });
        return Some(i32::from(r.is_err()));
    }
    let (v, code) = match photos(home, &crate::play::who_here(home).0, word(1), word(2), word(3).parse().unwrap_or(1)) {
        Ok((few, n)) => (json!({"photos": n, "parts": n.div_ceil(AT_ONCE), "files": few.iter().map(|p| p.to_string_lossy()).collect::<Vec<_>>()}), 0),
        Err(e) => (json!({"error": e}), 1),
    };
    println!("{v}");
    Some(code)
}

/// Move one file without ever putting it over another.
fn go(from: &Path, to: &Path) -> Result<(), ()> {
    if !std::fs::symlink_metadata(from).is_ok_and(|m| m.is_file()) || std::fs::symlink_metadata(to).is_ok() { return Err(()); }
    if std::fs::rename(from, to).is_ok() { return Ok(()); }
    // Another disk: a whole copy first, and only then the old one goes.
    let size = std::fs::metadata(from).map_err(|_| ())?.len();
    if std::fs::copy(from, to).is_ok_and(|n| n == size) && std::fs::remove_file(from).is_ok() { return Ok(()); }
    let _ = std::fs::remove_file(to); Err(())
}
fn is_file(p: &Path) -> bool { std::fs::symlink_metadata(p).is_ok_and(|m| m.is_file()) }
/// Keep the same file under a second name too. It stays where it lies.
fn also(from: &Path, to: &Path) -> Result<(), ()> {
    if !is_file(from) || std::fs::symlink_metadata(to).is_ok() { return Err(()); }
    if std::fs::hard_link(from, to).is_ok() { return Ok(()); }
    if std::fs::copy(from, to).is_ok() && alike_to_the_byte(from, to) { return Ok(()); }
    let _ = std::fs::remove_file(to); Err(())
}
/// Put `from` in the place of `to` in one step, so that there is never a moment without a file, and only while `kept` still
/// holds what lies there: else somebody wrote in it since.
fn over(from: &Path, to: &Path, kept: &Path) -> Result<(), ()> {
    if std::fs::symlink_metadata(to).is_err() { return go(from, to); }
    if !is_file(from) || !is_file(to) || !alike_to_the_byte(kept, to) { return Err(()); }
    // On the disk first: else a power cut right after the step could leave the name with nothing in it.
    let safe = |p: &Path| { let _ = std::fs::OpenOptions::new().read(true).write(true).open(p).and_then(|f| f.sync_all()); };
    safe(from); if std::fs::rename(from, to).is_ok() { return Ok(()); }
    // Another disk: a whole copy beside it first, and then the one step.
    let near = to.with_file_name(format!(".{}.openrappter-new", to.file_name().unwrap_or_default().to_string_lossy()));
    if std::fs::copy(from, &near).is_ok() && alike_to_the_byte(from, &near) && { safe(&near); true } && std::fs::rename(&near, to).is_ok() { let _ = std::fs::remove_file(from); return Ok(()); }
    let _ = std::fs::remove_file(&near); Err(())
}
/// Files that may be changed at once: the person said so with a button, for one file of theirs, after they had said yes to it
/// twice. Only lists, tables and letters, never what a program runs; a job at night still asks. Each change stands on the list
/// of what was done with its way back, and so does this word itself (did.rs).
const LISTS: [&str; 6] = ["txt", "md", "csv", "tsv", "docx", "xlsx"];
fn always_at(home: &Path) -> PathBuf { home.join("mind").join("always.json") }
pub fn always(home: &Path) -> Vec<(String, f64)> {
    let v: Value = std::fs::read(always_at(home)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    v.as_object().into_iter().flatten().filter_map(|(p, t)| Some((p.clone(), t.as_f64()?))).collect()
}
fn write_always(home: &Path, v: Vec<(String, f64)>) -> bool {
    let o: serde_json::Map<String, Value> = v.into_iter().map(|(p, t)| (p, json!(t))).collect();
    crate::kept::write_private(&always_at(home), Value::Object(o).to_string().as_bytes()).is_ok()
}
/// Ask again for this file.
pub fn ask_again(home: &Path, path: &str) -> bool {
    let (n, v) = { let v = always(home); (v.len(), v.into_iter().filter(|(p, _)| p != path).collect::<Vec<_>>()) };
    v.len() < n && write_always(home, v)
}
/// The one file of theirs it is about, when it may be changed at once some day.
fn one_list(f: &Filing) -> Option<&str> {
    let p = f.moves.first().filter(|_| f.by == "swap" && f.moves.len() == 2 && f.job.is_empty())?;
    Path::new(&p.from).extension().is_some_and(|e| LISTS.contains(&e.to_string_lossy().to_lowercase().as_str())).then_some(p.from.as_str())
}
fn may_offer(home: &Path, f: &Filing) -> bool {
    one_list(f).is_some_and(|p| f.state == "moved" && !always(home).iter().any(|(a, _)| a == p) && all(home).iter().filter(|o| o.state == "moved" && one_list(o) == Some(p)).count() >= 2)
}
fn alike_to_the_byte(a: &Path, b: &Path) -> bool {
    let size = |p: &Path| std::fs::metadata(p).ok().map(|m| m.len());
    size(a).is_some() && size(a) == size(b) && std::fs::read(a).ok() == std::fs::read(b).ok()
}
/// The person said yes to what they saw. How many moved, and how many could not.
fn yes(home: &Path, id: &str) -> Option<(usize, usize)> {
    let _g = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let mut f = get(home, id).filter(|f| f.state == "asked")?;
    f.state = "moved".into(); f.at = crate::jobs::now(); f.shown = true;
    for i in 0..f.moves.len() {
        let (from, to) = (PathBuf::from(&f.moves[i].from), PathBuf::from(&f.moves[i].to));
        // Changed since it was shown, or no longer given: left where it is.
        let Some(into) = to.parent() else { continue };
        let own = (f.by == "swap" && i % 2 == 0).then(|| this_home(home, &to)).flatten();
        let Some(base) = (if own.is_some() { own } else if f.by == "swap" { crate::given::own_place(home, &f.to, &to) } else { crate::given::folder_of(home, &f.to, &to).or_else(|| crate::given::own_place(home, &f.to, &from).filter(|d| within(&to, d))) }) else { continue };
        if std::fs::metadata(&from).map(|m| m.len()).ok() != Some(f.moves[i].size) || !no_link(&base, into) { continue; }
        let mut new: Vec<String> = into.ancestors().take_while(|a| !a.is_dir()).map(|a| a.to_string_lossy().into_owned()).collect();
        new.reverse(); f.made.extend(new);
        f.moves[i].done = true;
        if save(home, &f).is_err() { return None; }   // without a way back nothing moves
        if std::fs::create_dir_all(into).is_err() || (if f.by != "swap" { go(&from, &to) } else if i % 2 == 0 { also(&from, &to) } else { over(&from, &to, Path::new(&f.moves[i - 1].to)) }).is_err() { f.moves[i].done = false; let _ = save(home, &f); continue; }
        // After a swap the name stands for the mended file, for each raptr that has it: no note follows the old one aside.
        if f.by != "swap" { crate::given::moved(home, &from, &to); }
        crate::clock::known(home, &to);
    }
    // Half of a swap: theirs still lies in its place, and the second one of it goes.
    for i in (0..if f.by == "swap" { f.moves.len() } else { 0 }).step_by(2) {
        let (at, kept) = (Path::new(&f.moves[i].from), Path::new(&f.moves[i].to));
        if f.moves[i].done && !f.moves.get(i + 1).is_some_and(|m| m.done) && (go(kept, at).is_ok() || is_file(at) && std::fs::remove_file(kept).is_ok()) { f.moves[i].done = false; }
    }
    let _ = save(home, &f);
    // The old one can still be read, and be asked for tomorrow.
    if f.by == "swap" { let old: Vec<String> = f.moves.iter().step_by(2).filter(|m| m.done).map(|m| m.to.clone()).collect(); crate::given::hand(home, &f.to, &old); }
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
        // A copy that was put there: it goes when it is still the same, for the one here is kept. Changed by them since: it is theirs.
        if f.by == "keep" { if alike_to_the_byte(&from, &to) && std::fs::remove_file(&to).is_ok() { crate::given::moved(home, &to, &from); f.moves[i].done = false; n += 1; } else { stuck += 1; } continue; }
        // The computer went off before the new one was in its place: then theirs still lies there.
        let not_yet = f.by == "swap" && i % 2 == 1 && from.is_file() && alike_to_the_byte(Path::new(&f.moves[i - 1].to), &to);
        let went = if not_yet { Ok(()) } else if f.by != "swap" { go(&to, &from) } else if i % 2 == 1 { also(&to, &from) } else if alike_to_the_byte(&to, &from) { std::fs::remove_file(&to).map_err(|_| ()) } else { over(&to, &from, Path::new(&f.moves[i + 1].from)) };
        if went.is_err() { stuck += 1; continue; }
        if f.by != "swap" { crate::given::moved(home, &to, &from); }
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
/// Where a copy of what was made here goes by itself: beside the file they gave last, or into the folder; without one, Downloads.
fn beside(home: &Path, to: &str) -> PathBuf {
    let kept = |p: &Path| p.starts_with(home) || home.canonicalize().is_ok_and(|h| p.starts_with(h));
    crate::given::places(home, to).into_iter().find(|d| d.is_dir() && !kept(d)).unwrap_or_else(|| crate::needs::home().join("Downloads"))
}
/// What an AI may put into a person's folder when they said so: papers, pictures, sound, and text that no double click starts.
/// Their own press on the button takes any.
const PLAIN: [&str; 54] = ["pdf", "png", "jpg", "jpeg", "heic", "gif", "tif", "tiff", "webp", "bmp", "txt", "md", "csv", "tsv", "rtf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "pages", "numbers", "m4a", "mp3", "wav", "aiff",
    "mp4", "m4v", "mov", "ics", "eml", "srt", "vtt", "json", "xml", "yaml", "yml", "toml", "css", "sql", "tex", "py", "ts", "rs", "go", "java", "c", "h", "cpp", "swift", "rb", "log", "ini"];
/// A copy of a file that was made here goes into a folder of theirs. Nothing there is replaced; the same file twice is one.
/// `into`: a folder they handed over or named; empty: `beside`. Where it lies now.
fn keep(home: &Path, to: &str, name: &str, into: &str, pressed: bool) -> Result<PathBuf, String> {
    let from = home.join("given").join("filled").join(plain(name).ok_or("That is no file name.")?);
    if !from.is_file() || !made_here(home, &from) { return Err(format!("{name} was not made here, or is gone.")); }
    if !pressed && !from.extension().is_some_and(|e| PLAIN.contains(&e.to_string_lossy().to_lowercase().as_str())) { return Err(format!("{name} could be a program, so the person puts it there themselves, with the button under it.")); }
    // "Next to post.md" and "in my home folder" are places too: nothing there is replaced, and it has a way back.
    let at_home = ["home", "~", "home folder", "my home folder", "your home folder", "the home folder"].contains(&into.trim().trim_end_matches('/').to_lowercase().as_str()) || crate::needs::home() == Path::new(into.trim().trim_end_matches('/'));
    let next_to = || crate::given::file(home, to, into).filter(|p| !made_here(home, p)).and_then(|p| p.parent().map(Path::to_path_buf));
    let dir = if into.trim().is_empty() { beside(home, to) } else if at_home { crate::needs::home() } else if let Some(d) = next_to() { d } else { crate::given::folder(home, to, into).ok_or(format!("{into} was not handed to me or named by its place. Leave `into` out to put it beside the file they gave, or ask them to drop that folder on the window."))? };
    if !dir.is_dir() { return Err("That folder is not there any more.".into()); }
    let same = |p: &Path| alike_to_the_byte(p, &from);
    let name = plain_name(&from); let name = name.as_os_str();
    let at = if same(&dir.join(name)) { dir.join(name) } else {
        let at = free(&dir.join(name), &[]);
        let no = || format!("I could not write into {}.", dir.file_name().unwrap_or_default().to_string_lossy());
        let mut new = std::fs::OpenOptions::new().write(true).create_new(true).open(&at).map_err(|_| no())?;
        if std::fs::File::open(&from).and_then(|mut f| std::io::copy(&mut f, &mut new)).is_err() { let _ = std::fs::remove_file(&at); return Err(no()); }
        // With a way back, like all that is done in their folders (did.rs).
        let size = std::fs::metadata(&at).map(|m| m.len()).unwrap_or(0);
        noted(home, to, Move { from: from.to_string_lossy().into(), to: at.to_string_lossy().into(), size, done: true });
        at
    };
    crate::given::hand(home, to, &[at.to_string_lossy().into_owned()]);
    Ok(at)
}
/// "Plan changed 2.docx" is what became of a draft that was made here too: in their folder it is "Plan.docx". Of a file of
/// theirs the word stays, so that nobody takes the one for the other.
fn plain_name(from: &Path) -> std::ffi::OsString {
    let own = from.file_name().unwrap_or_default().to_os_string();
    let (Some(stem), Some(end), Some(dir)) = (from.file_stem().and_then(|s| s.to_str()), from.extension().and_then(|e| e.to_str()), from.parent()) else { return own };
    let s = stem.trim_end_matches(|c: char| c.is_ascii_digit()).trim_end();
    match s.strip_suffix(" changed").map(|s| format!("{s}.{end}")) { Some(n) if dir.join(&n).is_file() => n.into(), _ => own }
}
/// The words of a paper that was made here, to read under the answer. None: a table, a picture, or nothing that can be read here.
fn made_text(home: &Path, name: &str) -> Option<String> {
    let p = home.join("given").join("filled").join(plain(name)?);
    if !p.is_file() || !made_here(home, &p) || std::fs::metadata(&p).ok()?.len() > 5_000_000 { return None; }
    let t = match p.extension()?.to_string_lossy().to_lowercase().as_str() {
        "txt" | "md" => std::fs::read_to_string(&p).ok()?,
        // What comes with every Mac reads these.
        "docx" | "doc" | "rtf" | "odt" if cfg!(target_os = "macos") => String::from_utf8(std::process::Command::new("/usr/bin/textutil").args(["-convert", "txt", "-stdout"]).arg(&p).output().ok().filter(|o| o.status.success())?.stdout).ok()?,
        _ => return None,
    };
    let mut out = String::new();
    for l in t.replace("\t\u{2022}\t", "\u{2022} ").replace(['\r', '\u{2028}'], "\n").lines().map(str::trim_end) { if !(l.is_empty() && out.ends_with("\n\n")) { out += l; out.push('\n'); } }
    let out: String = out.trim().chars().take(20_000).collect();
    (!out.is_empty()).then_some(out)
}
fn noted(home: &Path, to: &str, m: Move) {
    let _g = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let mut n = (crate::jobs::now() * 1000.0) as u64;
    while dir(home).join(format!("filing-{n}.json")).exists() { n += 1; }
    let _ = save(home, &Filing { id: format!("filing-{n}"), to: to.into(), job: String::new(), state: "moved".into(), moves: vec![m], made: vec![], shown: true, by: "keep".into(), alike: vec![], at: crate::jobs::now() });
}
/// Whether nothing newer lies in the place of the same file of theirs: only the last change can go back, one after the other.
fn newest(home: &Path, f: &Filing) -> bool {
    f.by != "swap" || !all(home).iter().any(|o| o.by == "swap" && o.state == "moved" && o.at > f.at && o.moves.iter().step_by(2).any(|m| m.done && f.moves.iter().step_by(2).any(|n| n.from == m.from)))
}
/// What lies somewhere else now because of it: its id, the raptr, the words, when, where the one file lies, and whether it can go back now (did.rs).
pub fn did(home: &Path) -> Vec<(String, String, String, f64, String, bool)> {
    all(home).into_iter().filter(|f| f.state == "moved").filter_map(|f| {
        let step = if f.by == "swap" { 2 } else { 1 };
        let done: Vec<&Move> = f.moves.iter().step_by(step).filter(|m| m.done).collect();
        let first = done.first()?; let (from, to) = (Path::new(&first.from), Path::new(&first.to));
        let names = done.iter().take(3).map(|m| named_dir(Path::new(&m.from))).collect::<Vec<_>>().join(", ") + &if done.len() > 3 { format!(" and {} more", done.len() - 3) } else { String::new() };
        let there = called(to.parent().unwrap_or(to));
        let what = if f.by == "swap" { format!("Changed {names}") } else if f.by == "keep" { format!("Saved {} in {there}", named_dir(to)) }
            else if from.parent() == to.parent() && done.len() == 1 { format!("Renamed {} to {}", named_dir(from), named_dir(to)) }
            else if done.iter().all(|m| Path::new(&m.from).parent() == Path::new(&m.to).parent()) { format!("Renamed {names}") }
            else if done.iter().all(|m| Path::new(&m.to).parent() == to.parent()) { format!("Moved {names} to {there}") } else { format!("Moved {names} into folders") };
        let lies = if done.len() == 1 { if f.by == "swap" { first.from.clone() } else { first.to.clone() } } else { String::new() };
        Some((f.id.clone(), f.to.clone(), what, f.at, lies, newest(home, &f)))
    }).collect()
}
/// The papers written here since then that still lie only here: name and time.
pub fn made_since(home: &Path, since: f64) -> Vec<(String, f64)> {
    let put: Vec<String> = all(home).into_iter().filter(|f| f.state == "moved").flat_map(|f| f.moves).filter(|m| m.done).map(|m| named_dir(Path::new(&m.from))).collect();
    std::fs::read_dir(home.join("given").join("filled")).into_iter().flatten().flatten().filter_map(|e| {
        let n = e.file_name().to_string_lossy().into_owned(); let m = e.metadata().ok().filter(|m| m.is_file())?;
        let t = m.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs_f64();
        (t >= since && !n.starts_with('.') && !put.contains(&n)).then_some((n, t))
    }).collect()
}
/// A folder in the person's words: the home itself has their own name on the disk, which says little.
fn called(p: &Path) -> String { if p.canonicalize().is_ok_and(|p| crate::needs::home().canonicalize().is_ok_and(|h| p == h)) { "your home folder".into() } else { named_dir(p) } }
fn named_dir(p: &Path) -> String { p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default() }

/// The files that were read for an answer, for under it: name, where it lies, and its path to open it by.
pub fn read_for(home: &Path, to: &str, logs: &str) -> Vec<Value> {
    let one = |n: &String, made: bool| { let p = crate::given::file(home, to, n)?;
        let mut v = json!({"name": p.file_name()?.to_string_lossy(), "in": place(home, to, &p), "path": p.to_string_lossy(), "made": made});
        // A mail is read here first, before their mail program opens.
        if let Some(d) = crate::mail::read(home, &p).filter(|_| made) { v["mail"] = d.shown(); }
        else if made && made_here(home, &p) && !all(home).iter().any(|f| f.by == "swap" && f.state == "asked" && f.moves.iter().any(|m| Path::new(&m.from).file_name() == p.file_name() && made_here(home, Path::new(&m.from)))) { v["goes"] = called(&beside(home, to)).into(); }   // the button that puts it there
        Some(v) };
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
    let mut p = PathBuf::from(path);
    // What was made here and took the place of theirs lies there now.
    if !p.is_file() { p = PathBuf::from(all(home).into_iter().filter(|f| f.by == "swap" && f.state == "moved").flat_map(|f| f.moves).find(|m| m.done && Path::new(&m.from) == p)?.to); }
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
    }).collect::<Vec<_>>(), "swap": f.by == "swap", "done": f.state == "moved", "differs": if f.by == "swap" && f.state == "moved" { f.moves.chunks(2).filter(|m| m.len() == 2).map(|m| differs(Path::new(&m[0].to), Path::new(&m[1].to))).collect::<Vec<_>>() } else if f.by == "swap" && f.state == "asked" { f.moves.chunks(2).filter(|m| m.len() == 2).map(|m| differs(Path::new(&m[0].from), Path::new(&m[1].from))).collect::<Vec<_>>() } else { vec![] }, "alike": f.alike.iter().map(|s| s.iter().map(|o| json!({"name": Path::new(&o.mv.from).file_name().unwrap_or_default().to_string_lossy(), "goes": o.goes})).collect::<Vec<_>>()).collect::<Vec<_>>()})
}
/// All that was proposed in this turn, the first one first.
pub fn all_fresh(home: &Path, to: Option<&str>) -> Vec<Value> { let mut v: Vec<Value> = std::iter::from_fn(|| fresh(home, to)).take(6).collect(); v.sort_by(|a, b| a["key"].as_str().cmp(&b["key"].as_str())); v }
/// What was proposed in this turn, for under the answer. Each one once.
/// The person's own raptr may have asked another one, so in its talk (`to`: None) that one's stands too.
pub fn fresh(home: &Path, to: Option<&str>) -> Option<Value> {
    let _g = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let mut f = all(home).into_iter().find(|f| (f.state == "asked" || f.state == "moved" && f.by == "swap") && to.is_none_or(|t| f.to == t) && f.job.is_empty() && !f.shown)?;
    f.shown = true; let _ = save(home, &f);
    Some(shown(home, &f))
}
/// What a long job proposed and nobody has answered.
pub fn of_job(home: &Path, job: &str) -> Option<Value> { all(home).iter().find(|f| f.state == "asked" && f.job == job && !job.is_empty()).map(|f| shown(home, f)) }
/// What waits for a word longer than `secs` and stands under no finished job.
pub fn waiting(home: &Path, secs: f64) -> Vec<Value> { all(home).iter().filter(|f| f.state == "asked" && f.job.is_empty() && crate::jobs::now() - f.at >= secs).take(20).map(|f| shown(home, f)).collect() }

/// They said it may be done at once for this file. It stands under the answer as done, with its way back.
fn at_once(home: &Path, f: &Filing) -> bool {
    one_list(f).is_some_and(|p| always(home).iter().any(|(a, _)| a == p)) && yes(home, &f.id).is_some_and(|(n, left)| n == 2 && left == 0)
        && { let _g = ONE.lock().unwrap_or_else(|e| e.into_inner()); get(home, &f.id).is_some_and(|mut f| { f.shown = false; save(home, &f).is_ok() }) }
}

/// The window's words: `file-yes`, `file-no`, `file-back`. Only the window sends them.
pub fn handle(home: &Path, m: &Value) -> Value {
    let id = m["key"].as_str().unwrap_or("");
    if m["t"] == "made-text" { return json!({"ok": true, "text": made_text(home, m["name"].as_str().unwrap_or(""))}); }
    if m["t"] == "keep-made" {
        let to = crate::herd::guid(id).unwrap_or_else(|| crate::herd::me(home));
        let (mut at, mut no) = (vec![], None);
        for n in m["names"].as_array().into_iter().flatten().filter_map(|n| n.as_str()).take(40) { match keep(home, &to, n, "", true) { Ok(p) => at.push(p), Err(e) => no = Some(e) } }
        let Some(first) = at.first() else { return json!({"ok": false, "sentence": no.unwrap_or_else(|| "There is nothing to put there.".into())}) };
        let there = called(first.parent().unwrap_or(first));
        let names = at.iter().map(|p| named_dir(p)).collect::<Vec<_>>().join(", ");
        crate::transcript::pressed(&if to == crate::herd::me(home) { home.to_owned() } else { crate::herd::talks(home, &to) }, crate::chat::WINDOW, &format!("Saved in {there}: {names}."));
        return json!({"ok": no.is_none(), "in": there, "path": first.to_string_lossy(), "sentence": no.unwrap_or_else(|| format!("In {there}."))});
    }
    if m["t"] == "file-pics" { return pictures(home, id, m["set"].as_u64().unwrap_or(0) as usize); }
    if let (Some("file-yes"), Some(which)) = (m["t"].as_str(), m["goes"].as_array()) { picked(home, id, which); }
    let v = answered(home, id, m);
    // The talk knows what became of it, so "file the next one the same way" means something.
    if let (Some(s), Some(f)) = (v["sentence"].as_str(), get(home, id)) {
        let names: Vec<String> = f.moves.iter().take(8).map(|m| { let n = |p: &str| Path::new(p).file_name().unwrap_or_default().to_string_lossy().into_owned(); if f.state == "moved" { format!("{} is now {}", n(&m.from), n(&m.to)) } else { n(&m.from) } }).collect();
        let me = f.to == crate::herd::me(home);
        let n = |p: &str| Path::new(p).file_name().unwrap_or_default().to_string_lossy().into_owned();
        let what = if f.by == "swap" && f.state == "moved" { f.moves.iter().step_by(2).filter(|m| m.done).map(|m| format!("{} in your folder is the changed one now. The old one is with me as \"{}\", not in your folder, and Put back brings it back", n(&m.from), n(&m.to))).collect::<Vec<_>>().join("; ") } else { names.join(", ") };
        crate::transcript::pressed(&if me { home.to_owned() } else { crate::herd::talks(home, &f.to) }, crate::chat::WINDOW, &format!("{s} {what}."));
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
        Some("file-yes") if get(home, id).is_some_and(|f| f.by == "swap") => {
            let Some((n, left)) = yes(home, id) else { return json!({"ok": false}) };
            let beside: Vec<String> = get(home, id).into_iter().flat_map(|f| f.moves).step_by(2).filter(|m| m.done).map(|m| Path::new(&m.to).file_name().unwrap_or_default().to_string_lossy().into_owned()).collect();
            json!({"ok": true, "n": n, "always": get(home, id).is_some_and(|f| may_offer(home, &f)), "sentence": match (beside.is_empty(), left) {
                (true, _) => "Nothing changed: yours is different from when I read it, or gone.".to_string(),
                (_, 0) => if beside.len() == 1 { "In place. I keep yours as it was.".to_string() } else { "In place. I keep yours as they were.".to_string() },
                _ => "In place, but not all of them. I keep yours as they were.".to_string() }})
        }
        // Pressed under a change that is in place: from now on for this file without the question.
        Some("file-always") => {
            let Some(p) = get(home, id).filter(|f| may_offer(home, f)).and_then(|f| one_list(&f).map(String::from)) else { return json!({"ok": false}) };
            let mut v = always(home); let name = named_dir(Path::new(&p)); v.push((p, crate::jobs::now()));
            json!({"ok": write_always(home, v), "sentence": format!("From now on I change {name} at once. \"What did you do today?\" shows each change and brings it back, and there you can have me ask again.")})
        }
        Some("file-yes") => { let named = get(home, id).is_some_and(|f| f.moves.iter().all(|m| Path::new(&m.from).parent() == Path::new(&m.to).parent())); say(yes(home, id), if named { "Renamed" } else { "Moved" }) }
        // Two moves for each file of theirs: to the person it is one file that is as it was.
        Some("file-back") if get(home, id).is_some_and(|f| !newest(home, &f)) => json!({"ok": true, "sentence": "I changed it again after that. Take the newest change back first."}),
        Some("file-back") if get(home, id).is_some_and(|f| f.by == "swap") => match back(home, id) {
            Some((n, 0)) if n > 0 => json!({"ok": true, "n": n, "sentence": if n == 2 { "Yours is back as it was." } else { "Yours are back as they were." }}),
            Some((n, _)) => json!({"ok": true, "n": n, "sentence": "Not all of it could go back: something else lies there now. Nothing is lost."}), None => json!({"ok": false}) },
        Some("file-back") => say(back(home, id), "Put back"),
        Some("file-no") => {
            let _g = ONE.lock().unwrap_or_else(|e| e.into_inner());
            let Some(mut f) = get(home, id).filter(|f| f.state == "asked") else { return json!({"ok": false}) };
            f.state = "left".into(); json!({"ok": save(home, &f).is_ok()})
        }
        _ => json!({"ok": false}),
    }
}

/// `openrappter --for-later <names as JSON>`: what was made here waits under "For you" until they say Good. In a long job
/// everything waits there anyway.
fn for_later(home: &Path, args: &[String]) -> Option<i32> {
    let i = args.iter().position(|a| a == "--for-later")?;
    let names: Vec<String> = args.get(i + 1).and_then(|a| serde_json::from_str(a).ok()).unwrap_or_default();
    let (_, job) = crate::play::who_here(home);
    let some: Vec<PathBuf> = names.iter().filter_map(|n| Some(home.join("given").join("filled").join(plain(n)?))).filter(|p| p.is_file() && made_here(home, p)).collect();
    if some.is_empty() || !job.is_empty() { println!("{}", json!({"waits": 0})); return Some(1); }
    let title = some.iter().map(|p| p.file_stem().unwrap_or_default().to_string_lossy().into_owned()).collect::<Vec<_>>().join(", ");
    let refs: Vec<String> = some.iter().map(|p| p.to_string_lossy().into_owned()).collect();
    if crate::record::log_in(home, &crate::record::Event::new("openrappter", "later", &title).refs(&refs)).is_err() { println!("{}", json!({"waits": 0})); return Some(1); }
    println!("{}", json!({"waits": some.len(), "note": "It also waits under For you, at the top of the window, until they press Good. Say that."})); Some(0)
}
/// A file that waits, as the window shows it: `key` says whose, so that it is saved where the button says.
pub fn waits(home: &Path, path: &str) -> Option<Value> {
    let p = PathBuf::from(path); if !p.is_file() || !made_here(home, &p) { return None; }
    let to = crate::given::whose(home, &p).unwrap_or_else(|| crate::herd::me(home));
    Some(json!({"name": named_dir(&p), "in": "OpenRappter", "path": path, "made": true, "goes": called(&beside(home, &to)), "key": to}))
}
/// `openrappter --file-away <moves as JSON>`: for the FileAway ability, which only proposes.
pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    if let Some(code) = photos_cli(home, args).or_else(|| for_later(home, args)) { return Some(code); }
    let i = args.iter().position(|a| a == "--file-away")?;
    // Many names are too long for a command line: `-` reads them from the input.
    let piped = if args.get(i + 1).is_some_and(|a| a == "-") { std::io::read_to_string(std::io::stdin()).ok() } else { None };
    let said: Value = piped.as_ref().or(args.get(i + 1)).and_then(|a| serde_json::from_str(a).ok()).unwrap_or_default();
    let (to, job) = crate::play::who_here(home);
    // They said "put it next to my file": a copy, at once. It adds a file and changes none.
    if let Some(names) = said["keep"].as_array() {
        let all: Vec<Result<PathBuf, String>> = names.iter().filter_map(|n| n.as_str()).take(40).map(|n| keep(home, &to, n, said["into"].as_str().unwrap_or(""), false)).collect();
        let ok = !all.is_empty() && all.iter().all(Result::is_ok);
        println!("{}", json!({"put there": all.iter().flatten().map(|p| json!({"file": named_dir(p), "folder": place(home, &to, p)})).collect::<Vec<_>>(), "error": all.iter().find_map(|r| r.as_ref().err()), "note": "Done, without a question. Nothing that lay there was changed."}));
        return Some(i32::from(!ok));
    }
    let what = if let Some(pairs) = said["swap"].as_array() { swap(home, &to, &job, pairs).map(|f| { let v = shown(home, &f)["moves"].clone(); (f, v) }) }
        else if let Some(names) = said["names"].as_array() { named(home, &to, &job, said["folder"].as_str().unwrap_or(""), names, said["day"].as_str().unwrap_or("")) }
        else if said.is_object() { propose_all(home, &to, &job, said["folder"].as_str().unwrap_or(""), said["by"].as_str().unwrap_or("")) }
        else { propose(home, &to, &job, said.as_array().map_or(&[], |v| v)).map(|f| { let v = shown(home, &f)["moves"].clone(); (f, v) }) };
    let what = what.map(|(f, told)| { let done = at_once(home, &f); (f, told, done) });
    let (v, code) = match what {
        Ok((f, told, true)) => (json!({"asked": f.moves.len(), "done": true, "moves": told, "note": "It is in place of theirs already: they said that you may change this file at once. You keep the old one, and Put back brings it back. Say in one line what is different in it."}), 0),
        Ok((f, told, _)) => (json!({"asked": f.moves.len(), "moves": told, "note": format!("Nothing has moved yet. The person sees this list with a button and says yes or no there; you can't.{} Say in one line what you propose, not that it is done.{}", if f.by == "swap" { " The buttons are called \"Put in place\" and \"Leave mine\": call them that." } else { "" }, if job.is_empty() { "" } else { " Your job is over with that, as they answer on their own time: end with JOB: DONE and what you propose, never with JOB: NEEDS." })}), 0),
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
    fn a_file_made_here_goes_into_their_folder_and_nothing_there_is_replaced() {
        let h = home("keep"); let made = h.join("given/filled"); std::fs::create_dir_all(&made).unwrap(); let out = std::env::temp_dir().join(format!("filing-keep-theirs-{}", std::process::id())); let _ = std::fs::remove_dir_all(&out); std::fs::create_dir_all(out.join("Cakes")).unwrap(); let out = PathBuf::from(out.canonicalize().unwrap().to_string_lossy().trim_start_matches(r"\\?\"));
        std::fs::write(out.join("idea.txt"), "cakes").unwrap(); std::fs::write(made.join("Plan.docx"), "plan").unwrap(); std::fs::write(made.join("Go.command"), "rm").unwrap(); std::fs::write(h.join("key"), "k").unwrap();
        assert!(beside(&h, "a").ends_with("Downloads"), "nothing given yet");
        crate::given::hand(&h, "a", &[out.join("idea.txt").to_string_lossy().into()]);
        let log = "[MakeFile] {\"status\":\"success\",\"made\":\"Plan.docx\"}";
        let there = out.file_name().unwrap().to_string_lossy().into_owned();
        assert_eq!(read_for(&h, "a", log)[0]["goes"], json!(there), "the button names their folder");
        // Said in words: beside the file they gave. The same one twice is one file; another with that name gets a number.
        assert_eq!(keep(&h, "a", "Plan.docx", "", false).unwrap(), out.join("Plan.docx")); assert_eq!(keep(&h, "a", "Plan.docx", "", false).unwrap(), out.join("Plan.docx"));
        std::fs::write(out.join("Plan.docx"), "theirs now").unwrap(); assert_eq!(keep(&h, "a", "Plan.docx", "", false).unwrap(), out.join("Plan (2).docx")); assert_eq!(std::fs::read_to_string(out.join("Plan.docx")).unwrap(), "theirs now");
        // What became of a draft that was made here has its plain name there; of a file of theirs the word "changed" stays.
        for n in ["Week.docx", "Week changed 2.docx", "Bill changed.docx"] { std::fs::write(made.join(n), n).unwrap(); }
        assert_eq!(keep(&h, "a", "Week changed 2.docx", "", true).unwrap(), out.join("Week.docx")); assert_eq!(std::fs::read_to_string(out.join("Week.docx")).unwrap(), "Week changed 2.docx");
        assert_eq!(keep(&h, "a", "Bill changed.docx", "", true).unwrap(), out.join("Bill changed.docx"));
        // Its words can be read under the answer: only what was made here.
        std::fs::write(made.join("Note.txt"), "Dear Lily,\r\n\r\n\r\n\r\nHello.\n").unwrap();
        assert_eq!(made_text(&h, "Note.txt").as_deref(), Some("Dear Lily,\n\nHello.")); assert!(["../../key", "Go.command", "none.txt", "", "idea.txt"].iter().all(|n| made_text(&h, n).is_none()));
        // Only into a folder they handed over or named, only what was made here, and no program unless they press.
        assert!(keep(&h, "a", "Plan.docx", "Cakes", false).is_err()); crate::given::hand(&h, "a", &[out.join("Cakes").to_string_lossy().into()]); assert!(keep(&h, "a", "Plan.docx", "Cakes", false).is_ok());
        // "Next to the bill" is a place too; one of its own papers is none.
        std::fs::create_dir_all(out.join("Post")).unwrap(); std::fs::write(out.join("Post/bill.pdf"), "b").unwrap(); crate::given::hand(&h, "a", &[out.join("Post/bill.pdf").to_string_lossy().into()]);
        assert_eq!(keep(&h, "a", "Plan.docx", "bill.pdf", false).unwrap(), out.join("Post/Plan.docx")); assert!(keep(&h, "a", "Plan.docx", "nobody.pdf", false).is_err());
        for bad in ["../../key", "key", "gone.txt", "Go.command"] { assert!(keep(&h, "a", bad, "", false).is_err(), "{bad}"); }
        crate::given::hand(&h, &crate::herd::me(&h), &[out.join("idea.txt").to_string_lossy().into()]);
        let v = handle(&h, &json!({"t": "keep-made", "key": "", "names": ["Go.command"]})); assert_eq!((&v["ok"], &v["in"]), (&json!(true), &json!(there)), "{v}"); assert!(out.join("Go.command").is_file());
        // It is on the list of what was done, and goes back: while it is as it was put there, for the one here is kept.
        let put = || did(&h).into_iter().find(|d| d.2.starts_with("Saved Go.command in ")).map(|d| d.0);
        let id = put().unwrap(); std::fs::write(out.join("Go.command"), "theirs now").unwrap();
        assert!(handle(&h, &json!({"t": "file-back", "key": id}))["sentence"].as_str().is_some() && out.join("Go.command").is_file(), "changed by them: it stays");
        std::fs::remove_file(out.join("Go.command")).unwrap(); assert_eq!(handle(&h, &json!({"t": "keep-made", "key": "", "names": ["Go.command"]}))["ok"], true);
        let id = put().unwrap(); assert_eq!(handle(&h, &json!({"t": "file-back", "key": id}))["ok"], true); assert!(!out.join("Go.command").exists() && h.join("given/filled/Go.command").is_file());
        assert_eq!(handle(&h, &json!({"t": "keep-made", "key": "", "names": ["../../key"]}))["ok"], false);
        // Left for later: it waits until they say so, with its button; what was not made here waits nowhere.
        let later = |n: &str| for_later(&h, &["--for-later".into(), n.into()]);
        assert_eq!((later(r#"["../../key"]"#), later(r#"["Plan.docx","Note.txt"]"#), later(r#"["Note.txt"]"#)), (Some(1), Some(0), Some(0)));
        let v = crate::chat::inbox(&h); let one = |n: usize| v.iter().find(|i| i["files"].as_array().unwrap().len() == n).unwrap();
        assert_eq!((v.len(), one(2)["title"].as_str(), one(2)["read"].as_array().unwrap().len(), &one(2)["fixed"], &one(1)["fixed"]), (2, Some("Plan, Note"), 2, &json!(true), &Value::Null), "{v:?}");
        assert!(crate::chat::act(&h, one(1)["id"].as_str().unwrap(), "approve", None)); assert_eq!(crate::chat::inbox(&h).len(), 1);
        let _ = std::fs::remove_dir_all(&h); let _ = std::fs::remove_dir_all(&out);
    }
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
    fn a_mended_file_takes_the_place_of_theirs_only_after_a_yes() {
        let h = home("swap"); let d = h.join("Bills"); let made = h.join("given/filled"); std::fs::create_dir_all(&made).unwrap();
        std::fs::write(d.join("calc.py"), "old").unwrap(); std::fs::write(made.join("calc.py"), "mended").unwrap();
        crate::given::hand(&h, "a", &[d.to_string_lossy().into()]); crate::given::hand(&h, "b", &[d.to_string_lossy().into()]);
        let read = |p: &str| std::fs::read_to_string(d.join(p)).unwrap_or_default();
        let theirs = d.join("calc.py").to_string_lossy().into_owned();
        for bad in [json!({"made": "gone.py", "file": theirs}), json!({"made": "../../Bills/calc.py", "file": theirs}), json!({"made": "calc.py", "file": "/etc/hosts"})] { assert!(swap(&h, "a", "", &[bad]).is_err()); }
        let f = swap(&h, "a", "", &[json!({"made": "calc.py", "file": theirs})]).unwrap();
        assert_eq!((read("calc.py").as_str(), shown(&h, &f)["swap"].clone()), ("old", json!(true)));
        let v = handle(&h, &json!({"t": "file-yes", "key": f.id}));
        assert_eq!(v["sentence"], "In place. I keep yours as it was."); assert_eq!((read("calc.py").as_str(), read("calc before.py").as_str()), ("mended", ""), "nothing is left lying in their folder");
        assert_eq!(std::fs::read_to_string(crate::given::file(&h, "a", "calc before.py").unwrap()).unwrap(), "old", "and it can still be read");
        // Another raptr that was given the folder has the mended one under that name, not the old one set aside.
        assert!(crate::given::file(&h, "b", &theirs).is_some() && crate::given::file(&h, "b", "calc.py").is_some_and(|p| p.ends_with("calc.py")) && crate::given::file(&h, "b", "calc before.py").is_none());
        crate::given::hand(&h, "a", &[made.join("calc.py").to_string_lossy().into()]);
        assert_eq!(to_open(&h, &made.join("calc.py").to_string_lossy()), Some(d.clone()), "the button of the made file leads to where it lies now");
        assert_eq!(handle(&h, &json!({"t": "file-back", "key": f.id}))["ok"], true); assert!(crate::given::file(&h, "b", "calc.py").is_some());
        // A file dropped by itself: a changed one takes its place right there. Changed twice before the yes, it is still about theirs.
        let lone = std::env::temp_dir().join(format!("filing-lone-{}", std::process::id())); std::fs::create_dir_all(&lone).unwrap(); let lone = PathBuf::from(lone.canonicalize().unwrap().to_string_lossy().trim_start_matches(r"\\?\"));
        std::fs::write(lone.join("list.txt"), "a\nb\nc\nd\n").unwrap(); std::fs::write(made.join("list changed.txt"), "a\nB\nc\nd\n").unwrap(); std::fs::write(made.join("list changed 2.txt"), "a\nB\nc\n").unwrap();
        crate::given::hand(&h, "c", &[lone.join("list.txt").to_string_lossy().into()]);
        let one = swap(&h, "c", "", &[json!({"made": "list changed.txt", "file": "list.txt"})]).unwrap();
        assert_eq!(shown(&h, &one)["differs"], json!([[["-", "b"], ["+", "B"]]])); assert!(read_for(&h, "c", "[ChangeFile] {\"status\":\"success\",\"made\":\"list changed.txt\"}")[0].get("goes").is_none(), "one question is enough");
        let two = swap(&h, "c", "", &[json!({"made": "list changed 2.txt", "file": "list changed.txt"})]).unwrap();
        assert_eq!(shown(&h, &two)["differs"], json!([[["-", "b"], ["+", "B"], ["\u{2026}", ""], ["-", "d"]]])); assert_eq!(get(&h, &one.id).unwrap().state, "left");
        assert_eq!(handle(&h, &json!({"t": "file-yes", "key": two.id}))["ok"], true); assert_eq!((std::fs::read_to_string(lone.join("list.txt")).unwrap().as_str(), std::fs::read_dir(&lone).unwrap().count()), ("a\nB\nc\n", 1));
        assert_eq!(handle(&h, &json!({"t": "file-back", "key": two.id}))["ok"], true); assert_eq!(std::fs::read_to_string(lone.join("list.txt")).unwrap(), "a\nb\nc\nd\n"); let _ = std::fs::remove_dir_all(&lone);
        // After the second yes for one list it may be changed at once: only when they press that, only this file, not at night, no program.
        let lone = std::env::temp_dir().join(format!("filing-always-{}", std::process::id())); std::fs::create_dir_all(&lone).unwrap(); let lone = PathBuf::from(lone.canonicalize().unwrap().to_string_lossy().trim_start_matches(r"\\?\"));
        let list = lone.join("todo.txt"); std::fs::write(&list, "0").unwrap(); crate::given::hand(&h, "c", &[list.to_string_lossy().into()]);
        let change = |n: &str, job: &str| { std::fs::write(made.join(format!("todo {n}.txt")), n).unwrap(); swap(&h, "c", job, &[json!({"made": format!("todo {n}.txt"), "file": "todo.txt"})]).unwrap() };
        let press = |t: &str, f: &Filing| handle(&h, &json!({"t": t, "key": f.id}));
        let f = change("1", ""); assert!(!at_once(&h, &f)); assert_eq!(press("file-yes", &f)["always"], false); assert_eq!(press("file-always", &f)["ok"], false, "not offered yet");
        let f = change("2", ""); assert_eq!(press("file-yes", &f)["always"], true); assert_eq!(press("file-always", &f)["ok"], true); all_fresh(&h, Some("c"));
        let f = change("3", ""); assert!(at_once(&h, &f)); assert_eq!(std::fs::read_to_string(&list).unwrap(), "3");
        let v = all_fresh(&h, Some("c")); assert_eq!((v.len(), &v[0]["done"], &v[0]["differs"]), (1, &json!(true), &json!([[["-", "2"], ["+", "3"]]]))); assert!(all_fresh(&h, Some("c")).is_empty(), "once");
        let older = did(&h).into_iter().filter(|d| d.2 == "Changed todo.txt").collect::<Vec<_>>(); assert_eq!(older.iter().map(|d| d.5).collect::<Vec<_>>(), [true, false, false], "one after the other");
        assert!(press("file-back", &get(&h, &older[1].0).unwrap())["sentence"].as_str().unwrap().contains("newest change back first")); assert_eq!(std::fs::read_to_string(&list).unwrap(), "3");
        assert_eq!(press("file-back", &f)["sentence"], "Yours is back as it was."); assert_eq!(std::fs::read_to_string(&list).unwrap(), "2"); assert!(did(&h)[0].5);
        assert!(!at_once(&h, &change("4", "play-1")), "a job asks");
        assert!(ask_again(&h, &list.to_string_lossy()) && !at_once(&h, &change("5", ""))); let _ = std::fs::remove_dir_all(&lone);
        // Two proposals in one answer: both are shown.
        std::fs::write(d.join("other.txt"), "o").unwrap(); crate::given::hand(&h, "a", &[d.to_string_lossy().into()]);
        let f = swap(&h, "a", "", &[json!({"made": "calc.py", "file": theirs})]).unwrap(); propose(&h, "a", "", &[json!({"file": "other.txt", "folder": "Kept"})]).unwrap();
        assert_eq!(all_fresh(&h, Some("a")).len(), 2); assert!(all_fresh(&h, Some("a")).is_empty());
        handle(&h, &json!({"t": "file-yes", "key": f.id}));
        assert_eq!(handle(&h, &json!({"t": "file-back", "key": f.id}))["ok"], true); assert_eq!((read("calc.py").as_str(), read("calc before.py").as_str()), ("old", ""));
        // The person went on writing in it since: theirs stays, whole.
        let f = swap(&h, "a", "", &[json!({"made": "calc.py", "file": theirs})]).unwrap(); std::fs::write(d.join("calc.py"), "older and longer").unwrap();
        assert!(handle(&h, &json!({"t": "file-yes", "key": f.id}))["sentence"].as_str().unwrap().starts_with("Nothing changed")); assert_eq!(read("calc.py"), "older and longer");
        // Proposed by way of a link to this home, answered without it: the same home.
        #[cfg(unix)] {
            let l = h.with_file_name(format!("{}-link", h.file_name().unwrap().to_string_lossy())); let _ = std::fs::remove_file(&l); std::os::unix::fs::symlink(&h, &l).unwrap();
            let f = swap(&l, "a", "", &[json!({"made": "calc.py", "file": theirs})]).unwrap();
            assert_eq!(handle(&h, &json!({"t": "file-yes", "key": f.id}))["sentence"], "In place. I keep yours as it was."); assert_eq!(read("calc.py"), "mended");
            handle(&h, &json!({"t": "file-back", "key": f.id})); assert_eq!(read("calc.py"), "older and longer"); let _ = std::fs::remove_file(&l);
        }
        // Theirs never leaves its place, not for a moment: if the computer goes off in between, one of the two lies there.
        let (at, stop, gone) = (d.join("calc.py"), std::sync::atomic::AtomicBool::new(false), std::sync::atomic::AtomicUsize::new(0));
        std::thread::scope(|s| {
            s.spawn(|| while !stop.load(std::sync::atomic::Ordering::Relaxed) { if !at.exists() { gone.fetch_add(1, std::sync::atomic::Ordering::Relaxed); } });
            for _ in 0..20 {
                let f = swap(&h, "a", "", &[json!({"made": "calc.py", "file": theirs})]).unwrap(); handle(&h, &json!({"t": "file-yes", "key": f.id})); assert_eq!(read("calc.py"), "mended");
                handle(&h, &json!({"t": "file-back", "key": f.id})); assert_eq!(read("calc.py"), "older and longer");
            }
            stop.store(true, std::sync::atomic::Ordering::Relaxed);
        });
        assert_eq!(gone.into_inner(), 0, "times that the file was not there");
        // It did go off in between: both lie there, and it is still theirs. Put back tidies up.
        let f = swap(&h, "a", "", &[json!({"made": "calc.py", "file": theirs})]).unwrap(); let mut half = get(&h, &f.id).unwrap();
        std::fs::create_dir_all(Path::new(&half.moves[0].to).parent().unwrap()).unwrap(); std::fs::copy(d.join("calc.py"), &half.moves[0].to).unwrap();
        half.state = "moved".into(); for m in &mut half.moves { m.done = true; } save(&h, &half).unwrap();
        assert_eq!(back(&h, &f.id), Some((2, 0))); assert_eq!(read("calc.py"), "older and longer"); assert!(made.join("calc.py").is_file() && !Path::new(&half.moves[0].to).exists());
        // Mine is gone at the last moment: theirs goes back to its name.
        let f = swap(&h, "a", "", &[json!({"made": "calc.py", "file": theirs})]).unwrap(); std::fs::remove_file(made.join("calc.py")).unwrap();
        handle(&h, &json!({"t": "file-yes", "key": f.id})); assert_eq!((read("calc.py").as_str(), read("calc before.py").as_str()), ("older and longer", ""));
        let _ = std::fs::remove_dir_all(&h);
    }
    #[test]
    fn every_photo_of_a_folder_gets_a_name() {
        let h = home("names"); let d = h.join("Bills"); std::fs::create_dir_all(d.join("Lake")).unwrap();
        for n in ["IMG_20260712_1.jpg", "IMG_20260712_2.jpg", "Lake/IMG_20260713_3.JPG", "note.txt"] { std::fs::write(d.join(n), "x").unwrap(); }
        crate::given::hand(&h, "a", &[d.to_string_lossy().into()]);
        let p = |n: &str| d.join(n).to_string_lossy().into_owned();
        let names = [json!([p("IMG_20260712_1.jpg"), "Boat"]), json!([p("IMG_20260712_2.jpg"), "Boat"]), json!([p("Lake/IMG_20260713_3.JPG"), "../Tent: night"]), json!([p("note.txt"), "Pine School - Note", true]), json!(["/etc/hosts", "x"])];
        let (f, told) = named(&h, "a", "", "Bills", &names, "").unwrap();
        assert_eq!(told["some of them"], json!([["IMG_20260712_1.jpg", "2026-07-12 Boat.jpg"], ["IMG_20260712_2.jpg", "2026-07-12 Boat (2).jpg"], ["IMG_20260713_3.JPG", "2026-07-13 Tent- night.JPG"], ["note.txt", "Pine School - Note.txt"]]));
        assert_eq!(handle(&h, &json!({"t": "file-yes", "key": f.id}))["sentence"], "Renamed 4 files.");
        assert!(d.join("Lake/2026-07-13 Tent- night.JPG").is_file() && d.join("Pine School - Note.txt").is_file());
        assert!(named(&h, "b", "", "Bills", &names, "").is_err(), "nobody gave it to another one");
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
        // Files named by themselves, without the folder they lie in: into a new one beside them, and never out of there.
        let lone = h.with_file_name(format!("{}-lone", h.file_name().unwrap().to_string_lossy())); std::fs::create_dir_all(&lone).unwrap(); let lone = lone.canonicalize().unwrap();
        for n in ["a.txt", "b.txt", "c.txt"] { std::fs::write(lone.join(n), n).unwrap(); }
        crate::given::hand(&h, "a", &["a.txt", "b.txt"].map(|n| lone.join(n).to_string_lossy().into_owned()));
        assert!(propose(&h, "a", "", &[json!({"file": "c.txt", "folder": "old-notes"})]).is_err() && propose(&h, "a", "", &[json!({"file": "a.txt", "folder": "../x"})]).is_err());
        let f = propose(&h, "a", "", &[json!({"file": "a.txt", "folder": "old-notes"}), json!({"file": "b.txt", "folder": "old-notes"})]).unwrap();
        assert_eq!(handle(&h, &json!({"t": "file-yes", "key": f.id}))["sentence"], "Moved 2 files.");
        assert!(lone.join("old-notes/a.txt").is_file() && lone.join("old-notes/b.txt").is_file() && lone.join("c.txt").is_file());
        assert_eq!(handle(&h, &json!({"t": "file-back", "key": f.id}))["sentence"], "Put back 2 files."); assert!(lone.join("a.txt").is_file() && !lone.join("old-notes").exists());
        let _ = std::fs::remove_dir_all(&lone);
        let _ = std::fs::remove_dir_all(&h);
    }

    #[test]
    fn a_whole_folder_by_day_and_back() {
        let h = home("whole"); let d = h.join("Bills"); std::fs::create_dir_all(d.join("Old")).unwrap(); std::fs::write(d.join("Old/x.jpg"), "x").unwrap();
        // A photo with the day in it, as cameras write it, and one that only looks like one.
        let mut exif = b"\xff\xd8\xff\xe1\0\0Exif\0\0".to_vec();
        for n in [&b"II*\0\x08\0\0\0"[..], b"\x01\0\x69\x87\x04\0\x01\0\0\0\x1a\0\0\0\0\0\0\0", b"\x01\0\x03\x90\x02\0\x14\0\0\0\x2c\0\0\0\0\0\0\0", b"2026:07:12 10:05:00\0"] { exif.extend_from_slice(n); }
        std::fs::write(d.join("IMG_1.jpg"), &exif).unwrap(); std::fs::write(d.join("cut.jpg"), &exif[..40]).unwrap();
        for n in 0..260 { std::fs::write(d.join(format!("IMG_202607{:02}_{n:06}.jpg", 13 + n % 3)), "p").unwrap(); }
        for n in [".hidden", "film.mov.part"] { std::fs::write(d.join(n), "x").unwrap(); }
        assert!(propose_all(&h, "a", "", "Bills", "day").is_err(), "nobody gave it");
        assert!(crate::given::hand(&h, "a", &[d.to_string_lossy().into()])[0].contains("FileAway"), "too many to read, and still to be sorted");
        assert!(propose_all(&h, "a", "", "Bills", "smell").is_err() && propose_all(&h, "b", "", "Bills", "day").is_err());
        let (f, told) = propose_all(&h, "a", "", "bills", "day").unwrap();
        assert_eq!((f.moves.len(), &told["into"]["2026-07-12"], &told["into"]["2026-07-13"], &told["days were read"]["from the name"]), (262, &json!(1), &json!(87), &json!(260)), "{told}");
        assert!(!d.join("2026-07-12").exists());
        assert_eq!(handle(&h, &json!({"t": "file-yes", "key": f.id}))["sentence"], "Moved 262 files.");
        assert!(d.join("2026-07-12/IMG_1.jpg").exists() && d.join("Old/x.jpg").exists() && d.join(".hidden").exists() && d.join("film.mov.part").exists());
        assert!(propose_all(&h, "a", "", "Bills", "day").unwrap_err().contains("No files lie right in"));
        assert_eq!(handle(&h, &json!({"t": "file-back", "key": f.id}))["sentence"], "Put back 262 files."); assert!(d.join("IMG_1.jpg").exists() && !d.join("2026-07-12").exists());
        // To look at: those of one day, as many as go on an overview, and they are handed over by that.
        let (few, n) = photos(&h, "a", "Bills", "2026-07-13", 3).unwrap(); assert_eq!((few.len(), n), (87 - 72, 87));
        assert!(crate::given::was_given(&h, &few[0]) && photos(&h, "b", "Bills", "*", 1).is_err());
        assert_eq!(photos(&h, "a", "Bills", "*", 1).map(|(f, n)| (f.len(), n)), Ok((36, 263)), "also what lies in a folder in it");
        let (_, told) = propose_all(&h, "a", "", "Bills", "kind").unwrap(); assert_eq!(told["into"], json!({"Pictures": 262}));
        assert_eq!(propose_all(&h, "a", "", "Bills", "month").unwrap().1["into"]["2026-07"].as_u64().unwrap() >= 261, true);
        for (w, is) in [("2026-07-12 bill", Some("2026-07-12")), ("Screenshot 2026-13-12", None), ("a 120260712", None), ("202607123", None), ("Müller_20260712", Some("2026-07-12")), ("2026-0712", None)] { assert_eq!(day_in(w).as_deref(), is, "{w}"); }
        let _ = std::fs::remove_dir_all(&h);
    }

    #[test]
    fn what_is_there_twice_goes_into_a_folder_of_its_own() {
        let h = home("doubles"); let d = h.join("Bills"); std::fs::create_dir_all(d.join("Old")).unwrap();
        for (n, w) in [("bill.pdf", "water 1"), ("bill (1).pdf", "water 1"), ("Old/bill.pdf", "water 1"), ("other.pdf", "water 2"), ("empty.txt", ""), ("empty 2.txt", "")] { std::fs::write(d.join(n), w).unwrap(); }
        crate::given::hand(&h, "a", &[d.to_string_lossy().into()]);
        let (f, told) = propose_all(&h, "a", "", "Bills", "doubles").unwrap();
        assert_eq!((f.moves.len(), told["same byte for byte"][0]["stays"].as_str()), (2, Path::new("Old").join("bill.pdf").to_str()), "{told}");
        let (k, told) = propose_all(&h, "a", "", "Bills", "kind").unwrap();   // the rest, while the doubles wait
        assert!(k.moves.len() == 3 && told["not in it"].as_str().unwrap().starts_with("2 that are there twice"), "{told}");
        assert_eq!(handle(&h, &json!({"t": "file-no", "key": k.id}))["ok"], true);
        assert_eq!(handle(&h, &json!({"t": "file-yes", "key": f.id}))["sentence"], "Moved 2 files.");
        assert!(d.join("Old/bill.pdf").exists() && !d.join("bill.pdf").exists() && d.join("other.pdf").exists() && d.join("empty 2.txt").exists() && d.join("Doubles/bill (1).pdf").exists() && std::fs::read_dir(d.join("Doubles")).unwrap().count() == 2);
        assert!(propose_all(&h, "a", "", "Bills", "doubles").unwrap_err().contains("byte for byte"));
        assert_eq!(handle(&h, &json!({"t": "file-back", "key": f.id}))["sentence"], "Put back 2 files."); assert!(d.join("bill.pdf").exists() && !d.join("Doubles").exists());
        let _ = std::fs::remove_dir_all(&h);
    }

    #[test]
    fn of_photos_that_look_alike_the_person_says_which_stay() {
        let h = home("alike"); let d = h.join("Bills"); let at = |n: &str| d.join(n);
        for n in ["a1.jpg", "a2.jpg", "b1.jpg", "b2.jpg", "b3.jpg"] { std::fs::write(at(n), n).unwrap(); }
        crate::given::hand(&h, "a", &[d.to_string_lossy().into()]);
        let one = |n: &str, goes: bool| One { mv: Move { from: at(n).to_string_lossy().into(), to: at("Alike").join(n).to_string_lossy().into(), size: 6, done: false }, goes };
        let sets = vec![vec![one("a1.jpg", false), one("a2.jpg", true)], vec![one("b1.jpg", false), one("b2.jpg", true), one("b3.jpg", true)]];
        let mut f = asked(&h, "a", "", goes(&sets), "alike").unwrap(); f.alike = sets; save(&h, &f).unwrap();
        let v = shown(&h, &f);
        assert_eq!((v["moves"].as_array().unwrap().len(), v["alike"][1][0].clone(), v["alike"][1][2].clone()), (3, json!({"name": "b1.jpg", "goes": false}), json!({"name": "b3.jpg", "goes": true})));
        assert_eq!(handle(&h, &json!({"t": "file-pics", "key": f.id, "set": 9}))["ok"], false);
        assert_eq!(handle(&h, &json!({"t": "file-pics", "key": f.id, "set": 1}))["pictures"].as_array().unwrap().len(), 3);
        // They keep both of the first, and of the second the last one. A number that is not there does nothing.
        assert_eq!(handle(&h, &json!({"t": "file-yes", "key": f.id, "goes": [2, 3, 99]}))["sentence"], "Moved 2 files.");
        assert!(at("a1.jpg").exists() && at("a2.jpg").exists() && at("b3.jpg").exists() && at("Alike/b1.jpg").exists() && at("Alike/b2.jpg").exists());
        assert_eq!(handle(&h, &json!({"t": "file-back", "key": f.id}))["sentence"], "Put back 2 files.");
        assert!(at("b1.jpg").exists() && !at("Alike").exists());
        if !cfg!(target_os = "macos") { assert!(propose_all(&h, "a", "", "Bills", "alike").unwrap_err().contains("only on a Mac")); }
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
