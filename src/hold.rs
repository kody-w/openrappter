//! Shared holds: say "I am changing this" before changing it, and let go after. A hold is one small JSON file
//! (`thing`, `who`, `why`, `since`) named by the SHA-256 of the thing, made with an exclusive create so two
//! callers can never both win. Paths are canonical, so `~/x` and `/Users/me/x` are one hold. Nothing here
//! touches the held thing itself.
//!
//! The folder is `OPENRAPPTER_HOLDS`, else the `holdsFolder` setting, else `<app home>/holds`.
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub const STALE_AFTER: f64 = 86400.0;

pub fn folder(app_home: &Path) -> PathBuf {
    if let Some(d) = std::env::var_os("OPENRAPPTER_HOLDS").filter(|d| !d.is_empty()) { return expand(&d.to_string_lossy()); }
    if let Some(d) = crate::settings::get(app_home, "holdsFolder").and_then(|v| v.as_str().map(str::to_string)).filter(|d| !d.is_empty()) { return expand(&d); }
    app_home.join("holds")
}

fn expand(s: &str) -> PathBuf {
    if s == "~" { return crate::needs::home(); }
    match s.strip_prefix("~/") { Some(rest) => crate::needs::home().join(rest), None => PathBuf::from(s) }
}

fn looks_like_path(thing: &str) -> bool { thing.starts_with(['/', '~', '.']) || thing.contains('/') }

/// A path thing as one spelling: home expanded, made absolute, links and `..` resolved as far as the path exists.
/// Any other thing is kept exactly as given.
pub fn canonical(thing: &str) -> String {
    if !looks_like_path(thing) { return thing.to_string(); }
    let mut p = expand(thing);
    if p.is_relative() { if let Ok(cwd) = std::env::current_dir() { p = cwd.join(p); } }
    let parts: Vec<_> = p.components().collect();
    for n in (1..=parts.len()).rev() {
        let base: PathBuf = parts[..n].iter().collect();
        if let Ok(mut out) = base.canonicalize() {
            for part in &parts[n..] {
                match part { std::path::Component::ParentDir => { out.pop(); } std::path::Component::CurDir => {} c => out.push(c) }
            }
            return out.to_string_lossy().into_owned();
        }
    }
    p.to_string_lossy().into_owned()
}

fn record_path(dir: &Path, name: &str) -> PathBuf { dir.join(format!("{}.json", crate::premium::sha256_hex(name.as_bytes()))) }

/// Readers and releases take turns on `<folder>/.lock`, the same lock older callers use, so nobody reads a record
/// half written or removes a newer one after reading an old one.
struct Turn(#[allow(dead_code)] std::fs::File);

#[cfg(unix)]
fn take_turn(dir: &Path) -> std::io::Result<Turn> {
    use std::os::unix::io::AsRawFd;
    extern "C" { fn flock(fd: i32, op: i32) -> i32; }
    let f = std::fs::OpenOptions::new().append(true).create(true).open(dir.join(".lock"))?;
    if unsafe { flock(f.as_raw_fd(), 2) } != 0 { return Err(std::io::Error::last_os_error()); }
    Ok(Turn(f))
}

#[cfg(not(unix))]
fn take_turn(dir: &Path) -> std::io::Result<Turn> {
    let f = std::fs::OpenOptions::new().read(true).append(true).create(true).open(dir.join(".lock"))?;   // Windows locks only what may be read
    f.lock()?;
    Ok(Turn(f))
}

#[derive(Debug, PartialEq)]
pub enum Said { Ok, HeldBy(String), Released(Option<String>), NoHold, Stale, Unavailable(String) }

impl std::fmt::Display for Said {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Said::Ok => write!(f, "ok"),
            Said::HeldBy(s) => write!(f, "{s}"),
            Said::Released(None) => write!(f, "Released."),
            Said::Released(Some(r)) => write!(f, "Released. {r}"),
            Said::NoHold => write!(f, "No hold on that thing."),
            Said::Stale => write!(f, "Stale hold. Release needs --force and a --reason."),
            Said::Unavailable(e) => write!(f, "Hold unavailable. {e}"),
        }
    }
}

fn held_by(r: &Value) -> String { format!("held by {} since {}", r["who"].as_str().unwrap_or("?"), r["since"].as_str().unwrap_or("?")) }

/// The one who got it makes the file and then fills it: a reader who comes in between waits for the words.
fn read(p: &Path) -> std::io::Result<Value> {
    for _ in 0..50 {
        let b = std::fs::read(p)?;
        if !b.is_empty() { return serde_json::from_slice(&b).map_err(std::io::Error::other); }
        std::thread::sleep(Duration::from_millis(20));
    }
    Err(std::io::Error::other("it is empty"))
}

/// The record for this thing: the canonical spelling, or (for records made before paths were canonical) the exact one.
fn find(dir: &Path, thing: &str) -> (String, PathBuf) {
    let name = canonical(thing);
    let first = record_path(dir, &name);
    if name != thing && !first.exists() {
        let old = record_path(dir, thing);
        if old.exists() { return (name, old); }
    }
    (name, first)
}

pub fn hold(dir: &Path, thing: &str, who: &str, why: &str) -> Said {
    if let Err(e) = std::fs::create_dir_all(dir) { return Said::Unavailable(e.to_string()); }
    let _turn = match take_turn(dir) { Ok(t) => t, Err(e) => return Said::Unavailable(e.to_string()) };
    let (name, path) = find(dir, thing);
    let record = json!({"thing": name, "who": who, "why": why, "since": now_iso()});
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    { use std::os::unix::fs::OpenOptionsExt; opts.mode(0o600); }
    match opts.open(&path) {
        Ok(mut f) => {
            let r = f.write_all(record.to_string().as_bytes()).and_then(|_| f.sync_all());
            if let Err(e) = r { let _ = std::fs::remove_file(&path); return Said::Unavailable(e.to_string()); }
            Said::Ok
        }
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => match read(&path) { Ok(r) => Said::HeldBy(held_by(&r)), Err(e) => Said::Unavailable(e.to_string()) },
        Err(e) => Said::Unavailable(e.to_string()),
    }
}

/// Keep asking until the hold is ours or `wait` runs out. Only "held by" is worth waiting on.
pub fn hold_waiting(dir: &Path, thing: &str, who: &str, why: &str, wait: Duration) -> Said {
    let end = Instant::now() + wait;
    loop {
        let said = hold(dir, thing, who, why);
        if !matches!(said, Said::HeldBy(_)) || Instant::now() >= end { return said; }
        std::thread::sleep(Duration::from_millis(50).min(end.saturating_duration_since(Instant::now())));
    }
}

/// Only the holder lets go of a fresh hold. A stale one (older than `max_age` seconds) may be let go by anyone, but
/// only with `force` and a reason, even its own holder.
pub fn release(dir: &Path, thing: &str, who: &str, force: bool, reason: &str, max_age: f64) -> Said {
    if !dir.exists() { return Said::NoHold; }
    let _turn = match take_turn(dir) { Ok(t) => t, Err(e) => return Said::Unavailable(e.to_string()) };
    let (_, path) = find(dir, thing);
    if !path.exists() { return Said::NoHold; }
    let old = match read(&path) { Ok(r) => r, Err(e) => return Said::Unavailable(e.to_string()) };
    let Some(since) = old["since"].as_str().and_then(parse_iso) else { return Said::Unavailable("the hold has no readable time".into()) };
    let stale = now_secs() - since > max_age;
    if stale {
        if !force || reason.trim().is_empty() { return Said::Stale; }
    } else if old["who"].as_str() != Some(who) {
        return Said::HeldBy(held_by(&old));
    }
    if let Err(e) = std::fs::remove_file(&path) { return Said::Unavailable(e.to_string()); }
    Said::Released(stale.then(|| reason.trim().to_string()))
}

pub fn list(dir: &Path) -> Vec<Value> {
    if !dir.exists() { return vec![]; }
    let Ok(_turn) = take_turn(dir) else { return vec![] };
    let mut files: Vec<PathBuf> = std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "json")).collect();
    files.sort();
    files.iter().filter_map(|p| read(p).ok()).collect()
}

fn now_secs() -> f64 { SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0) }

/// Now in the same spelling Python's `datetime.isoformat()` gives in UTC: `2026-12-11T19:15:08.473236+00:00`.
pub fn now_iso() -> String {
    let d = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
    iso(d.as_secs() as i64, d.subsec_micros())
}

fn iso(secs: i64, micros: u32) -> String {
    let (days, s) = (secs.div_euclid(86400), secs.rem_euclid(86400));
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{micros:06}+00:00", s / 3600, s / 60 % 60, s % 60)
}

/// Seconds since 1970 for `YYYY-MM-DDTHH:MM:SS[.ffffff][+HH:MM|Z]` (no offset is read as UTC).
pub fn parse_iso(s: &str) -> Option<f64> {
    let b = s.as_bytes();
    if b.len() < 19 || b[4] != b'-' || b[7] != b'-' || !matches!(b[10], b'T' | b' ') || b[13] != b':' || b[16] != b':' { return None; }
    let n = |r: std::ops::Range<usize>| s.get(r)?.parse::<i64>().ok();
    let (y, m, d, hh, mm, ss) = (n(0..4)?, n(5..7)?, n(8..10)?, n(11..13)?, n(14..16)?, n(17..19)?);
    let mut rest = &s[19..];
    let mut frac = 0.0;
    if let Some(r) = rest.strip_prefix('.') {
        let digits = r.find(|c: char| !c.is_ascii_digit()).unwrap_or(r.len());
        frac = format!("0.{}", &r[..digits]).parse().ok()?;
        rest = &r[digits..];
    }
    let offset = match rest {
        "" | "Z" => 0,
        o if o.len() == 6 && matches!(&o[..1], "+" | "-") && &o[3..4] == ":" => {
            let v = o[1..3].parse::<i64>().ok()? * 3600 + o[4..6].parse::<i64>().ok()? * 60;
            if o.starts_with('-') { -v } else { v }
        }
        _ => return None,
    };
    let (y2, m2) = if m <= 2 { (y - 1, m + 9) } else { (y, m - 3) };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let doy = (153 * m2 + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    Some((days * 86400 + hh * 3600 + mm * 60 + ss - offset) as f64 + frac)
}

/// `--hold <thing> --who <w> --why <y> [--wait <seconds>]`, `--release <thing> --who <w> [--force --reason <r>]
/// [--max-age <seconds>]`, `--holds`. Prints exactly `ok` when a hold is taken. Some(exit code) when one was given.
pub fn cli(app_home: &Path, args: &[String]) -> Option<i32> {
    let has = |f: &str| args.iter().any(|a| a == f);
    if !has("--hold") && !has("--release") && !has("--holds") { return None; }
    let after = |flag: &str| args.iter().position(|a| a == flag).and_then(|i| args.get(i + 1)).filter(|a| !a.starts_with("--")).map(|s| s.trim().to_string());
    let dir = folder(app_home);
    if has("--holds") {
        let all = list(&dir);
        if all.is_empty() { println!("No holds."); }
        for r in all { println!("{}: {}. {}", r["thing"].as_str().unwrap_or("?"), held_by(&r), r["why"].as_str().unwrap_or("")); }
        return Some(0);
    }
    let thing = after(if has("--hold") { "--hold" } else { "--release" }).filter(|s| !s.is_empty());
    let who = after("--who").filter(|s| !s.is_empty());
    let (Some(thing), Some(who)) = (thing, who) else { eprintln!("Say what thing and --who."); return Some(2) };
    let said = if has("--hold") {
        let Some(why) = after("--why").filter(|s| !s.is_empty()) else { eprintln!("Say --why you need the hold."); return Some(2) };
        let wait = match after("--wait").map(|s| s.parse::<f64>()) {
            None => 0.0,
            Some(Ok(w)) if w.is_finite() && w >= 0.0 => w.min(600.0),
            _ => { eprintln!("--wait takes a number of seconds."); return Some(2); }
        };
        hold_waiting(&dir, &thing, &who, &why, Duration::from_secs_f64(wait))
    } else {
        let age = match after("--max-age").map(|s| s.parse::<f64>()) {
            None => STALE_AFTER,
            Some(Ok(a)) if a.is_finite() && a > 0.0 => a,
            _ => { eprintln!("--max-age takes a positive number of seconds."); return Some(2); }
        };
        release(&dir, &thing, &who, has("--force"), &after("--reason").unwrap_or_default(), age)
    };
    println!("{said}");
    Some(match said { Said::Ok | Said::Released(_) => 0, Said::Unavailable(_) => 3, _ => 1 })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn times_round_trip() {
        let t = 1_781_204_108.473236;
        let s = iso(1_781_204_108, 473236);
        assert!((parse_iso(&s).unwrap() - t).abs() < 1e-6, "{s}");
        assert_eq!(parse_iso("1970-01-01T01:00:00+01:00"), Some(0.0));
        assert_eq!(iso(0, 0), "1970-01-01T00:00:00.000000+00:00");
    }
}
