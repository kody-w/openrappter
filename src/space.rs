//! Tidy's heavy work in Rust (rule 3781, the rust-anything way): measuring the safe kinds of space a person can free.
//! The Python original (controllers/tidy/lungs.py) stays as the entry and the fallback: it calls `--tidy-offers`, and
//! takes this answer only when it is a sure one. Anything odd (a time limit hit, a folder it cannot read) is handed back
//! with `"handback": true`, and the original measures it unchanged. Never reads a file's contents: names, sizes, times.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

const DAY: u64 = 86_400;
const INSTALLERS: &[&str] = &[".dmg", ".pkg", ".msi", ".exe", ".iso", ".msix", ".appinstaller"];

/// One kind of safe space: its name, the folder, the words people read, and the age rule (0 = everything in it).
pub struct Kind { pub what: &'static str, pub path: PathBuf, pub words: &'static str, pub days: u64 }

/// The same kinds, in the same order, as the original. `temp` is the temp folder the original would look at.
pub fn kinds(root: &Path, temp: &Path) -> Vec<Kind> {
    let mut out = vec![];
    if cfg!(windows) {
        if let Ok(rd) = std::fs::read_dir(r"C:\$Recycle.Bin") {
            for e in rd.flatten() { if std::fs::read_dir(e.path()).is_ok() { out.push(Kind { what: "recycle", path: e.path(), words: "the Recycle Bin", days: 0 }); } }
        }
        for rel in [["AppData", "Local", "Google", "Chrome", "User Data", "Default", "Cache"], ["AppData", "Local", "Microsoft", "Edge", "User Data", "Default", "Cache"]] {
            let p = rel.iter().fold(root.to_path_buf(), |p, r| p.join(r));
            if p.is_dir() { out.push(Kind { what: "browser-caches", path: p, words: "browser caches (the browser makes them again)", days: 0 }); }
        }
    } else {
        let t = root.join(".Trash");
        if t.is_dir() { out.push(Kind { what: "trash", path: t, words: "the Trash", days: 0 }); }
        let c = if cfg!(target_os = "macos") { root.join("Library").join("Caches") } else { root.join(".cache") };
        if c.is_dir() { out.push(Kind { what: "caches", path: c, words: "the app caches (apps make these again when they need them)", days: 0 }); }
    }
    if temp.is_dir() { out.push(Kind { what: "old-temp", path: temp.to_path_buf(), words: "files in the temp folder that nobody changed in 7 days", days: 7 }); }
    let dl = root.join("Downloads");
    if dl.is_dir() { out.push(Kind { what: "old-installers", path: dl, words: "installers in Downloads that nobody opened in 30 days", days: 30 }); }
    out
}

fn age_ok(m: &std::fs::Metadata, cut: SystemTime, also_opened: bool) -> bool {
    let changed = m.modified().map(|t| t < cut).unwrap_or(false);
    let opened = !also_opened || m.accessed().map(|t| t < cut).unwrap_or(false);
    changed && opened
}

/// Bytes under a folder (never following links). None when the time ran out: the original then measures it.
fn size_of(p: &Path, stop: Instant) -> Option<u64> {
    let mut total = 0u64; let mut stack = vec![p.to_path_buf()];
    while let Some(d) = stack.pop() {
        if Instant::now() > stop { return None; }
        let Ok(rd) = std::fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            let Ok(m) = e.path().symlink_metadata() else { continue };
            if m.is_dir() { stack.push(e.path()); } else { total += m.len(); }
        }
    }
    Some(total)
}

/// The items of a kind the original would count: everything, or the old ones (installers: old by change and by open).
fn items(k: &Kind, now: SystemTime) -> Vec<PathBuf> {
    let Ok(rd) = std::fs::read_dir(&k.path) else { return vec![] };
    let cut = now - Duration::from_secs(k.days * DAY);
    rd.flatten().filter_map(|e| {
        let p = e.path(); let m = p.symlink_metadata().ok()?;
        match k.what {
            "old-temp" => (age_ok(&m, cut, false) && own(&m)).then_some(p),
            "old-installers" => {
                let n = p.to_string_lossy().to_lowercase();
                (m.is_file() && INSTALLERS.iter().any(|x| n.ends_with(x)) && age_ok(&m, cut, true)).then_some(p)
            }
            _ => Some(p),
        }
    }).collect()
}

#[cfg(unix)]
fn own(m: &std::fs::Metadata) -> bool { use std::os::unix::fs::MetadataExt; extern "C" { fn getuid() -> u32; } m.uid() == unsafe { getuid() } }
#[cfg(not(unix))]
fn own(_m: &std::fs::Metadata) -> bool { true }

/// The offers: each kind with at least 1 megabyte, kinds merged, biggest first. `handback` when any count was cut short.
pub fn offers(root: &Path, temp: &Path, limit: Duration) -> Value {
    let ks = kinds(root, temp); let now = SystemTime::now();
    let share = limit / (ks.len().max(1) as u32);
    let mut out: Vec<Value> = vec![]; let mut handback = false;
    for k in &ks {
        let stop = Instant::now() + share; let mut n = 0u64;
        for p in items(k, now) {
            let m = match p.symlink_metadata() { Ok(m) => m, Err(_) => continue };
            if m.is_dir() { match size_of(&p, stop) { Some(b) => n += b, None => { handback = true; break } } } else { n += m.len(); }
        }
        if let Some(prev) = out.iter_mut().find(|o| o["what"] == json!(k.what)) {
            let b = prev["bytes"].as_u64().unwrap_or(0) + n; prev["bytes"] = json!(b); continue;
        }
        if n >= 1_000_000 { out.push(json!({"what": k.what, "words": k.words, "bytes": n, "folder": k.path.to_string_lossy()})); }
    }
    out.sort_by(|a, b| b["bytes"].as_u64().cmp(&a["bytes"].as_u64()));
    json!({"offers": out, "handback": handback, "by": "rust"})
}

/// `openrappter --tidy-offers <root> <temp> [seconds]`: prints the offers as one JSON line. Read only.
pub fn cli(args: &[String]) -> Option<i32> {
    let i = args.iter().position(|a| a == "--tidy-offers")?;
    let (Some(root), Some(temp)) = (args.get(i + 1), args.get(i + 2)) else { eprintln!("usage: --tidy-offers <root> <temp> [seconds]"); return Some(2) };
    let secs = args.get(i + 3).and_then(|s| s.parse::<u64>().ok()).unwrap_or(30);
    println!("{}", offers(Path::new(root), Path::new(temp), Duration::from_secs(secs)));
    Some(0)
}
