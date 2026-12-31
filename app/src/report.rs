//! Tidy's groundwork (rule 3808): ONE full scan, done ahead of time, offer-only. Every candidate is listed with its size,
//! the plain reason it could go, its safety checks (in use, changed recently, work not on GitHub) and whether it can be
//! put back. Nothing is removed here. The person sorts the report afterwards: clear vs leave alone, per item or group.
//! Names, sizes and times only: never a file's contents.
use crate::space::{ai_leftovers_after, kept, kinds};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

const DAY: u64 = 86_400;

fn size_of(p: &Path, stop: Instant) -> u64 {
    let Ok(m) = p.symlink_metadata() else { return 0 };
    if !m.is_dir() { return m.len(); }
    let mut total = 0; let mut stack = vec![p.to_path_buf()];
    while let Some(d) = stack.pop() {
        if Instant::now() > stop { break; }
        let Ok(rd) = std::fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            let Ok(m) = e.path().symlink_metadata() else { continue };
            if m.is_dir() { stack.push(e.path()); } else { total += m.len(); }
        }
    }
    total
}

fn days_since_change(p: &Path, now: SystemTime) -> u64 {
    p.symlink_metadata().ok().and_then(|m| m.modified().ok()).and_then(|t| now.duration_since(t).ok()).map(|d| d.as_secs() / DAY).unwrap_or(0)
}

/// The extra kinds, beyond the everyday ones: build and package caches and old phone backups. Each is safe by kind
/// (tools fetch or build them again), and each still passes the per-item checks.
fn extra_kinds(root: &Path) -> Vec<(&'static str, PathBuf, &'static str, bool, u64)> {
    // (kind, folder, reason, one item per child folder?, older than N days)
    let mut out = vec![];
    let j = |rel: &[&str]| rel.iter().fold(root.to_path_buf(), |p, r| p.join(r));
    let mut add = |k, p: PathBuf, why, per_child, days| if p.is_dir() { out.push((k, p, why, per_child, days)) };
    add("xcode-build", j(&["Library", "Developer", "Xcode", "DerivedData"]), "Xcode build files. Xcode makes them again on the next build.", true, 14);
    add("ios-backups", j(&["Library", "Application Support", "MobileSync", "Backup"]), "An old phone backup that nobody changed in 6 months.", true, 180);
    add("npm-cache", j(&[".npm", "_cacache"]), "The npm download cache. npm fetches what it needs again.", false, 0);
    add("npm-cache", j(&["AppData", "Local", "npm-cache"]), "The npm download cache. npm fetches what it needs again.", false, 0);
    add("pip-cache", j(&["Library", "Caches", "pip"]), "The pip download cache. pip fetches what it needs again.", false, 0);
    add("pip-cache", j(&[".cache", "pip"]), "The pip download cache. pip fetches what it needs again.", false, 0);
    add("pip-cache", j(&["AppData", "Local", "pip", "Cache"]), "The pip download cache. pip fetches what it needs again.", false, 0);
    add("cargo-cache", j(&[".cargo", "registry", "cache"]), "The Rust download cache. cargo fetches what it needs again.", false, 0);
    out
}

fn reason_for(kind: &str) -> &'static str {
    match kind {
        "trash" => "In the Trash already.",
        "recycle" => "In the Recycle Bin already.",
        "caches" => "An app cache. The app makes it again when it needs it.",
        "browser-caches" => "A browser cache. The browser makes it again.",
        "old-temp" => "A temp file nobody changed in 7 days.",
        "old-installers" => "An installer nobody opened in 30 days.",
        _ => "Safe by kind.",
    }
}

#[cfg(unix)]
fn in_use(p: &Path) -> bool {
    let lsof = if Path::new("/usr/sbin/lsof").exists() { "/usr/sbin/lsof" } else { "lsof" };
    let mut c = std::process::Command::new(lsof); c.arg("-t");
    if p.is_dir() { c.arg("+D"); }
    c.arg(p).output().map(|o| !o.stdout.is_empty()).unwrap_or(false)
}
#[cfg(not(unix))]
fn in_use(p: &Path) -> bool {
    let tmp = p.with_extension("openrappter-check");
    if std::fs::rename(p, &tmp).is_err() { return true; }
    std::fs::rename(&tmp, p).is_err()
}

/// Installers in Downloads that are the same file twice ("Setup.dmg" and "Setup (1).dmg", same size): the copy can go.
fn duplicate_installers(dl: &Path) -> Vec<PathBuf> {
    let Ok(rd) = std::fs::read_dir(dl) else { return vec![] };
    let files: Vec<(PathBuf, u64, String)> = rd.flatten().filter_map(|e| {
        let p = e.path(); let m = p.symlink_metadata().ok()?;
        if !m.is_file() { return None; }
        let n = e.file_name().to_string_lossy().to_lowercase();
        if !crate::space::is_installer(&n) { return None; }
        let stem = n.rsplit_once('.').map(|(s, _)| s.to_string()).unwrap_or(n.clone());
        let base = stem.trim_end_matches(|c: char| c == ')' || c.is_ascii_digit() || c == '(' || c == ' ').to_string();
        Some((p, m.len(), base))
    }).collect();
    let mut out = vec![];
    for (p, size, base) in &files {
        let name = p.file_name().unwrap().to_string_lossy().to_lowercase();
        let is_copy = name.contains(" (") && name.contains(')');
        if is_copy && files.iter().any(|(q, s, b)| q != p && s == size && b == base && !q.file_name().unwrap().to_string_lossy().contains(" (")) { out.push(p.clone()); }
    }
    out
}

/// The whole groundwork: every candidate with size, reason, checks and whether it can be put back. Offer-only.
pub fn build(root: &Path, temp: &Path, leftover_temps: &[PathBuf], home_bound: bool, limit: Duration) -> Value {
    let started = Instant::now(); let now = SystemTime::now(); let stop = started + limit;
    let inside = |p: &Path| !home_bound || p.starts_with(root);
    let mut items: Vec<Value> = vec![];
    let mut push = |kind: &str, group: &str, p: PathBuf, why: String, put_back: bool, items: &mut Vec<Value>| {
        if !inside(&p) || kept(root, &p) { return; }
        let bytes = size_of(&p, (Instant::now() + Duration::from_secs(10)).min(stop + Duration::from_secs(10)));
        if bytes == 0 { return; }
        let days = days_since_change(&p, now);
        let busy = in_use(&p);
        let safe = !busy;
        items.push(json!({"kind": kind, "group": group, "path": p.to_string_lossy(), "bytes": bytes, "reason": why,
            "days_unchanged": days, "in_use": busy, "put_back": put_back, "safe": safe,
            "advice": if safe { "clear" } else { "leave alone: an app has it open" }}));
    };
    for k in kinds(root, temp) {
        if Instant::now() > stop { break; }
        let put_back = matches!(k.what, "caches" | "browser-caches" | "old-installers");
        let Ok(rd) = std::fs::read_dir(&k.path) else { continue };
        let cut = now - Duration::from_secs(k.days * DAY);
        for e in rd.flatten() {
            let p = e.path(); let Ok(m) = p.symlink_metadata() else { continue };
            let ok_age = |also_opened: bool| m.modified().map(|t| t < cut).unwrap_or(false) && (!also_opened || m.accessed().map(|t| t < cut).unwrap_or(false));
            let take = match k.what {
                "old-temp" => ok_age(false),
                "old-installers" => m.is_file() && crate::space::is_installer(&p.to_string_lossy().to_lowercase()) && ok_age(true),
                _ => true,
            };
            if take { push(k.what, k.words, p, reason_for(k.what).to_string(), put_back, &mut items); }
        }
        if k.what == "old-installers" {
            for p in duplicate_installers(&k.path) {
                if !items.iter().any(|i| i["path"] == json!(p.to_string_lossy())) {
                    push("duplicate-installers", "installers you have twice", p, "The same installer twice. This copy can go.".into(), true, &mut items);
                }
            }
        }
    }
    for (kind, folder, why, per_child, days) in extra_kinds(root) {
        if Instant::now() > stop { break; }
        if per_child {
            let Ok(rd) = std::fs::read_dir(&folder) else { continue };
            for e in rd.flatten() {
                if days_since_change(&e.path(), now) >= days { push(kind, kind, e.path(), why.to_string(), true, &mut items); }
            }
        } else { push(kind, kind, folder, why.to_string(), true, &mut items); }
    }
    let lo = ai_leftovers_after(root, leftover_temps, 3);
    for it in lo["items"].as_array().cloned().unwrap_or_default() {
        let p = PathBuf::from(it["path"].as_str().unwrap_or(""));
        if !inside(&p) { continue; }
        items.push(json!({"kind": "ai-leftovers", "group": "coding tool leftovers", "path": it["path"], "bytes": it["bytes"], "reason": it["why"],
            "days_unchanged": it["days"], "in_use": false, "put_back": true, "safe": true, "advice": "clear"}));
    }
    items.sort_by(|a, b| b["bytes"].as_u64().cmp(&a["bytes"].as_u64()));
    for (n, i) in items.iter_mut().enumerate() { i["n"] = json!(n + 1); }
    let total: u64 = items.iter().filter(|i| i["safe"] == json!(true)).filter_map(|i| i["bytes"].as_u64()).sum();
    json!({"schema": "openrappter-tidy-report/1", "items": items, "safe_bytes": total, "seconds": started.elapsed().as_secs_f64(),
           "complete": Instant::now() <= stop, "held_back_leftovers": lo["held_back"], "fills_most": lo["fills_most"]})
}

// ---- The whole-drive map (rule 3809): every top-level space user accounted for, each labeled in plain words.
// Metadata only. "should stay" is never offered; "can go" comes only from the checked candidates above.

/// Space a folder really takes on this disk (like du -x): allocated blocks, not file lengths (sparse disk images would
/// count hundreds of gigabytes they do not use), each hard-linked file once, never crossing into another volume.
/// With a time limit: (bytes, finished?).
type Seen = std::sync::Mutex<std::collections::HashSet<(u64, u64)>>;

/// One pass over many places at once, on a pool of threads that share the work folder by folder (one big place no
/// longer holds up the rest). Records the size of each place and of its folders two levels down, so the deeper
/// labels need no second walk. Each file with several names counts once. Returns (sizes by path, finished in time?).
fn walk_all(places: &[PathBuf], stop: Instant) -> (std::collections::HashMap<PathBuf, u64>, bool, Vec<PathBuf>) {
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::SeqCst};
    use std::sync::Mutex;
    struct Job { dir: PathBuf, dev: u64, keys: Vec<PathBuf> }
    let sizes: Mutex<std::collections::HashMap<PathBuf, u64>> = Default::default();
    let seen: Seen = Default::default();
    let queue: Mutex<Vec<Job>> = Default::default();
    let pending = AtomicUsize::new(0); let late = AtomicBool::new(false);
    let refused: Mutex<Vec<PathBuf>> = Default::default();
    for p in places {
        let Ok(m) = p.symlink_metadata() else { continue };
        if m.file_type().is_symlink() { continue; }
        if !m.is_dir() { *sizes.lock().unwrap().entry(p.clone()).or_default() += taken(&m, p); continue; }
        pending.fetch_add(1, SeqCst);
        queue.lock().unwrap().push(Job { dir: p.clone(), dev: device(&m), keys: vec![p.clone()] });
    }
    let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).clamp(2, 16);
    std::thread::scope(|s| for _ in 0..threads { s.spawn(|| loop {
        let job = queue.lock().unwrap().pop();
        let Some(job) = job else { if pending.load(SeqCst) == 0 { break } std::thread::sleep(Duration::from_millis(2)); continue };
        if Instant::now() > stop { late.store(true, SeqCst); pending.fetch_sub(1, SeqCst); continue; }
        let mut sum = 0u64; let mut more = vec![];
        let listing = std::fs::read_dir(&job.dir);
        if let Err(e) = &listing { if e.kind() == std::io::ErrorKind::PermissionDenied { refused.lock().unwrap().push(job.dir.clone()); } }
        if let Ok(rd) = listing {
            for e in rd.flatten() {
                // DirEntry metadata: on Windows it comes with the folder listing, no extra look at each file.
                let Ok(m) = e.metadata() else { continue };
                if m.file_type().is_symlink() || device(&m) != job.dev { continue; }
                let path = e.path();
                if m.is_dir() {
                    // On a Mac the person's data volume also shows up inside /System/Volumes (same device number); counted once, under its own places.
                    if path == Path::new("/System/Volumes") { continue; }
                    let mut keys = job.keys.clone(); if keys.len() <= DEPTH { keys.push(path.clone()); }
                    more.push(Job { dir: path, dev: job.dev, keys }); continue;
                }
                if let Some(id) = shared_id(&m, &path) { if !seen.lock().map(|mut s| s.insert(id)).unwrap_or(true) { continue; } }
                let t = taken(&m, &path);
                if job.keys.len() <= DEPTH { *sizes.lock().unwrap().entry(path).or_default() += t; }   // a file up to three levels down is its own row too
                sum += t;
            }
        }
        if sum > 0 { let mut z = sizes.lock().unwrap(); for k in &job.keys { *z.entry(k.clone()).or_default() += sum; } }
        if !more.is_empty() { pending.fetch_add(more.len(), SeqCst); queue.lock().unwrap().extend(more); }
        pending.fetch_sub(1, SeqCst);
    }); });
    let mut r = refused.into_inner().unwrap(); r.sort_by_key(|p| p.components().count());
    (sizes.into_inner().unwrap(), !late.load(SeqCst), r)
}

fn walk_size(p: &Path, stop: Instant, seen: &Seen) -> (u64, bool) {
    let Ok(m) = p.symlink_metadata() else { return (0, true) };
    if !m.is_dir() { return (taken(&m, p), true); }
    let dev = device(&m);
    let mut total = 0; let mut stack = vec![p.to_path_buf()];
    while let Some(d) = stack.pop() {
        if Instant::now() > stop { return (total, false); }
        let Ok(rd) = std::fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            let Ok(m) = e.path().symlink_metadata() else { continue };
            if m.file_type().is_symlink() || device(&m) != dev { continue; }
            // On a Mac the person's data volume also shows up inside /System/Volumes (same device number); counted once, under its own places.
            if m.is_dir() { if e.path() != Path::new("/System/Volumes") { stack.push(e.path()); } continue; }
            if let Some(id) = shared_id(&m, &e.path()) { if !seen.lock().map(|mut s| s.insert(id)).unwrap_or(true) { continue; } }
            total += taken(&m, &e.path());
        }
    }
    (total, true)
}

#[cfg(unix)] fn taken(m: &std::fs::Metadata, _p: &Path) -> u64 { use std::os::unix::fs::MetadataExt; m.blocks() * 512 }
// Windows: cloud placeholders (OneDrive, iCloud "online only") report their full size but take nothing on this disk.
// Sparse and compressed files (virtual disks, compressed folders) take less than their length: ask Windows what they take.
#[cfg(windows)] fn taken(m: &std::fs::Metadata, p: &Path) -> u64 {
    use std::os::windows::fs::MetadataExt; use std::os::windows::ffi::OsStrExt;
    const OFFLINE: u32 = 0x1000; const RECALL_ON_OPEN: u32 = 0x40000; const RECALL_ON_DATA_ACCESS: u32 = 0x400000;
    const SPARSE: u32 = 0x200; const COMPRESSED: u32 = 0x800;
    let a = m.file_attributes();
    if a & (OFFLINE | RECALL_ON_OPEN | RECALL_ON_DATA_ACCESS) != 0 { return 0; }
    if a & (SPARSE | COMPRESSED) == 0 { return m.len(); }
    extern "system" { fn GetCompressedFileSizeW(name: *const u16, high: *mut u32) -> u32; }
    let w: Vec<u16> = p.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut hi = 0u32;
    let lo = unsafe { GetCompressedFileSizeW(w.as_ptr(), &mut hi) };
    if lo == u32::MAX { m.len() } else { ((hi as u64) << 32) | lo as u64 }
}
#[cfg(not(any(unix, windows)))] fn taken(m: &std::fs::Metadata, _p: &Path) -> u64 { m.len() }
#[cfg(unix)] fn device(m: &std::fs::Metadata) -> u64 { use std::os::unix::fs::MetadataExt; m.dev() }
#[cfg(not(unix))] fn device(_m: &std::fs::Metadata) -> u64 { 0 }
#[cfg(unix)] fn shared_id(m: &std::fs::Metadata, _p: &Path) -> Option<(u64, u64)> { use std::os::unix::fs::MetadataExt; (m.nlink() > 1).then(|| (m.dev(), m.ino())) }

/// Windows: a file that is one of several names for the same data (hard links: the system folders are full of them)
/// is counted once across the whole drive. The file is opened for its attributes only (never read).
#[cfg(windows)] fn shared_id(_m: &std::fs::Metadata, p: &Path) -> Option<(u64, u64)> {
    use std::os::windows::ffi::OsStrExt;
    #[repr(C)] #[derive(Default)] struct Info { attrs: u32, c: [u32; 2], a: [u32; 2], w: [u32; 2], serial: u32, size_hi: u32, size_lo: u32, links: u32, idx_hi: u32, idx_lo: u32 }
    extern "system" {
        fn CreateFileW(name: *const u16, access: u32, share: u32, sec: *const u8, disp: u32, flags: u32, tmpl: isize) -> isize;
        fn GetFileInformationByHandle(h: isize, info: *mut Info) -> i32;
        fn CloseHandle(h: isize) -> i32;
    }
    let w: Vec<u16> = p.as_os_str().encode_wide().chain(Some(0)).collect();
    unsafe {
        let h = CreateFileW(w.as_ptr(), 0x80 /* read attributes */, 7, std::ptr::null(), 3, 0x02000000, 0);
        if h == -1 { return None; }
        let mut i = Info::default(); let ok = GetFileInformationByHandle(h, &mut i) != 0; CloseHandle(h);
        (ok && i.links > 1).then(|| (i.serial as u64, ((i.idx_hi as u64) << 32) | i.idx_lo as u64))
    }
}
#[cfg(not(any(unix, windows)))] fn shared_id(_m: &std::fs::Metadata, _p: &Path) -> Option<(u64, u64)> { None }

/// Folders where AI coding tools keep their files.
const AI_HOMES: [&str; 6] = [".copilot", ".claude", ".codex", ".cursor", ".gemini", ".aider"];
/// Inside them: settings and sign-in, never offered.
const AI_KEEP: [&str; 16] = ["config.json", "settings.json", "settings.local.json", "mcp-config.json", "credentials", ".credentials.json",
    "auth.json", "agents", "skills", "plugins", "commands", "hooks", "mcp", "keybindings.json", "claude.md", "agents.md"];

fn in_ai_tool(p: &Path) -> bool {
    p.parent().map(|q| q.components().any(|c| AI_HOMES.contains(&c.as_os_str().to_string_lossy().to_lowercase().as_str()))).unwrap_or(false)
}

/// An installed app: an .exe right inside, or an "app-1.2.3" folder (the Squirrel installer's layout).
fn has_app(p: &Path) -> bool {
    std::fs::read_dir(p).into_iter().flatten().flatten().take(200).any(|e| {
        let n = e.file_name().to_string_lossy().to_lowercase();
        n.ends_with(".exe") || (n.starts_with("app-") && e.path().is_dir())
    })
}

/// Is any file inside open right now? Read only. Unix: lsof, limited to 10 seconds. Windows: each file is opened
/// for reading with no sharing; that fails when another program holds it open. Up to 2,000 files; unsure = in use.
fn open_now(p: &Path) -> bool {
    #[cfg(unix)] {
        let Ok(mut c) = std::process::Command::new("lsof").arg("-Fn").arg("+D").arg(p)
            .stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null()).spawn() else { return true };
        let end = Instant::now() + Duration::from_secs(10);
        loop {
            match c.try_wait() {
                Ok(Some(_)) => { let mut o = String::new(); let _ = std::io::Read::read_to_string(&mut c.stdout.take().unwrap(), &mut o); return o.lines().any(|l| l.starts_with('n')); }
                Ok(None) if Instant::now() < end => std::thread::sleep(Duration::from_millis(50)),
                _ => { let _ = c.kill(); let _ = c.wait(); return true; }
            }
        }
    }
    #[cfg(windows)] {
        // Restart Manager: asks Windows which programs hold these files, without opening them. Read only.
        use std::os::windows::ffi::OsStrExt;
        #[link(name = "rstrtmgr")]
        extern "system" {
            fn RmStartSession(h: *mut u32, flags: u32, key: *mut u16) -> u32;
            fn RmRegisterResources(h: u32, n_files: u32, files: *const *const u16, n_apps: u32, apps: *const u8, n_svc: u32, svc: *const *const u16) -> u32;
            fn RmGetList(h: u32, needed: *mut u32, n: *mut u32, info: *mut u8, reasons: *mut u32) -> u32;
            fn RmEndSession(h: u32) -> u32;
        }
        let mut files: Vec<Vec<u16>> = vec![]; let mut stack = vec![p.to_path_buf()];
        while let Some(d) = stack.pop() {
            let Ok(rd) = std::fs::read_dir(&d) else { return true };
            for e in rd.flatten() {
                let Ok(m) = e.metadata() else { return true };
                if m.is_dir() { stack.push(e.path()); continue; }
                files.push(e.path().as_os_str().encode_wide().chain(Some(0)).collect());
                if files.len() > 2_000 { return true; }   // too many to ask about: unsure, so in use
            }
        }
        if files.is_empty() { return false; }
        unsafe {
            let mut h = 0u32; let mut key = [0u16; 33];
            if RmStartSession(&mut h, 0, key.as_mut_ptr()) != 0 { return true; }
            let mut held = false;
            for chunk in files.chunks(200) {
                let ptrs: Vec<*const u16> = chunk.iter().map(|f| f.as_ptr()).collect();
                if RmRegisterResources(h, ptrs.len() as u32, ptrs.as_ptr(), 0, std::ptr::null(), 0, std::ptr::null()) != 0 { held = true; break; }
            }
            if !held {
                let (mut needed, mut n, mut reasons) = (0u32, 0u32, 0u32);
                let r = RmGetList(h, &mut needed, &mut n, std::ptr::null_mut(), &mut reasons);
                held = r != 0 || needed > 0;   // 234 (more data) means some program holds a file; any other error: unsure
            }
            RmEndSession(h);
            held
        }
    }
    #[cfg(not(any(unix, windows)))] { true }
}

/// Days since anything inside changed (the newest file wins). Looks at up to 20,000 entries; None if it cannot look.
fn days_unchanged(p: &Path) -> Option<u64> {
    let mut newest: Option<std::time::SystemTime> = None; let mut stack = vec![p.to_path_buf()]; let mut seen = 0;
    let bump = |t: std::time::SystemTime, n: &mut Option<std::time::SystemTime>| { if n.map_or(true, |x| t > x) { *n = Some(t); } };
    if let Ok(m) = p.symlink_metadata() { if let Ok(t) = m.modified() { bump(t, &mut newest); } if !m.is_dir() { return newest?.elapsed().ok().map(|d| d.as_secs() / 86_400); } }
    while let Some(d) = stack.pop() {
        for e in std::fs::read_dir(&d).ok()?.flatten() {
            seen += 1; if seen > 20_000 { return Some(0); }   // too big to be sure: treat as in use
            let Ok(m) = e.metadata() else { continue };
            if m.file_type().is_symlink() { continue; }
            if let Ok(t) = m.modified() { bump(t, &mut newest); }
            if m.is_dir() { stack.push(e.path()); }
        }
    }
    newest?.elapsed().ok().map(|d| d.as_secs() / 86_400).or(Some(0))
}

/// An AI model file: one you used in the last 30 days should stay; an older one is yours to decide.
fn model_label(p: &Path) -> (&'static str, &'static str) {
    let used = p.metadata().ok().and_then(|m| m.accessed().ok().max(m.modified().ok()))
        .and_then(|t| t.elapsed().ok()).map(|d| d.as_secs() / 86_400);
    match used {
        Some(d) if d <= 30 => ("should stay", "an AI model you used in the last 30 days"),
        _ => ("not sure, you decide", "an AI model you have not used in 30 days; you can download it again"),
    }
}

/// One level deeper inside a big "not sure" place (Library, AppData, worktrees, render folders): (label, reason).
fn child_label(parent: &str, p: &Path) -> (&'static str, &'static str) {
    let n = p.file_name().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
    let ext = p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    match ext.as_str() {
        "vhdx" | "vhd" | "vmdk" | "qcow2" | "vdi" => return ("should stay", "the disk of a virtual computer; remove it from that tool"),
        "avhdx" | "avhd" => return ("should stay", "a saved point of a virtual computer; remove it from Hyper-V, never by hand"),
        "iso" | "img" => return ("can go", "an installer disk; you can download it again"),
        "safetensors" | "gguf" | "ckpt" | "pt" | "pth" | "onnx" => return model_label(p),
        _ => {}
    }
    // AI tool folders (.copilot, .claude, ...): settings and sign-in stay; old session records and caches can go.
    if in_ai_tool(p) {
        if AI_KEEP.contains(&n.as_str()) { return ("should stay", "your settings and sign-in for this AI tool"); }
        return match days_unchanged(p) {
            Some(d) if d > 30 && !open_now(p) => ("can go", "AI tool session records or caches; nothing in them changed in over 30 days"),
            Some(_) => ("not sure, you decide", "AI tool session records or caches; the tool used them in the last 30 days"),
            None => ("not sure, you decide", "AI tool files I could not check"),
        };
    }
    if parent == ".cache" {
        if n == "huggingface" || n == "lm-studio" { return ("not sure, you decide", "AI models you downloaded; you can get them again, but it takes time"); }
        return match days_unchanged(p) {
            Some(d) if d > 30 && !open_now(p) => ("can go", "a download cache nothing used in over 30 days; tools fetch it again"),
            Some(_) => ("should stay", "a cache a tool used in the last 30 days"),
            None => ("not sure, you decide", "a cache I could not check"),
        };
    }
    match (parent, n.as_str()) {
        ("library", "caches") => ("can go", "app caches; apps make them again (I list each in the report)"),
        ("library", "logs") => ("can go", "old app logs"),
        ("library", "developer") => ("not sure, you decide", "developer tools; I list the old Xcode build files"),
        ("library", "mail") | ("library", "messages") | ("library", "photos") | ("library", "mobile documents") => ("should stay", "your mail, messages and synced files"),
        ("library", "application support") | ("library", "containers") | ("library", "group containers") => ("should stay", "what your apps keep; they need it"),
        ("appdata", "local") => ("not sure, you decide", "app data on this computer; I list its caches and temp files"),
        ("appdata", "roaming") => ("should stay", "your app settings"),
        ("appdata", "locallow") => ("should stay", "app settings"),
        ("local", "temp") => ("can go", "temp files (I list the old ones in the report)"),
        ("local", "npm-cache") | ("local", "pip") | ("local", "yarn") => ("can go", "a download cache; tools fetch it again"),
        ("local", "packages") | ("local", "programs") | ("local", "microsoft") => ("should stay", "your apps"),
        ("local", "ms-playwright") | ("local", "puppeteer") | ("local", "cypress") => match days_unchanged(p) {
            Some(d) if d > 30 && !open_now(p) => ("can go", "browsers a test tool downloaded; nothing used them in over 30 days, and it gets them again"),
            _ => ("not sure, you decide", "browsers a test tool downloaded; used in the last 30 days"),
        },
        ("local", _) if has_app(p) => ("should stay", "an installed app"),
        ("local", "crashdumps") | ("local", "d3dscache") | ("local", "nvidia") | ("local", "nvidia corporation") => ("can go", "crash reports and graphics caches; Windows makes them again"),
        ("local", "google") | ("local", "bravesoftware") | ("local", "mozilla") | ("roaming", "mozilla") => ("should stay", "your browser: logins, history and settings (I list its cache in the report)"),
        ("local", "docker") | ("local", "wsl") => ("should stay", "your Linux and container disks; remove them from inside that tool"),
        ("local", "ollama") | ("local", "lm-studio") | ("local", "huggingface") => ("not sure, you decide", "AI models you downloaded; you can get them again, but it takes time"),
        ("local", "unity") | ("local", "epicgameslauncher") | ("local", "steam") => ("not sure, you decide", "games and game tools; keep them if you still play"),
        _ if n == "node_modules" || n == "target" || n == ".venv" || n == "build" || n == "dist" => ("can go", "build output; the project makes it again"),
        _ if p.join(".git").exists() => match crate::space::git_is_safe(p) {
            // A project is the person's, even when its work is on GitHub: never "can go" on its own say-so.
            Some(true) => ("not sure, you decide", "a project whose work is already on GitHub; you can get it back from there"),
            Some(false) => ("should stay", "a project with work not yet on GitHub"),
            None => ("should stay", "a project with your work in it"),
        },
        _ if ["models", "comfy-models", "diffusion_models", "checkpoints", "loras", "vae", "text_encoders", "unet", "blobs", "hub"].contains(&n.as_str())
            || ["ai", "comfy-models", ".ollama", "huggingface", "lm-studio"].contains(&parent) =>
            ("not sure, you decide", "AI models you downloaded; you can get them again, but it takes time"),
        _ if parent.ends_with("worktrees") => ("not sure, you decide", "a spare copy of a project; I could not check it"),
        _ => ("not sure, you decide", "a folder I can't sort"),
    }
}

/// What a top-level place is, in plain words: (label, reason).
fn label(path: &Path, home: &Path) -> (&'static str, &'static str) {
    let n = path.file_name().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
    let in_home = path.parent() == Some(home);
    if in_home {
        return match n.as_str() {
            "documents" | "desktop" => ("should stay", "your own files"),
            "pictures" | "photos" | "movies" | "videos" | "music" => ("should stay", "your photos, music and videos"),
            _ if n.contains("photo") || n.contains("picture") => ("should stay", "your photos"),
            "onedrive" | "icloud drive" | "dropbox" | "google drive" => ("should stay", "your synced files"),
            ".trash" => ("can go", "the Trash"),
            "downloads" => ("not sure, you decide", "your downloads; I list the old installers in them"),
            "library" | "appdata" => ("not sure, you decide", "app data; I list the caches in it"),
            ".ollama" | "huggingface" => ("not sure, you decide", "AI models you downloaded; you can get them again, but it takes time"),
            _ if path.join(".git").exists() => ("should stay", "a project with your work in it"),
            _ => ("not sure, you decide", "a folder of yours I can't sort"),
        };
    }
    match n.as_str() {
        "applications" | "program files" | "program files (x86)" => ("should stay", "your apps"),
        "system" | "windows" | "library" | "usr" | "bin" | "sbin" | "private" | "programdata" | "cores" | "opt" | "etc" | "var" => ("should stay", "the system"),
        "users" => ("should stay", "the people who use this computer"),
        "$recycle.bin" => ("can go", "the Recycle Bin"),
        "pagefile.sys" | "hiberfil.sys" | "swapfile.sys" => ("should stay", "the system's memory file; Windows sizes it for you"),
        "system volume information" => ("should stay", "the system's restore points"),
        "recovery" | "$winreagent" | "$windows.~ws" | "$sysreset" => ("should stay", "the files Windows uses to repair itself"),
        "ai" | "models" => ("not sure, you decide", "AI models you downloaded; you can get them again, but it takes time"),
        "vms" => ("not sure, you decide", "virtual computers; keep the ones you still use"),
        _ => ("not sure, you decide", "a place I can't sort"),
    }
}

/// How deep the map looks inside a big "not sure" place (place -> part -> part -> part).
const DEPTH: usize = 3;

/// The parts of a folder, each with size and label; a big part still "not sure" is opened one level more.
fn label_parts(p: &Path, size_of: &dyn Fn(&Path) -> u64, level: usize) -> Vec<Value> {
    let parent = p.file_name().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
    let mut kids: Vec<Value> = std::fs::read_dir(p).into_iter().flatten().flatten().filter_map(|e| {
        let q = e.path(); if q.symlink_metadata().map(|m| m.file_type().is_symlink()).unwrap_or(true) { return None; }
        let b = size_of(&q);
        (b >= 50_000_000).then(|| { let (l, why) = child_label(&parent, &q); json!({"path": q.to_string_lossy(), "bytes": b, "label": l, "reason": why}) })
    }).collect();
    kids.sort_by(|a, b| b["bytes"].as_u64().cmp(&a["bytes"].as_u64()));
    if level < DEPTH {
        for k in kids.iter_mut() {
            if k["label"] != json!("not sure, you decide") || k["bytes"].as_u64().unwrap_or(0) < 2_000_000_000 { continue; }
            let kp = PathBuf::from(k["path"].as_str().unwrap_or(""));
            if kp.is_dir() { k["children"] = json!(label_parts(&kp, size_of, level + 1)); }
        }
    }
    kids
}

/// The "not sure" bytes of one row: its own rest plus the "not sure" of its parts; labeled parts count elsewhere.
fn not_sure_of(r: &Value) -> u64 {
    if r["label"] != json!("not sure, you decide") { return 0; }
    let b = r["bytes"].as_u64().unwrap_or(0);
    match r["children"].as_array() {
        Some(k) => b.saturating_sub(k.iter().filter_map(|c| c["bytes"].as_u64()).sum::<u64>()) + k.iter().map(not_sure_of).sum::<u64>(),
        None => b,
    }
}

/// The map: the disk's top-level places (the home's own children in detail), each with size and a label.
pub fn drive_map(home: &Path, limit: Duration) -> Value {
    let stop = Instant::now() + limit;
    let vol = home.ancestors().last().map(Path::to_path_buf).unwrap_or_else(|| PathBuf::from("/"));
    let mut places: Vec<PathBuf> = vec![];
    if let Ok(rd) = std::fs::read_dir(&vol) {
        for e in rd.flatten() {
            let p = e.path();
            if p.symlink_metadata().map(|m| m.file_type().is_symlink()).unwrap_or(true) { continue; }
            if p == PathBuf::from("/Volumes") || p == PathBuf::from("/dev") { continue; }
            if home.starts_with(&p) {   // the folder holding this home: list the home's children, then the rest beside it
                if let Ok(r2) = std::fs::read_dir(&p) { for e2 in r2.flatten() { if !home.starts_with(e2.path()) { places.push(e2.path()); } } }
                if let Ok(r3) = std::fs::read_dir(home) { for e3 in r3.flatten() { places.push(e3.path()); } }
                continue;
            }
            places.push(p);
        }
    }
    let (sizes, done, refused) = walk_all(&places, stop);
    let size_of = |p: &Path| sizes.get(p).copied().unwrap_or(0);
    let rows: Vec<(PathBuf, u64, bool)> = places.iter().map(|p| (p.clone(), size_of(p), done)).collect();
    let mut out: Vec<Value> = rows.into_iter().filter(|(_, b, _)| *b >= 1_000_000).map(|(p, b, done)| {
        let (l, why) = label(&p, home);
        json!({"path": p.to_string_lossy(), "bytes": b, "label": l, "reason": why, "complete": done})
    }).collect();
    out.sort_by(|a, b| b["bytes"].as_u64().cmp(&a["bytes"].as_u64()));
    // The big "not sure" places, up to three levels deeper: each part labeled can go / should stay / not sure, with a reason.
    for row in out.iter_mut() {
        if row["label"] != json!("not sure, you decide") || row["bytes"].as_u64().unwrap_or(0) < 2_000_000_000 { continue; }
        let p = PathBuf::from(row["path"].as_str().unwrap_or(""));
        row["children"] = json!(label_parts(&p, &size_of, 1));
    }
    let mapped: u64 = out.iter().filter_map(|r| r["bytes"].as_u64()).sum();
    let used = disk_used(home);
    // What could not be read (no password): named plainly with its raw size, never left unexplained.
    let unreadable = used.saturating_sub(mapped);
    let mut labeled = mapped;
    if unreadable > 0 {
        out.push(json!({"path": "(system space)", "bytes": unreadable, "label": "should stay",
                        "reason": "system space I can't look into without your password", "unreadable": true}));
        labeled += unreadable;
    }
    // "Not sure" counted after the breakdown: a big place's labeled children move out of it.
    // "Not sure" counted after the breakdown: labeled parts move out of it, at every level.
    let not_sure: u64 = out.iter().map(not_sure_of).sum();
    // The folders that would not open for us: named, so the unread space is not a mystery. The shallowest first.
    let mut names: Vec<String> = vec![];
    for r in &refused {
        let n = r.to_string_lossy().to_string();
        if names.iter().any(|x| n.starts_with(x.as_str())) { continue; }
        names.push(n); if names.len() == 8 { break; }
    }
    // Name only what fits: never claim more than the space we could not read.
    let mut parts = vec![]; let mut sum = 0u64;
    for (n, b) in system_parts(home) { if sum + b <= unreadable + unreadable / 10 { sum += b; parts.push(json!({"name": n, "bytes": b})); } }
    json!({"system_parts": parts, "refused_places": names, "places": out, "mapped_bytes": mapped, "used_bytes": used, "unreadable_bytes": unreadable, "not_sure_bytes": not_sure,
           "covered_readable": if used > 0 { (mapped as f64 / used as f64).min(1.0) } else { 0.0 },
           "covered": if used > 0 { (labeled as f64 / used as f64).min(1.0) } else { 0.0 }})
}

/// What fills the space the walk cannot see, from what the system itself reports. Read only: fsutil only queries.
/// Windows: the disk's file table (MFT) and the space Windows keeps for updates (storage reserve).
/// Each part is (plain name, bytes). Empty when the system will not say (no admin rights) or elsewhere.
fn system_parts(home: &Path) -> Vec<(String, u64)> {
    if !cfg!(windows) { return vec![]; }
    let drive = home.ancestors().last().map(|d| d.to_string_lossy().trim_end_matches('\\').to_string()).unwrap_or("C:".into());
    let run = |args: &[&str]| std::process::Command::new("fsutil").args(args).output().ok()
        .filter(|o| o.status.success()).map(|o| String::from_utf8_lossy(&o.stdout).to_string()).unwrap_or_default();
    let mut parts = vec![];
    if let Some(b) = parse_mft(&run(&["fsinfo", "ntfsinfo", &drive])) { parts.push(("the disk's file table".to_string(), b)); }
    let r = parse_reserve(&run(&["storagereserve", "query", &drive]));
    if r > 0 { parts.push(("space Windows keeps for updates".to_string(), r)); }
    parts
}

/// "Mft Valid Data Length :            6.10 GB" -> bytes.
fn parse_mft(t: &str) -> Option<u64> {
    let l = t.lines().find(|l| l.trim_start().starts_with("Mft Valid Data Length"))?;
    let v = l.split(':').nth(1)?.trim();
    let mut w = v.split_whitespace();
    let n: f64 = w.next()?.replace(',', "").parse().ok()?;
    let mul = match w.next().unwrap_or("") { "KB" => 1e3, "MB" => 1e6, "GB" => 1e9, "TB" => 1e12, _ => 1.0 };
    Some((n * mul) as u64)
}

/// The sum of every "Space Used:  0x...  (N MB)" line.
fn parse_reserve(t: &str) -> u64 {
    t.lines().filter(|l| l.trim_start().starts_with("Space Used")).filter_map(|l| {
        let hex = l.split_whitespace().find(|w| w.starts_with("0x"))?;
        u64::from_str_radix(hex.trim_start_matches("0x"), 16).ok()
    }).sum()
}

#[cfg(unix)]
fn df_used(p: &Path) -> u64 {
    std::process::Command::new("/bin/df").args(["-k"]).arg(p).output().ok()
        .and_then(|o| String::from_utf8_lossy(&o.stdout).lines().nth(1).map(|l| l.split_whitespace().map(String::from).collect::<Vec<_>>()))
        .and_then(|c| c.get(2).and_then(|u| u.parse::<u64>().ok())).map(|k| k * 1024).unwrap_or(0)
}
#[cfg(unix)]
fn disk_used(p: &Path) -> u64 {
    // On a Mac the system and the person's data sit on two volumes of one disk: the used space is both together.
    let data = Path::new("/System/Volumes/Data");
    if data.is_dir() { df_used(Path::new("/")) + df_used(data) } else { df_used(p) }
}
#[cfg(not(unix))]
fn disk_used(p: &Path) -> u64 {
    let drive = p.ancestors().last().map(|d| d.to_string_lossy().trim_end_matches('\\').to_string()).unwrap_or("C:".into());
    let ps = format!("$d = Get-PSDrive {}; [uint64]$d.Used", drive.trim_end_matches(':'));
    std::process::Command::new("powershell").args(["-NoProfile", "-Command", &ps]).output().ok()
        .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().parse::<u64>().ok()).unwrap_or(0)
}

/// `openrappter --tidy-map <home> [seconds]`: the whole-drive map as one JSON line. Read only.
pub fn map_cli(args: &[String]) -> Option<i32> {
    let i = args.iter().position(|a| a == "--tidy-map")?;
    let Some(home) = args.get(i + 1) else { eprintln!("usage: --tidy-map <home> [seconds]"); return Some(2) };
    let secs = args.get(i + 2).and_then(|s| s.parse::<u64>().ok()).unwrap_or(900);
    println!("{}", drive_map(Path::new(home), Duration::from_secs(secs)));
    Some(0)
}

/// `openrappter --tidy-report <root> <temp> <home-bound 0|1> [leftover temp folders...]`: one JSON line. Read only.
pub fn cli(args: &[String]) -> Option<i32> {
    let i = args.iter().position(|a| a == "--tidy-report")?;
    let (Some(root), Some(temp), Some(bound)) = (args.get(i + 1), args.get(i + 2), args.get(i + 3)) else {
        eprintln!("usage: --tidy-report <root> <temp> <home-bound 0|1> [leftover temp folders...]"); return Some(2)
    };
    let temps: Vec<PathBuf> = args[i + 4..].iter().map(PathBuf::from).collect();
    println!("{}", build(Path::new(root), Path::new(temp), &temps, bound == "1", Duration::from_secs(240)));
    Some(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn appdata_local_is_sorted_one_level_deeper() {
        let p = |n: &str| PathBuf::from("C:/Users/me/AppData/Local").join(n);
        assert_eq!(child_label("local", &p("CrashDumps")).0, "can go");
        assert_eq!(child_label("local", &p("Temp")).0, "can go");
        assert_eq!(child_label("local", &p("Google")).0, "should stay");
        assert_eq!(child_label("local", &p("Docker")).0, "should stay");
        assert_eq!(child_label("local", &p("Ollama")).0, "not sure, you decide");
    }
    #[test]
    fn a_file_with_two_names_counts_once_across_places() {
        let t = std::env::temp_dir().join(format!("map-link-{}", std::process::id())); let _ = std::fs::remove_dir_all(&t);
        std::fs::create_dir_all(t.join("a")).unwrap(); std::fs::create_dir_all(t.join("b")).unwrap();
        std::fs::write(t.join("a/f"), vec![7u8; 1 << 20]).unwrap();
        std::fs::hard_link(t.join("a/f"), t.join("b/f")).unwrap();
        let seen: Seen = Default::default(); let stop = Instant::now() + Duration::from_secs(10);
        let (a, _) = walk_size(&t.join("a"), stop, &seen); let (b, _) = walk_size(&t.join("b"), stop, &seen);
        assert!(a >= 1 << 20 && b == 0, "a={a} b={b}");
        let _ = std::fs::remove_dir_all(&t);
    }
    #[test]
    fn one_pass_sizes_places_and_two_levels_down_counting_shared_files_once() {
        let t = std::env::temp_dir().join(format!("map-pool-{}", std::process::id())); let _ = std::fs::remove_dir_all(&t);
        std::fs::create_dir_all(t.join("a/x/deep")).unwrap(); std::fs::create_dir_all(t.join("b")).unwrap();
        std::fs::write(t.join("a/x/deep/f"), vec![7u8; 1 << 20]).unwrap();
        std::fs::hard_link(t.join("a/x/deep/f"), t.join("b/f")).unwrap();
        let (z, done, _) = walk_all(&[t.join("a"), t.join("b")], Instant::now() + Duration::from_secs(10));
        assert!(done);
        let g = |p: &str| z.get(&t.join(p)).copied().unwrap_or(0);
        assert!(g("a") + g("b") >= 1 << 20 && g("a").min(g("b")) == 0, "the shared file counts once, in one place: {z:?}");
        assert!(g("a") == g("a/x") && g("a/x") == g("a/x/deep"), "levels below add up: {z:?}");
        let _ = std::fs::remove_dir_all(&t);
    }
    #[test]
    fn system_parts_are_read_from_what_windows_reports() {
        assert_eq!(parse_mft("Bytes Per Cluster : 4096\nMft Valid Data Length :            6.10 GB\n"), Some(6_100_000_000));
        assert_eq!(parse_reserve("Reserve ID: 1\nSpace Used:       0x3163f000        (790 MB)\nReserve ID: 2\nSpace Used:       0x1a301d000       (6704 MB)\n"),
                   0x3163f000 + 0x1a301d000);
        assert_eq!(parse_mft("nothing"), None);
    }
    #[test]
    fn vm_disks_stay_installer_disks_can_go_and_not_sure_counts_every_level() {
        let p = |n: &str| PathBuf::from("C:/VMs/one").join(n);
        assert_eq!(child_label("one", &p("disk.vhdx")).0, "should stay");
        assert_eq!(child_label("one", &p("snap.avhdx")).0, "should stay");
        assert_eq!(child_label("one", &p("setup.iso")).0, "can go");
        assert_eq!(child_label("x", &p("old.safetensors")).0, "not sure, you decide", "a model file that is not there reads as unused");
        let row = json!({"label": "not sure, you decide", "bytes": 100, "children": [
            {"label": "should stay", "bytes": 30},
            {"label": "not sure, you decide", "bytes": 50, "children": [{"label": "can go", "bytes": 20}]}]});
        assert_eq!(not_sure_of(&row), 20 + 30, "rest 20 + the inner part's rest 30");
    }
    #[test]
    fn ai_tool_settings_stay_and_fresh_sessions_are_never_can_go() {
        let t = std::env::temp_dir().join(format!("ai-split-{}", std::process::id())); let _ = std::fs::remove_dir_all(&t);
        let tool = t.join(".copilot"); std::fs::create_dir_all(tool.join("session-state/s1")).unwrap();
        std::fs::write(tool.join("config.json"), "{}").unwrap(); std::fs::write(tool.join("session-state/s1/log"), "x").unwrap();
        assert_eq!(child_label(".copilot", &tool.join("config.json")).0, "should stay");
        assert_eq!(child_label(".copilot", &tool.join("session-state")).0, "not sure, you decide", "used today: never can go");
        assert_eq!(child_label("session-state", &tool.join("session-state/s1")).0, "not sure, you decide");
        let c = t.join(".cache/pip"); std::fs::create_dir_all(&c).unwrap(); std::fs::write(c.join("f"), "x").unwrap();
        assert_eq!(child_label(".cache", &c).0, "should stay", "a cache used today stays");
        let _ = std::fs::remove_dir_all(&t);
    }
    #[test]
    fn recovery_stays_an_installed_app_stays_and_an_open_file_blocks_can_go() {
        assert_eq!(label(Path::new("C:/Recovery"), Path::new("C:/Users/me")).0, "should stay");
        let t = std::env::temp_dir().join(format!("in-use-{}", std::process::id())); let _ = std::fs::remove_dir_all(&t);
        let app = t.join("Local/SomeApp"); std::fs::create_dir_all(&app).unwrap(); std::fs::write(app.join("SomeApp.exe"), "x").unwrap();
        assert_eq!(child_label("local", &app).0, "should stay");
        let d = t.join("busy"); std::fs::create_dir_all(&d).unwrap(); std::fs::write(d.join("f"), "x").unwrap();
        assert!(!open_now(&d), "nothing open yet");
        let _held = std::fs::OpenOptions::new().read(true).write(true).open(d.join("f")).unwrap();
        assert!(open_now(&d), "an open file is in use");
        drop(_held); let _ = std::fs::remove_dir_all(&t);
    }
    #[test]
    fn the_open_file_check_never_opens_a_target_file() {
        // The check must only ask (lsof, Restart Manager): never open a target for writing or without sharing,
        // which would make a running app fail on that file while we hold it.
        let src = include_str!("report.rs").replace("\r\n", "\n");   // Windows checkouts may use CRLF
        let a = src.find("fn open_now(").unwrap(); let b = a + src[a..].find("\n}\n").unwrap();
        let body = &src[a..b];
        for bad in ["OpenOptions", "share_mode", "write(true)", "File::open", "File::create", "CreateFileW"] {
            assert!(!body.contains(bad), "open_now must not use {bad}");
        }
    }
}
