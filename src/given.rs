//! The files a person hands over: dropped on the window, pasted into it, or named by their path in what they say.
//!
//! Only these can be read (`agents/read_file_agent.py`, the ReadFile ability), and only by the raptr they were given to and
//! the long jobs it began. The list is `<home>/mind/given.json`. What has no file of its own (a pasted picture) is kept in
//! `<home>/given/`. PDFs and pictures are read here, on this Mac, by `openrappter --words-in <file>`.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

const KEPT: usize = 400;
/// The most files one folder brings along.
const IN_A_FOLDER: usize = 100;
/// The largest thing that may be pasted or dropped without a file of its own.
pub const MOST: usize = 40 * 1024 * 1024;
static ONE: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn list(home: &Path) -> PathBuf { home.join("mind").join("given.json") }

/// The files in a folder that was handed over, and in those right inside it: nothing hidden, by name. None when it holds too
/// many to have been meant: a whole home, a whole disk.
fn in_folder(d: &Path) -> Option<Vec<PathBuf>> {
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
    let mut all: Vec<Value> = std::fs::read(list(home)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    let mut names = vec![];
    for f in files {
        let Ok(p) = std::fs::canonicalize(f) else { continue };
        let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let some = if p.is_file() { names.push(name); vec![p] } else if p.is_dir() {
            match in_folder(&p) {
                Some(v) if !v.is_empty() => { names.push(format!("the folder {name} with {} file{}", v.len(), if v.len() == 1 { "" } else { "s" })); v }
                Some(_) => { names.push(format!("the folder {name}, which is empty")); vec![] }
                None => { names.push(format!("the folder {name}, which holds over {IN_A_FOLDER} files: too many to read, so ask for the ones that matter")); vec![] }
            }
        } else { continue };
        for p in some {
            // As the person knows it: without Windows' long form.
            let path = p.to_string_lossy().trim_start_matches(r"\\?\").to_string();
            all.retain(|g| !(g["path"] == path.as_str() && g["to"] == to));
            all.push(json!({"path": path, "to": to, "at": crate::jobs::now()}));
        }
    }
    if names.is_empty() { return names; }
    let from = all.len().saturating_sub(KEPT);
    let _ = std::fs::create_dir_all(home.join("mind"));
    if let Err(e) = crate::kept::write_private(&list(home), Value::from(all.split_off(from)).to_string().as_bytes()) { eprintln!("could not note what was handed over: {e}"); }
    names
}

/// The files that words name by their path: `~/Downloads/quote.pdf`, `/Users/me/a.txt`, or in quotes when it has spaces.
pub fn named(words: &str) -> Vec<String> {
    let home = crate::needs::home();
    let whole = |w: &str| -> Option<String> {
        let p = match w.strip_prefix("~/") { Some(r) => home.join(r), None => PathBuf::from(w) };
        (p.is_absolute() && p.is_file()).then(|| p.to_string_lossy().into_owned())
    };
    let quoted = words.split(['"', '\'', '`']).skip(1).step_by(2).map(str::to_string);
    let plain = words.split_whitespace().map(|w| w.trim_matches(|c: char| "\"'`,;:!?()".contains(c)).to_string());
    let mut out: Vec<String> = vec![];
    for w in quoted.chain(plain) { if let Some(p) = whole(&w).or_else(|| whole(w.trim_end_matches('.'))) { if !out.contains(&p) { out.push(p); } } }
    out.truncate(10);
    out
}

/// What it is told with the question, so that it looks before it speaks.
pub fn note(names: &[String]) -> String { format!("the person handed you with this: {}. Read it with ReadFile before you say what is in it", names.join("; ").replace(['(', ')'], "")) }

/// Something pasted or dropped that has no file of its own: kept, and its path.
pub fn keep(home: &Path, name: &str, b64: &str) -> Option<String> {
    if b64.len() > MOST / 3 * 4 + 4 { return None; }
    let bytes = crate::ui_page::b64_decode(b64).filter(|b| !b.is_empty())?;
    let clean: String = name.rsplit(['/', '\\']).next().unwrap_or("").chars().filter(|c| c.is_alphanumeric() || " ._-".contains(*c)).take(80).collect();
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

/// `openrappter --words-in <file>`: the words in a PDF or a picture. 0 with the words, else 1 with why not.
/// `openrappter --picture-in <file> <copy.jpg>`: a small copy of a picture, with nothing in it but the picture.
pub fn cli(args: &[String]) -> Option<i32> {
    if let Some(i) = args.iter().position(|a| a == "--picture-in") {
        return Some(match (args.get(i + 1), args.get(i + 2)) { (Some(from), Some(to)) if crate::senses::picture_in(Path::new(from), Path::new(to)) => 0, _ => 1 });
    }
    let i = args.iter().position(|a| a == "--words-in")?;
    let r = args.get(i + 1).ok_or_else(|| "Which file?".to_string()).and_then(|f| crate::senses::words_in(Path::new(f)));
    let (words, code) = match r { Ok(w) => (w, 0), Err(e) => (e, 1) };
    println!("{words}");
    Some(code)
}

#[cfg(test)]
mod tests {
    use super::*;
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
        assert_eq!(v.iter().filter(|g| g["to"] == "c").map(|g| Path::new(g["path"].as_str().unwrap()).file_name().unwrap().to_str().unwrap()).collect::<Vec<_>>(), ["c.txt", "a.txt", "b.txt"]);
        let many = h.join("many"); std::fs::create_dir_all(&many).unwrap();
        for i in 0..=IN_A_FOLDER { std::fs::write(many.join(i.to_string()), "1").unwrap(); }
        assert!(hand(&h, "d", &[many.to_string_lossy().into()])[0].contains("too many to read") && !std::fs::read_to_string(list(&h)).unwrap().contains("/many/"));
        assert!(named("what is in quote.txt or /not/there.pdf?").is_empty());
        let kept = keep(&h, "../../../x: my shot.png", "aGk=").unwrap();
        assert!(kept.ends_with("x my shot.png") && Path::new(&kept).starts_with(h.join("given")) && std::fs::read(&kept).unwrap() == b"hi", "{kept}");
        assert!(keep(&h, "x", "").is_none() && keep(&h, "x", "no!").is_none() && keep(&h, "", "aGk=").unwrap().ends_with("pasted"));
        assert!(note(&["a (1).pdf".into()]).contains("a 1.pdf"));
        let _ = std::fs::remove_dir_all(&h);
    }
}
