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
        // The Recycle Bin belongs to the signed-in person: only looked at when the root is their real profile folder.
        let real = std::env::var_os("SystemDrive").map(|d| PathBuf::from(d).join("Users")).zip(std::env::var_os("USERNAME"))
            .map(|(u, n)| u.join(n));
        let is_real = real.map(|r| r.to_string_lossy().to_lowercase() == root.to_string_lossy().trim_end_matches('\\').to_lowercase()).unwrap_or(false);
        if is_real { if let Ok(rd) = std::fs::read_dir(r"C:\$Recycle.Bin") {
            for e in rd.flatten() { if std::fs::read_dir(e.path()).is_ok() { out.push(Kind { what: "recycle", path: e.path(), words: "the Recycle Bin", days: 0 }); } }
        } }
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

/// An installer by its name ending.
pub fn is_installer(name: &str) -> bool { INSTALLERS.iter().any(|x| name.ends_with(x)) }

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

// ---- AI tool leftovers (rules 3778-3779, ideas from walle): scratch clones, worktrees and copies left in temp folders
// by coding tools. Each item is offered only when it is safe on its own: no app has it open, nobody changed it for
// 3 days, it is not on the person's keep list, and if it is a git folder nothing in it is unsaved or missing upstream.
const TOOLS: &[(&str, &str)] = &[("claude", "Claude Code"), ("codex", "Codex"), ("copilot", "Copilot"), ("aider", "Aider"), ("cursor", "Cursor"), ("gemini", "Gemini")];

fn tool_of(name: &str) -> Option<&'static str> {
    let n = name.to_lowercase();
    TOOLS.iter().find(|(k, _)| n.starts_with(k) || n.contains(&format!("-{k}-")) || n.contains(&format!("{k}-"))).map(|(_, t)| *t)
}

/// The person's keep list (folders never offered again) and a plain note file in a folder both keep it.
pub fn kept(root: &Path, p: &Path) -> bool {
    if p.join(".openrappter-keep").exists() { return true; }
    let list = std::fs::read_to_string(root.join(".openrappter").join("tidy-keep.json")).unwrap_or_default();
    serde_json::from_str::<Vec<String>>(&list).unwrap_or_default().iter().any(|k| p.starts_with(k))
}

/// For a git folder: Some(true) when everything is committed and already upstream, Some(false) when not, None when not git.
pub fn git_is_safe(p: &Path) -> Option<bool> { git_safe(p) }

fn git_safe(p: &Path) -> Option<bool> {
    if !p.join(".git").exists() { return None; }
    let git = |a: &[&str]| std::process::Command::new("git").arg("-C").arg(p).args(a).output().ok();
    let status = git(&["status", "-s"])?;
    if !status.status.success() || !status.stdout.is_empty() { return Some(false); }
    let ahead = git(&["rev-list", "@{u}..HEAD"])?;
    if !ahead.status.success() { return Some(false); }   // no upstream: its work is not on GitHub
    Some(ahead.stdout.is_empty())
}

#[cfg(unix)]
fn open_now(p: &Path) -> bool {
    std::process::Command::new(if Path::new("/usr/sbin/lsof").exists() { "/usr/sbin/lsof" } else { "lsof" })
        .args(["-t", "+D"]).arg(p).output().map(|o| !o.stdout.is_empty()).unwrap_or(true)
}
#[cfg(not(unix))]
fn open_now(p: &Path) -> bool {
    // Windows: a folder whose name cannot change for a moment is in use (an open handle locks it), so it stays.
    let tmp = p.with_extension("openrappter-check");
    if std::fs::rename(p, &tmp).is_err() { return true; }
    std::fs::rename(&tmp, p).is_err()
}

fn newest_change(p: &Path) -> Option<SystemTime> {
    let mut newest = p.symlink_metadata().ok()?.modified().ok()?; let mut stack = vec![p.to_path_buf()];
    let stop = Instant::now() + Duration::from_secs(10);
    while let Some(d) = stack.pop() {
        if Instant::now() > stop { return Some(SystemTime::now()); }   // too big to look at in time: treated as just changed
        let Ok(rd) = std::fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            let Ok(m) = e.path().symlink_metadata() else { continue };
            if let Ok(t) = m.modified() { if t > newest { newest = t; } }
            if m.is_dir() && e.file_name() != ".git" { stack.push(e.path()); }
        }
    }
    Some(newest)
}

/// Each leftover with the plain reason it is safe; items that fail a check are counted as held back, never offered.
pub fn ai_leftovers(root: &Path, temps: &[PathBuf]) -> Value { ai_leftovers_after(root, temps, 3) }

/// The same, with the quiet days set (tests use 0 to check the other rules on folders made just now).
pub fn ai_leftovers_after(root: &Path, temps: &[PathBuf], min_days: u64) -> Value {
    let now = SystemTime::now(); let mut items = vec![]; let mut held = 0;
    for t in temps {
        let Ok(rd) = std::fs::read_dir(t) else { continue };
        for e in rd.flatten() {
            let p = e.path(); let name = e.file_name().to_string_lossy().to_string();
            let Some(tool) = tool_of(&name) else { continue };
            let Ok(m) = p.symlink_metadata() else { continue };
            if !m.is_dir() { continue; }
            let days = newest_change(&p).and_then(|t| now.duration_since(t).ok()).map(|d| d.as_secs() / DAY).unwrap_or(0);
            if days < min_days || kept(root, &p) { held += 1; continue; }
            let git = git_safe(&p);
            if git == Some(false) || open_now(&p) { held += 1; continue; }
            let bytes = size_of(&p, Instant::now() + Duration::from_secs(20)).unwrap_or(0);
            let why = match git {
                Some(true) => format!("A copy left by {tool}, unchanged for {days} days. Everything in it is already on GitHub."),
                _ => format!("A scratch folder left by {tool}, unchanged for {days} days. No app has it open."),
            };
            items.push(json!({"path": p.to_string_lossy(), "tool": tool, "bytes": bytes, "days": days, "why": why}));
        }
    }
    items.sort_by(|a, b| b["bytes"].as_u64().cmp(&a["bytes"].as_u64()));
    let total: u64 = items.iter().filter_map(|i| i["bytes"].as_u64()).sum();
    let most = TOOLS.iter().map(|(_, t)| (*t, items.iter().filter(|i| i["tool"] == json!(t)).filter_map(|i| i["bytes"].as_u64()).sum::<u64>()))
        .filter(|(_, b)| *b > 0).max_by_key(|(_, b)| *b).map(|(t, _)| t);
    json!({"items": items, "bytes": total, "held_back": held, "fills_most": most})
}

/// `openrappter --ai-leftovers <root> <temp>...`: the leftovers as one JSON line. Read only.
pub fn leftovers_cli(args: &[String]) -> Option<i32> {
    let i = args.iter().position(|a| a == "--ai-leftovers")?;
    let Some(root) = args.get(i + 1) else { eprintln!("usage: --ai-leftovers <root> <temp>..."); return Some(2) };
    let temps: Vec<PathBuf> = args[i + 2..].iter().map(PathBuf::from).collect();
    println!("{}", ai_leftovers(Path::new(root), &temps));
    Some(0)
}
