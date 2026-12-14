//! Small shared pieces: where things live, JSON files, sha256, running other programs, local HTTP, time.

use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// Everything a command needs to know about the computer it runs on. Built once from the environment, so tests
/// can point it at a fake HOME and a fake state folder.
#[derive(Clone, Debug)]
pub struct Ctx {
    pub home: PathBuf,
    pub state: PathBuf,
    pub offline: bool,
    pub dry_run: bool,
    pub no_brainstem: bool,
    pub yes: bool,
}

impl Ctx {
    pub fn from_env() -> Ctx {
        let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."));
        let state = std::env::var_os("RAR_KEEPER_STATE").map(PathBuf::from).unwrap_or_else(|| home.join(".rar-keeper"));
        Ctx {
            home,
            state,
            offline: env_flag("RAR_KEEPER_OFFLINE"),
            dry_run: false,
            no_brainstem: env_flag("RAR_KEEPER_NO_BRAINSTEM"),
            yes: false,
        }
    }
    pub fn p(&self, name: &str) -> PathBuf { self.state.join(name) }
    pub fn rars_path(&self) -> PathBuf { self.p("rars.json") }
    pub fn seen_path(&self) -> PathBuf { self.p("seen.json") }
    pub fn config_path(&self) -> PathBuf { self.p("config.json") }
    pub fn log_path(&self) -> PathBuf { self.p("logs").join("filed.jsonl") }
    pub fn cache(&self) -> PathBuf { self.p("cache") }
    pub fn config(&self) -> Value { read_json(&self.config_path()).unwrap_or_else(|| json!({})) }
    pub fn save_config(&self, v: &Value) -> Result<(), String> { self.write_json(&self.config_path(), v) }
    /// Every file RarKeeper writes goes through here (or `write_bytes`), so `doctor` can list them and `uninstall`
    /// can remove exactly those.
    pub fn write_json(&self, path: &Path, v: &Value) -> Result<(), String> {
        let text = serde_json::to_string_pretty(v).map_err(|e| e.to_string())? + "\n";
        self.write_bytes(path, text.as_bytes())
    }
    pub fn write_bytes(&self, path: &Path, data: &[u8]) -> Result<(), String> {
        write_atomic(path, data)?;
        self.note_written(path);
        Ok(())
    }
    pub fn note_written(&self, path: &Path) {
        let list = self.p("written.json");
        if path == list { return; }
        let mut v = read_json(&list).unwrap_or_else(|| json!({"files": []}));
        let s = path.to_string_lossy().to_string();
        if let Some(a) = v["files"].as_array_mut() {
            if !a.iter().any(|x| x.as_str() == Some(&s)) {
                a.push(json!(s));
                let _ = write_atomic(&list, (serde_json::to_string_pretty(&v).unwrap_or_default() + "\n").as_bytes());
            }
        }
    }
    /// A path shown to people and AIs: `~/...` under HOME, so reports never carry a user name.
    pub fn show(&self, p: &Path) -> String { tilde(&self.home, p) }
}

pub fn env_flag(name: &str) -> bool {
    std::env::var(name).map(|v| !v.is_empty() && v != "0" && v.to_lowercase() != "false").unwrap_or(false)
}

pub fn tilde(home: &Path, p: &Path) -> String {
    match p.strip_prefix(home) {
        Ok(rest) if rest.as_os_str().is_empty() => "~".into(),
        Ok(rest) => format!("~/{}", rest.to_string_lossy().replace('\\', "/")),
        Err(_) => p.to_string_lossy().replace('\\', "/"),
    }
}

pub fn untilde(home: &Path, s: &str) -> PathBuf {
    if s == "~" { return home.to_path_buf(); }
    match s.strip_prefix("~/") { Some(r) => home.join(r), None => PathBuf::from(s) }
}

pub fn read_json(p: &Path) -> Option<Value> {
    serde_json::from_slice(&std::fs::read(p).ok()?).ok()
}

pub fn write_atomic(path: &Path, data: &[u8]) -> Result<(), String> {
    if let Some(d) = path.parent() { std::fs::create_dir_all(d).map_err(|e| format!("{}: {e}", d.display()))?; }
    let tmp = path.with_extension(format!("tmp{}", std::process::id()));
    std::fs::write(&tmp, data).map_err(|e| format!("{}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, path).map_err(|e| format!("{}: {e}", path.display()))
}

pub fn sha256(data: &[u8]) -> String {
    let d = Sha256::digest(data);
    d.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn sha256_file(p: &Path) -> Option<String> { std::fs::read(p).ok().map(|b| sha256(&b)) }

/// Seconds since 1970.
pub fn now_secs() -> u64 {
    std::env::var("RAR_KEEPER_NOW").ok().and_then(|v| v.parse().ok())
        .unwrap_or_else(|| SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0))
}

/// `2026-12-14T07:30:41Z` for a time in seconds (UTC, no time-zone library needed).
pub fn iso(secs: u64) -> String {
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    let (y, m, d) = civil(days);
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z", rem / 3600, (rem / 60) % 60, rem % 60)
}

pub fn stamp(secs: u64) -> String { iso(secs).replace(['-', ':'], "").replace('T', "-").trim_end_matches('Z').to_string() }

fn civil(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// The first program by that name on PATH (or in the usual places a Mac keeps them).
pub fn which(name: &str) -> Option<PathBuf> {
    let exts: &[&str] = if cfg!(windows) { &[".exe", ".cmd", ".bat", ""] } else { &[""] };
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
    if let Some(h) = std::env::var_os("HOME") { dirs.push(PathBuf::from(h).join(".local/bin")); }
    dirs.extend(["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"].iter().map(PathBuf::from));
    for d in dirs {
        for e in exts {
            let p = d.join(format!("{name}{e}"));
            if p.is_file() { return Some(p); }
        }
    }
    None
}

pub struct Ran { pub ok: bool, pub code: i32, pub out: String, pub err: String }

/// Run a program with a time limit; past it the program is stopped and the run counts as failed.
pub fn run(cmd: &mut Command, limit: Duration) -> Ran {
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let Ok(mut child) = cmd.spawn() else { return Ran { ok: false, code: -1, out: String::new(), err: "could not start it".into() } };
    let mut out = child.stdout.take();
    let mut err = child.stderr.take();
    let to = std::thread::spawn(move || { let mut s = String::new(); if let Some(o) = out.as_mut() { let _ = o.read_to_string(&mut s); } s });
    let te = std::thread::spawn(move || { let mut s = String::new(); if let Some(e) = err.as_mut() { let _ = e.read_to_string(&mut s); } s });
    let end = Instant::now() + limit;
    let status = loop {
        match child.try_wait() {
            Ok(Some(s)) => break Some(s),
            Ok(None) if Instant::now() < end => std::thread::sleep(Duration::from_millis(50)),
            _ => { let _ = child.kill(); let _ = child.wait(); break None; }
        }
    };
    let out = to.join().unwrap_or_default();
    let mut err = te.join().unwrap_or_default();
    if status.is_none() { err.push_str("\n(stopped: it took too long)"); }
    let code = status.and_then(|s| s.code()).unwrap_or(-1);
    Ran { ok: status.map(|s| s.success()).unwrap_or(false), code, out, err }
}

/// Run a program that may ask questions: whenever its output shows one of `answers`' texts, type the answer (once per
/// appearance). Stop it, successfully, once `done` appears; otherwise wait for it to finish or time out.
pub fn drive(cmd: &mut Command, answers: &[(&str, &str)], done: &str, limit: Duration) -> Ran {
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(unix)]
    { use std::os::unix::process::CommandExt; cmd.process_group(0); }
    let Ok(mut child) = cmd.spawn() else { return Ran { ok: false, code: -1, out: String::new(), err: "could not start it".into() } };
    let mut stdin = child.stdin.take();
    let (tx, rx) = std::sync::mpsc::channel::<Vec<u8>>();
    for mut r in [child.stdout.take().map(|o| Box::new(o) as Box<dyn Read + Send>), child.stderr.take().map(|e| Box::new(e) as Box<dyn Read + Send>)].into_iter().flatten() {
        let tx = tx.clone();
        std::thread::spawn(move || { let mut b = [0u8; 4096]; while let Ok(n) = r.read(&mut b) { if n == 0 || tx.send(b[..n].to_vec()).is_err() { break; } } });
    }
    drop(tx);
    let end = Instant::now() + limit;
    let mut seen = String::new();
    let mut answered = 0usize;
    let mut finished_ok = false;
    let status = loop {
        while let Ok(chunk) = rx.try_recv() { seen.push_str(&String::from_utf8_lossy(&chunk)); }
        let fresh = &seen[answered.min(seen.len())..];
        if let Some((pos, ans)) = answers.iter().filter_map(|(q, a)| fresh.find(q).map(|p| (p + q.len(), *a))).min_by_key(|(p, _)| *p) {
            if let Some(i) = stdin.as_mut() { let _ = i.write_all(ans.as_bytes()); let _ = i.flush(); }
            answered += pos;
        }
        if seen.contains(done) { finished_ok = true; stop_group(&mut child); break child.wait().ok(); }
        match child.try_wait() {
            Ok(Some(s)) => break Some(s),
            Ok(None) if Instant::now() < end => std::thread::sleep(Duration::from_millis(100)),
            _ => { stop_group(&mut child); break None; }
        }
    };
    drop(stdin);
    while let Ok(chunk) = rx.recv_timeout(Duration::from_millis(200)) { seen.push_str(&String::from_utf8_lossy(&chunk)); }
    let code = status.and_then(|s| s.code()).unwrap_or(-1);
    let mut err = String::new();
    if status.is_none() { err.push_str("(stopped: it took too long)"); }
    Ran { ok: finished_ok || status.map(|s| s.success()).unwrap_or(false), code: if finished_ok { 0 } else { code }, out: seen, err }
}

fn stop_group(child: &mut std::process::Child) {
    #[cfg(unix)]
    { let _ = Command::new("kill").args(["-TERM", &format!("-{}", child.id())]).status(); std::thread::sleep(Duration::from_millis(300)); }
    let _ = child.kill();
}

pub fn gh(ctx: &Ctx, args: &[&str], limit: u64) -> Option<String> {
    if ctx.offline { return None; }
    let g = std::env::var_os("RAR_KEEPER_GH").map(PathBuf::from).or_else(|| which("gh"))?;
    let r = run(Command::new(g).args(args), Duration::from_secs(limit));
    r.ok.then_some(r.out)
}

pub fn git(dir: &Path, args: &[&str]) -> Ran {
    run(Command::new("git").arg("-C").arg(dir).args(args), Duration::from_secs(300))
}

/// A plain HTTP/1.1 call to a Brainstem on this computer (127.0.0.1 only; nothing leaves the machine).
/// Returns (status, body).
pub fn http_local(url: &str, method: &str, body: Option<&str>, limit: Duration) -> Result<(u16, String), String> {
    let rest = url.strip_prefix("http://").ok_or("only http://127.0.0.1 or localhost addresses")?;
    let (hostport, path) = rest.split_once('/').map(|(h, p)| (h, format!("/{p}"))).unwrap_or((rest, "/".into()));
    let host = hostport.split(':').next().unwrap_or("");
    if host != "127.0.0.1" && host != "localhost" { return Err("only Brainstems on this computer are called".into()); }
    let addr = if host == "localhost" { hostport.replacen("localhost", "127.0.0.1", 1) } else { hostport.to_string() };
    let sock: std::net::SocketAddr = addr.parse().map_err(|_| format!("bad address {addr}"))?;
    let mut s = std::net::TcpStream::connect_timeout(&sock, Duration::from_secs(3)).map_err(|e| e.to_string())?;
    s.set_read_timeout(Some(limit)).ok();
    s.set_write_timeout(Some(limit)).ok();
    let b = body.unwrap_or("");
    let req = format!("{method} {path} HTTP/1.1\r\nHost: {hostport}\r\nConnection: close\r\nContent-Type: application/json\r\nAccept: application/json\r\nContent-Length: {}\r\n\r\n{b}", b.len());
    s.write_all(req.as_bytes()).map_err(|e| e.to_string())?;
    let mut raw = Vec::new();
    s.read_to_end(&mut raw).map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&raw).to_string();
    let (head, body) = text.split_once("\r\n\r\n").unwrap_or((&text, ""));
    let status = head.split_whitespace().nth(1).and_then(|c| c.parse().ok()).unwrap_or(0);
    let body = if head.to_lowercase().contains("transfer-encoding: chunked") { dechunk(body) } else { body.to_string() };
    Ok((status, body))
}

fn dechunk(s: &str) -> String {
    let mut out = String::new();
    let mut rest = s;
    while let Some((size, after)) = rest.split_once("\r\n") {
        let n = usize::from_str_radix(size.trim(), 16).unwrap_or(0);
        if n == 0 || after.len() < n { break; }
        out.push_str(&after[..n]);
        rest = after[n..].trim_start_matches("\r\n");
    }
    out
}

/// Files that must never be read into a RAR, a backup or a report (safety rule 1).
pub fn is_secret_path(p: &Path) -> bool {
    let n = p.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
    n == ".env" || n.starts_with(".env.") || n.starts_with(".copilot") || n.ends_with(".pem") || n.ends_with(".key")
        || n.contains("token") || n.contains("secret") || n.contains("credential") || n == "id_rsa" || n == "id_ed25519"
}

pub fn host_name() -> String {
    let r = run(&mut Command::new("hostname"), Duration::from_secs(5));
    let h = r.out.trim().split('.').next().unwrap_or("this-computer").to_lowercase();
    let h: String = h.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '-' }).collect();
    if h.is_empty() { "this-computer".into() } else { h }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn iso_dates() {
        assert_eq!(iso(0), "1970-01-01T00:00:00Z");
        assert_eq!(iso(1_797_251_441), "2026-12-14T12:30:41Z");
        assert_eq!(stamp(1_797_251_441), "20261214-123041");
    }
    #[test]
    fn secrets_are_spotted() {
        assert!(is_secret_path(Path::new("/x/.env")));
        assert!(is_secret_path(Path::new("/x/.copilot_session")));
        assert!(!is_secret_path(Path::new("/x/soul.md")));
    }
    #[test]
    fn tilde_round_trip() {
        let h = Path::new("/h/me");
        assert_eq!(tilde(h, Path::new("/h/me/src/a.py")), "~/src/a.py");
        assert_eq!(untilde(h, "~/src/a.py"), PathBuf::from("/h/me/src/a.py"));
    }
}
