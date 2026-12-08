//! Unlock more: the free app's empty slot for the paid parts (docs/ROADMAP.md, "The line: free and paid").
//!
//! A paying person is given read access to one private repo on GitHub. Here they sign in with GitHub's device flow
//! for a GitHub App (the token can only read repos that app is installed on), the app checks that the repo answers,
//! downloads the paid pack from that repo's latest release, checks every file's fingerprint, unpacks it beside the
//! app and starts its one entry command as a separate process. Losing access takes the pack away again; nothing else
//! in `~/.openrappter` is ever touched. The free app never imports or reads paid code: it only verifies bytes,
//! unpacks them and starts a command.
//!
//! The sign-in token lives only in the system keychain: never a file, never a log line, never a command argument.
use serde::Deserialize;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

/// The private repo whose readers get the paid parts.
pub const KEEPER_REPO: &str = "airaptr/openrappter-keeper";
pub const PACK_ZIP: &str = "openrappter-paid.zip";
pub const PACK_MANIFEST: &str = "paid-manifest.json";
pub const KEYCHAIN_SERVICE: &str = "openrappter-unlock";
pub const KEYCHAIN_ACCOUNT: &str = "github";
pub const RECHECK_SECS: f64 = 86400.0;
/// The programs a pack's entry may start. Anything else is refused.
pub const ENTRY_PROGRAMS: &[&str] = &["python3", "python"];

pub const TITLE: &str = "Unlock more";
pub const NOT_OPEN_YET: &str = "Paid parts aren't open yet. Everything here still works.";
pub const OFF: &str = "Paid parts are off. Everything else still works.";
pub const NO_ACCESS: &str = "This GitHub account doesn't have the paid parts yet. Everything else still works.";
pub const UNLOCKED: &str = "Unlocked. The paid parts are on.";

/// The GitHub App's client id: `OPENRAPPTER_UNLOCK_CLIENT_ID` at run time, else the one built in, else none (paid
/// isn't open yet). A client id is public, not a secret.
pub fn client_id() -> Option<String> {
    std::env::var("OPENRAPPTER_UNLOCK_CLIENT_ID").ok().filter(|s| !s.trim().is_empty())
        .or_else(|| option_env!("OPENRAPPTER_UNLOCK_CLIENT_ID").map(str::to_string).filter(|s| !s.trim().is_empty()))
}

// ---------------------------------------------------------------------------------------------------------------
// Fingerprints: SHA-256, small and dependency-free.

const K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01,
    0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
    0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
    0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08,
    0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

pub fn sha256_hex(data: &[u8]) -> String {
    let mut h: [u32; 8] = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    let mut msg = data.to_vec();
    let bits = (data.len() as u64).wrapping_mul(8);
    msg.push(0x80);
    while msg.len() % 64 != 56 { msg.push(0); }
    msg.extend_from_slice(&bits.to_be_bytes());
    for chunk in msg.chunks(64) {
        let mut w = [0u32; 64];
        for i in 0..16 { w[i] = u32::from_be_bytes([chunk[4 * i], chunk[4 * i + 1], chunk[4 * i + 2], chunk[4 * i + 3]]); }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ (!e & g);
            let t1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            hh = g; g = f; f = e; e = d.wrapping_add(t1); d = c; c = b; b = a; a = t1.wrapping_add(t2);
        }
        for (x, y) in h.iter_mut().zip([a, b, c, d, e, f, g, hh]) { *x = x.wrapping_add(y); }
    }
    h.iter().map(|x| format!("{x:08x}")).collect()
}

// ---------------------------------------------------------------------------------------------------------------
// Access: what the private repo's answer means.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Access {
    /// The repo answered: this person has the paid parts.
    Paid,
    /// The repo is hidden from this person (404) or refused (403): free.
    Free,
    /// The sign-in itself was refused (401): forget it.
    SignedOut,
    /// No answer worth acting on (offline, GitHub busy): change nothing.
    Unknown,
}

pub fn access_from_status(code: u16) -> Access {
    match code { 200 => Access::Paid, 403 | 404 => Access::Free, 401 => Access::SignedOut, _ => Access::Unknown }
}

// ---------------------------------------------------------------------------------------------------------------
// The pack's manifest.

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct PackFile { pub path: String, pub sha256: String }

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Manifest {
    #[serde(default)]
    pub schema: Option<String>,
    pub version: String,
    pub entry: Vec<String>,
    #[serde(default)]
    pub zip_sha256: Option<String>,
    pub files: Vec<PackFile>,
}

fn plain_name(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_')
        && s.chars().next().map(|c| c.is_ascii_alphanumeric()).unwrap_or(false)
}
fn is_hex64(s: &str) -> bool { s.len() == 64 && s.chars().all(|c| c.is_ascii_digit() || ('a'..='f').contains(&c)) }
/// A path inside the pack: relative, forward slashes, no `..`, no empty or hidden-root parts.
fn safe_rel(p: &str) -> bool {
    !p.is_empty() && !p.starts_with('/') && !p.contains('\\') && !p.contains(':')
        && p.split('/').all(|part| !part.is_empty() && part != "." && part != "..")
}

pub fn parse_manifest(bytes: &[u8]) -> Result<Manifest, String> {
    let m: Manifest = serde_json::from_slice(bytes).map_err(|e| format!("the pack's list can't be read ({e})"))?;
    if let Some(s) = &m.schema { if s != "openrappter-paid/1" { return Err(format!("the pack's list is a kind this app doesn't know ({s})")); } }
    if !plain_name(&m.version) { return Err("the pack's version isn't plain".into()); }
    if m.entry.is_empty() || !ENTRY_PROGRAMS.contains(&m.entry[0].as_str()) { return Err("the pack's start command isn't one this app runs".into()); }
    if m.files.is_empty() { return Err("the pack's list is empty".into()); }
    if let Some(z) = &m.zip_sha256 { if !is_hex64(z) { return Err("the pack's own fingerprint isn't readable".into()); } }
    let mut seen = BTreeSet::new();
    for f in &m.files {
        if !safe_rel(&f.path) { return Err(format!("the pack names a file outside itself ({})", f.path)); }
        if !is_hex64(&f.sha256) { return Err(format!("the pack's fingerprint for {} isn't readable", f.path)); }
        if !seen.insert(f.path.clone()) { return Err(format!("the pack names {} twice", f.path)); }
    }
    Ok(m)
}

/// Every file in `dir`, as forward-slash paths relative to it. A link is refused outright.
fn list_files(dir: &Path) -> Result<Vec<String>, String> {
    let mut out = vec![];
    let mut todo = vec![dir.to_path_buf()];
    while let Some(d) = todo.pop() {
        for e in std::fs::read_dir(&d).map_err(|e| format!("can't read the pack ({e})"))? {
            let e = e.map_err(|e| format!("can't read the pack ({e})"))?;
            let t = e.file_type().map_err(|e| format!("can't read the pack ({e})"))?;
            let p = e.path();
            if t.is_symlink() { return Err("the pack holds a link, which isn't allowed".into()); }
            if t.is_dir() { todo.push(p); continue; }
            let rel = p.strip_prefix(dir).map_err(|_| "the pack's paths are odd".to_string())?;
            out.push(rel.components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect::<Vec<_>>().join("/"));
        }
    }
    out.sort();
    Ok(out)
}

/// All or nothing: exactly the files the manifest names, each with its fingerprint. One mismatch refuses the pack.
pub fn verify_dir(dir: &Path, m: &Manifest) -> Result<(), String> {
    let have = list_files(dir)?;
    let want: Vec<String> = { let mut w: Vec<String> = m.files.iter().map(|f| f.path.clone()).collect(); w.sort(); w };
    if let Some(extra) = have.iter().find(|h| !want.contains(h)) { return Err(format!("the pack holds a file it doesn't list ({extra})")); }
    for f in &m.files {
        let bytes = std::fs::read(dir.join(&f.path)).map_err(|_| format!("the pack is missing {}", f.path))?;
        if sha256_hex(&bytes) != f.sha256 { return Err(format!("{} doesn't match its fingerprint", f.path)); }
    }
    Ok(())
}

// ---------------------------------------------------------------------------------------------------------------
// Where the pack lives: ~/.openrappter/paid/<version>/, a `current` pointer, one `previous` for Undo.

#[derive(Debug, Clone)]
pub struct PaidHome { pub root: PathBuf }

fn write_atomic(path: &Path, text: &str) -> Result<(), String> {
    let tmp = path.with_extension(format!("tmp{}", std::process::id()));
    std::fs::write(&tmp, text).map_err(|e| format!("can't save ({e})"))?;
    std::fs::rename(&tmp, path).map_err(|e| { let _ = std::fs::remove_file(&tmp); format!("can't save ({e})") })
}

impl PaidHome {
    pub fn new(root: &Path) -> Self { Self { root: root.to_path_buf() } }
    /// `<OpenRappter home>/paid`: the only folder this module ever changes.
    pub fn of_this_device() -> Self { Self::new(&crate::record::default_home().join("paid")) }

    fn pointer(&self, name: &str) -> Option<String> {
        std::fs::read_to_string(self.root.join(name)).ok().map(|s| s.trim().to_string()).filter(|s| plain_name(s) && self.root.join(s).is_dir())
    }
    pub fn current(&self) -> Option<String> { self.pointer("current") }
    pub fn previous(&self) -> Option<String> { self.pointer("previous") }
    pub fn current_dir(&self) -> Option<PathBuf> { self.current().map(|v| self.root.join(v)) }
    fn manifest_path(&self, version: &str) -> PathBuf { self.root.join(format!("{version}.manifest.json")) }
    pub fn manifest(&self, version: &str) -> Option<Manifest> { std::fs::read(self.manifest_path(version)).ok().and_then(|b| parse_manifest(&b).ok()) }

    /// Point `current` at `version` in one step (write then rename); the old current becomes `previous`.
    pub fn switch(&self, version: &str) -> Result<(), String> {
        if !plain_name(version) || !self.root.join(version).is_dir() { return Err(format!("there's no pack {version} here")); }
        let was = self.current();
        if let Some(w) = was.as_deref().filter(|w| *w != version) { write_atomic(&self.root.join("previous"), w)?; }
        write_atomic(&self.root.join("current"), version)?;
        self.prune();
        Ok(())
    }

    /// One-step undo: back to the previous pack, and the one being left becomes the previous.
    pub fn undo(&self) -> Result<String, String> {
        let prev = self.previous().ok_or("there's no earlier pack to go back to")?;
        let cur = self.current();
        write_atomic(&self.root.join("current"), &prev)?;
        match cur { Some(c) => write_atomic(&self.root.join("previous"), &c)?, None => { let _ = std::fs::remove_file(self.root.join("previous")); } }
        Ok(prev)
    }

    /// Keep only the current and previous packs (and their lists); leftovers from a half-finished download go too.
    fn prune(&self) {
        let keep: Vec<String> = [self.current(), self.previous()].into_iter().flatten().collect();
        let Ok(rd) = std::fs::read_dir(&self.root) else { return };
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if ["current", "previous", "checked"].contains(&name.as_str()) { continue; }
            let base = name.strip_suffix(".manifest.json").unwrap_or(&name).to_string();
            if keep.contains(&base) { continue; }
            let p = e.path();
            let _ = if p.is_dir() { std::fs::remove_dir_all(&p) } else { std::fs::remove_file(&p) };
        }
    }

    /// Move a verified, unpacked pack into place and switch to it. Refuses (and removes the staging) on any mismatch.
    pub fn install_unpacked(&self, staging: &Path, m: &Manifest) -> Result<String, String> {
        if let Err(e) = verify_dir(staging, m) { let _ = std::fs::remove_dir_all(staging); return Err(e); }
        let target = self.root.join(&m.version);
        if target.exists() {
            if verify_dir(&target, m).is_ok() { let _ = std::fs::remove_dir_all(staging); }
            else { std::fs::remove_dir_all(&target).map_err(|e| format!("can't replace the old pack ({e})"))?; std::fs::rename(staging, &target).map_err(|e| format!("can't put the pack in place ({e})"))?; }
        } else {
            std::fs::rename(staging, &target).map_err(|e| format!("can't put the pack in place ({e})"))?;
        }
        let list = serde_json::json!({"schema": m.schema, "version": m.version, "entry": m.entry, "zip_sha256": m.zip_sha256,
            "files": m.files.iter().map(|f| serde_json::json!({"path": f.path, "sha256": f.sha256})).collect::<Vec<_>>()});
        write_atomic(&self.manifest_path(&m.version), &list.to_string())?;
        self.switch(&m.version)?;
        Ok(m.version.clone())
    }

    /// Take the paid parts away: the whole `paid` folder, and nothing outside it.
    pub fn remove_all(&self) -> Result<(), String> {
        if self.root.file_name().map(|n| n != "paid").unwrap_or(true) { return Err("refusing to remove a folder that isn't the paid folder".into()); }
        if self.root.exists() { std::fs::remove_dir_all(&self.root).map_err(|e| format!("can't remove the paid parts ({e})"))?; }
        Ok(())
    }

    pub fn last_checked(&self) -> Option<f64> { std::fs::read_to_string(self.root.join("checked")).ok().and_then(|s| s.trim().parse().ok()) }
    pub fn mark_checked(&self, now: f64) { if std::fs::create_dir_all(&self.root).is_ok() { let _ = write_atomic(&self.root.join("checked"), &format!("{now:.0}")); } }
    /// Once a day is enough.
    pub fn due(&self, now: f64) -> bool { self.last_checked().map(|t| now - t >= RECHECK_SECS || now < t).unwrap_or(true) }
}

/// Unzip `zip` into the empty folder `into` with the system's own tool (no paid code is read, only unpacked).
pub fn unpack(zip: &Path, into: &Path) -> Result<(), String> {
    std::fs::create_dir_all(into).map_err(|e| format!("can't make a place for the pack ({e})"))?;
    let ok = if cfg!(windows) {
        Command::new("tar").arg("-xf").arg(zip).arg("-C").arg(into).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status()
    } else {
        Command::new("unzip").arg("-q").arg("-n").arg(zip).arg("-d").arg(into).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status()
    }.map(|s| s.success()).unwrap_or(false);
    if ok { Ok(()) } else { Err("the pack couldn't be unpacked".into()) }
}

/// Check the zip's own fingerprint, unpack it beside the others, verify every file, then switch. All or nothing.
pub fn install_pack(home: &PaidHome, zip: &[u8], manifest: &[u8]) -> Result<String, String> {
    let m = parse_manifest(manifest)?;
    if let Some(z) = &m.zip_sha256 { if &sha256_hex(zip) != z { return Err("the pack doesn't match its fingerprint".into()); } }
    std::fs::create_dir_all(&home.root).map_err(|e| format!("can't make the paid folder ({e})"))?;
    let tag = format!("staging-{}-{}", std::process::id(), crate::jobs::now() as u64);
    let zpath = home.root.join(format!("{tag}.zip"));
    let staging = home.root.join(&tag);
    std::fs::write(&zpath, zip).map_err(|e| format!("can't save the pack ({e})"))?;
    let r = unpack(&zpath, &staging).and_then(|_| home.install_unpacked(&staging, &m));
    let _ = std::fs::remove_file(&zpath);
    if staging.exists() { let _ = std::fs::remove_dir_all(&staging); }
    r
}

// ---------------------------------------------------------------------------------------------------------------
// Running the pack: start its entry, beside the app, gently; stop it on quit.

/// The command line that starts a pack: `nice -n 10 <entry...>` on Mac and Linux, the entry alone on Windows.
pub fn entry_argv(m: &Manifest) -> Result<Vec<String>, String> {
    if m.entry.is_empty() || !ENTRY_PROGRAMS.contains(&m.entry[0].as_str()) { return Err("the pack's start command isn't one this app runs".into()); }
    let mut v: Vec<String> = if cfg!(windows) { vec![] } else { vec!["nice".into(), "-n".into(), "10".into()] };
    v.extend(m.entry.iter().cloned());
    Ok(v)
}

/// The process for the current pack, ready to spawn: run in the pack's folder with PYTHONPATH at it.
pub fn entry_command(home: &PaidHome) -> Option<Command> {
    let v = home.current()?;
    let m = home.manifest(&v)?;
    let dir = home.root.join(&v);
    verify_dir(&dir, &m).ok()?;   // a pack changed on disk since it was checked is not started
    let argv = entry_argv(&m).ok()?;
    let mut c = Command::new(&argv[0]);
    c.args(&argv[1..]).current_dir(&dir).env("PYTHONPATH", &dir).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    Some(c)
}

static RUNNING: std::sync::Mutex<Option<std::process::Child>> = std::sync::Mutex::new(None);

/// Start the current pack if it isn't already running. Returns whether one is running now.
pub fn start_pack(home: &PaidHome) -> bool {
    let Ok(mut g) = RUNNING.lock() else { return false };
    if let Some(c) = g.as_mut() { if matches!(c.try_wait(), Ok(None)) { return true; } }
    *g = entry_command(home).and_then(|mut c| c.spawn().ok());
    g.is_some()
}

/// Stop the pack this app started (on quit, or when the paid parts go off).
pub fn stop_pack() {
    if let Ok(mut g) = RUNNING.lock() { if let Some(mut c) = g.take() { let _ = c.kill(); let _ = c.wait(); } }
}

// ---------------------------------------------------------------------------------------------------------------
// Talking to GitHub. A trait so every step can be tried against a local fake.

pub trait Net {
    /// GET `url`; `token` goes in a header, never in an argument. Returns status and body.
    fn get(&self, url: &str, accept: &str, token: Option<&str>) -> Result<(u16, Vec<u8>), String>;
    /// POST a form to `url` (JSON back).
    fn post_form(&self, url: &str, form: &[(&str, &str)]) -> Result<(u16, Vec<u8>), String>;
}

fn form_escape(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}
fn config_quote(s: &str) -> String { s.replace('\\', "\\\\").replace('"', "\\\"") }

/// The system's `curl`, configured through its standard input so a token never shows in a process list.
pub struct Curl;
impl Curl {
    fn run(config: String) -> Result<(u16, Vec<u8>), String> {
        use std::io::Write;
        let mut child = Command::new("curl").args(["-sS", "-L", "--max-time", "300", "-K", "-", "-w", "%{stderr}\n%{http_code}"])
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|_| "curl is not on this computer".to_string())?;
        child.stdin.take().ok_or("curl didn't start")?.write_all(config.as_bytes()).map_err(|_| "curl didn't start".to_string())?;
        let out = child.wait_with_output().map_err(|_| "curl stopped".to_string())?;
        let err = String::from_utf8_lossy(&out.stderr);
        let code = err.lines().last().and_then(|l| l.trim().parse::<u16>().ok()).unwrap_or(0);
        if code == 0 { return Err("GitHub couldn't be reached".into()); }
        Ok((code, out.stdout))
    }
}
impl Net for Curl {
    fn get(&self, url: &str, accept: &str, token: Option<&str>) -> Result<(u16, Vec<u8>), String> {
        let mut c = format!("url = \"{}\"\nheader = \"Accept: {}\"\nheader = \"User-Agent: openrappter\"\nheader = \"X-GitHub-Api-Version: 2022-11-28\"\n", config_quote(url), config_quote(accept));
        if let Some(t) = token { if !token_ok(t) { return Err("the sign-in looks wrong".into()); } c.push_str(&format!("header = \"Authorization: Bearer {t}\"\n")); }
        Curl::run(c)
    }
    fn post_form(&self, url: &str, form: &[(&str, &str)]) -> Result<(u16, Vec<u8>), String> {
        let body: Vec<String> = form.iter().map(|(k, v)| format!("{}={}", form_escape(k), form_escape(v))).collect();
        Curl::run(format!("url = \"{}\"\nheader = \"Accept: application/json\"\nheader = \"User-Agent: openrappter\"\ndata = \"{}\"\n", config_quote(url), config_quote(&body.join("&"))))
    }
}

/// A GitHub token is letters, digits and underscores. Anything else is refused before it goes anywhere.
pub fn token_ok(t: &str) -> bool { (10..=255).contains(&t.len()) && t.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') }

// ---------------------------------------------------------------------------------------------------------------
// GitHub's device flow (sign in on github.com with a short code; no password ever passes through the app).

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct DeviceCode { pub device_code: String, pub user_code: String, pub verification_uri: String, #[serde(default = "five_s")] pub interval: u64, #[serde(default = "fifteen_m")] pub expires_in: u64 }
fn five_s() -> u64 { 5 }
fn fifteen_m() -> u64 { 900 }

pub fn parse_device_code(bytes: &[u8]) -> Result<DeviceCode, String> {
    let d: DeviceCode = serde_json::from_slice(bytes).map_err(|_| "GitHub didn't give a sign-in code".to_string())?;
    if !d.verification_uri.starts_with("https://github.com/") { return Err("GitHub's sign-in page looked wrong".into()); }
    Ok(d)
}

#[derive(Debug, Clone, PartialEq)]
pub enum Poll { Token(String), Wait, SlowDown, Expired, Denied, Failed(String) }

pub fn parse_poll(bytes: &[u8]) -> Poll {
    let v: serde_json::Value = match serde_json::from_slice(bytes) { Ok(v) => v, Err(_) => return Poll::Failed("GitHub's answer couldn't be read".into()) };
    if let Some(t) = v.get("access_token").and_then(|t| t.as_str()) { return if token_ok(t) { Poll::Token(t.to_string()) } else { Poll::Failed("the sign-in looks wrong".into()) }; }
    match v.get("error").and_then(|e| e.as_str()).unwrap_or("") {
        "authorization_pending" => Poll::Wait,
        "slow_down" => Poll::SlowDown,
        "expired_token" => Poll::Expired,
        "access_denied" => Poll::Denied,
        e => Poll::Failed(if e.is_empty() { "GitHub's answer couldn't be read".into() } else { format!("GitHub said {e}") }),
    }
}

pub fn request_code(net: &dyn Net, client: &str) -> Result<DeviceCode, String> {
    // No scope is asked for: a GitHub App's sign-in can only read what the app was given (one repo, read only).
    let (code, body) = net.post_form("https://github.com/login/device/code", &[("client_id", client)])?;
    if code != 200 { return Err(format!("GitHub didn't give a sign-in code ({code})")); }
    parse_device_code(&body)
}

/// Wait for the person to say yes on github.com. `sleep` is how long to wait between asks (a fake in tests).
pub fn wait_for_token(net: &dyn Net, client: &str, d: &DeviceCode, sleep: &dyn Fn(u64)) -> Result<String, String> {
    let mut interval = d.interval.max(1);
    let mut waited = 0;
    while waited <= d.expires_in {
        sleep(interval); waited += interval;
        let (_, body) = net.post_form("https://github.com/login/oauth/access_token",
            &[("client_id", client), ("device_code", &d.device_code), ("grant_type", "urn:ietf:params:oauth:grant-type:device_code")])?;
        match parse_poll(&body) {
            Poll::Token(t) => return Ok(t),
            Poll::Wait => {}
            Poll::SlowDown => interval += 5,
            Poll::Expired => return Err("the code ran out of time. Try again.".into()),
            Poll::Denied => return Err("the sign-in was turned down".into()),
            Poll::Failed(e) => return Err(e),
        }
    }
    Err("the code ran out of time. Try again.".into())
}

// ---------------------------------------------------------------------------------------------------------------
// The token's only home: the system keychain.

pub trait Vault {
    fn get(&self) -> Option<String>;
    fn put(&self, token: &str) -> Result<(), String>;
    fn forget(&self);
}

pub struct Keychain;
#[cfg(target_os = "macos")]
impl Keychain {
    /// `security -i` reads its commands from standard input, so the token is never a command-line argument.
    fn interactive(line: &str) -> bool {
        use std::io::Write;
        let Ok(mut c) = Command::new("/usr/bin/security").arg("-i").stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn() else { return false };
        if let Some(mut i) = c.stdin.take() { let _ = i.write_all(line.as_bytes()); let _ = i.write_all(b"\n"); }
        c.wait().map(|s| s.success()).unwrap_or(false)
    }
}
#[cfg(target_os = "macos")]
impl Vault for Keychain {
    fn get(&self) -> Option<String> {
        let o = Command::new("/usr/bin/security").args(["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", KEYCHAIN_ACCOUNT, "-w"])
            .stdin(Stdio::null()).stderr(Stdio::null()).output().ok()?;
        let t = String::from_utf8_lossy(&o.stdout).trim().to_string();
        (o.status.success() && token_ok(&t)).then_some(t)
    }
    fn put(&self, token: &str) -> Result<(), String> {
        if !token_ok(token) { return Err("the sign-in looks wrong".into()); }
        let ok = Keychain::interactive(&format!("add-generic-password -U -s {KEYCHAIN_SERVICE} -a {KEYCHAIN_ACCOUNT} -l \"OpenRappter unlock\" -w {token}"));
        if ok && self.get().as_deref() == Some(token) { Ok(()) } else { Err("the sign-in couldn't be kept in the keychain".into()) }
    }
    fn forget(&self) {
        let _ = Command::new("/usr/bin/security").args(["delete-generic-password", "-s", KEYCHAIN_SERVICE, "-a", KEYCHAIN_ACCOUNT])
            .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status();
    }
}
/// Off the Mac the keychain isn't wired yet: nothing is kept, so paid stays off (never a file in its place).
#[cfg(not(target_os = "macos"))]
impl Vault for Keychain {
    fn get(&self) -> Option<String> { None }
    fn put(&self, _token: &str) -> Result<(), String> { Err("keeping the sign-in safely isn't built for this computer yet".into()) }
    fn forget(&self) {}
}

// ---------------------------------------------------------------------------------------------------------------
// The whole check: access, then the latest pack.

pub fn check_access(net: &dyn Net, token: &str) -> Access { check_access_in(net, token, KEEPER_REPO) }
pub fn check_access_in(net: &dyn Net, token: &str, repo: &str) -> Access {
    match net.get(&format!("https://api.github.com/repos/{repo}"), "application/vnd.github+json", Some(token)) {
        Ok((code, _)) => access_from_status(code),
        Err(_) => Access::Unknown,
    }
}

/// The latest release's manifest and zip, downloaded through the asset API (bytes, not a web page).
pub fn fetch_latest(net: &dyn Net, token: &str) -> Result<(Vec<u8>, Vec<u8>), String> { fetch_latest_in(net, token, KEEPER_REPO) }
pub fn fetch_latest_in(net: &dyn Net, token: &str, repo: &str) -> Result<(Vec<u8>, Vec<u8>), String> {
    let (code, body) = net.get(&format!("https://api.github.com/repos/{repo}/releases/latest"), "application/vnd.github+json", Some(token))?;
    if code != 200 { return Err(format!("there's no paid pack to download yet ({code})")); }
    let rel: serde_json::Value = serde_json::from_slice(&body).map_err(|_| "the release couldn't be read".to_string())?;
    let id = |name: &str| rel.get("assets").and_then(|a| a.as_array()).and_then(|a| a.iter().find(|x| x.get("name").and_then(|n| n.as_str()) == Some(name)))
        .and_then(|x| x.get("id")).and_then(|i| i.as_u64());
    let (Some(mid), Some(zid)) = (id(PACK_MANIFEST), id(PACK_ZIP)) else { return Err("the release has no paid pack in it".into()) };
    let asset = |i: u64| -> Result<Vec<u8>, String> {
        let (c, b) = net.get(&format!("https://api.github.com/repos/{repo}/releases/assets/{i}"), "application/octet-stream", Some(token))?;
        if c == 200 { Ok(b) } else { Err(format!("the pack couldn't be downloaded ({c})")) }
    };
    Ok((asset(mid)?, asset(zid)?))
}

#[derive(Debug, Clone, PartialEq)]
pub enum Outcome {
    /// A new pack is in place.
    Unlocked(String),
    /// The pack in place is already the latest.
    Current(String),
    /// Signed in but no access: no pack (and none removed, since there was none).
    NoAccess,
    /// Access is gone: the pack was removed.
    Off,
    /// Couldn't tell (offline): nothing changed.
    Unchanged(String),
}

/// Check access and bring the pack in line with it. Never touches anything outside `home.root`.
pub fn refresh(net: &dyn Net, home: &PaidHome, vault: &dyn Vault, now: f64) -> Outcome {
    let o = refresh_base(net, home, vault, now);
    // The layers it names follow it: on with access, off without (and all off when the base pack is gone).
    let _ = refresh_layers(net, home, vault, now);
    o
}
fn refresh_base(net: &dyn Net, home: &PaidHome, vault: &dyn Vault, now: f64) -> Outcome {
    let Some(token) = vault.get() else {
        if home.current().is_some() { stop_pack(); let _ = home.remove_all(); return Outcome::Off; }
        return Outcome::Unchanged("not signed in".into());
    };
    match check_access(net, &token) {
        Access::Paid => {
            let r = fetch_latest(net, &token).and_then(|(m, z)| {
                let mv = parse_manifest(&m)?.version;
                if home.current().as_deref() == Some(mv.as_str()) && home.current_dir().zip(home.manifest(&mv)).map(|(d, man)| verify_dir(&d, &man).is_ok()).unwrap_or(false) {
                    return Ok(Outcome::Current(mv));
                }
                install_pack(home, &z, &m).map(Outcome::Unlocked)
            });
            home.mark_checked(now);
            r.unwrap_or_else(Outcome::Unchanged)
        }
        a @ (Access::Free | Access::SignedOut) => {
            if a == Access::SignedOut { vault.forget(); }
            let had = home.current().is_some();
            stop_pack();
            let _ = home.remove_all();
            if a == Access::Free { home.mark_checked(now); }
            if had { Outcome::Off } else { Outcome::NoAccess }
        }
        Access::Unknown => Outcome::Unchanged("GitHub couldn't be reached".into()),
    }
}

fn plain_repo(r: &str) -> bool { r.split('/').count() == 2 && r.chars().all(|c| c.is_ascii_alphanumeric() || "-_./".contains(c)) && !r.contains("..") && !r.starts_with('/') }

/// Where chosen RAR stacks are kept: next to `paid`.
pub fn stacks_dir(base: &PaidHome) -> PathBuf { base.root.parent().map(|p| p.join("stacks")).unwrap_or_else(|| base.root.join("..").join("stacks")) }

/// The RAR stacks this person chose (only ones that name OpenRappter layers).
pub fn chosen_stacks(dir: &Path) -> Vec<serde_json::Value> {
    let mut v: Vec<_> = std::fs::read_dir(dir).map(|d| d.filter_map(Result::ok).collect()).unwrap_or_default();
    v.sort_by_key(|e: &std::fs::DirEntry| e.file_name());
    v.iter().filter_map(|e| std::fs::read_to_string(e.path()).ok()).filter_map(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .filter(|s| s["install"]["type"] == "openrappter_layers").collect()
}

/// Where RAR serves its stacks.
pub const RAR_STACKS: &str = "https://kody-w.github.io/RAR/stacks";

/// Choose a RAR stack: fetch its pack.json, check it names OpenRappter layers, keep it. Returns its display name.
/// The layers it names come on at the next check, each only if this person has access to that layer's repo.
pub fn choose_stack(net: &dyn Net, dir: &Path, name: &str) -> Result<String, String> {
    if !plain_name(name) { return Err("That isn't a set-up name.".into()); }
    let (code, body) = net.get(&format!("{RAR_STACKS}/{name}/pack.json"), "application/json", None)?;
    if code != 200 { return Err(format!("There's no set-up called {name}.")); }
    let v: serde_json::Value = serde_json::from_slice(&body).map_err(|_| "That set-up couldn't be read.".to_string())?;
    if !v["schema"].as_str().unwrap_or("").starts_with("rapp-rar-stack/") || v["install"]["type"] != "openrappter_layers" || v["name"] != name {
        return Err(format!("{name} isn't a set-up for OpenRappter."));
    }
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    std::fs::write(dir.join(format!("{name}.json")), &body).map_err(|e| e.to_string())?;
    Ok(v["display_name"].as_str().unwrap_or(name).to_string())
}

/// Stop using a stack; its layers come off at the next check unless another chosen stack names them.
pub fn drop_stack(dir: &Path, name: &str) -> bool { plain_name(name) && std::fs::remove_file(dir.join(format!("{name}.json"))).is_ok() }

/// Take one paid layer off. Only ever a plainly named folder directly inside `paid-layers`.
fn remove_layer(root: &Path, name: &str) {
    if !plain_name(name) || root.file_name().map(|n| n != "paid-layers").unwrap_or(true) { return; }
    let _ = std::fs::remove_dir_all(root.join(name));
}

/// Layer repos: the base pack may name more private repos (`layers.json`: {"layers": [{"name", "repo"}]}), each a
/// layer of its own. A person is given a layer by being given access to its repo; each is checked and kept on its
/// own (`paid-layers/<name>/`), and taken off when access goes. Returns each layer's name and what happened.
pub fn refresh_layers(net: &dyn Net, base: &PaidHome, vault: &dyn Vault, now: f64) -> Vec<(String, Outcome)> {
    let root = base.root.parent().map(|p| p.join("paid-layers")).unwrap_or_else(|| base.root.join("..").join("paid-layers"));
    // Named by the base pack's layers.json, and by every RAR stack this person chose (stacks/<name>.json).
    let mut lists: Vec<serde_json::Value> = vec![];
    if let Some(v) = base.current_dir().and_then(|d| std::fs::read_to_string(d.join("layers.json")).ok()).and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok()) {
        lists.push(v["layers"].clone());
    }
    for s in chosen_stacks(&stacks_dir(base)) { lists.push(s["install"]["layers"].clone()); }
    let mut named: Vec<(String, String)> = vec![];
    for l in lists.iter().filter_map(|v| v.as_array()).flatten() {
        let Some((n, r)) = l["name"].as_str().zip(l["repo"].as_str()) else { continue };
        if plain_name(n) && plain_repo(r) && !named.iter().any(|(x, _)| x == n) { named.push((n.to_string(), r.to_string())); }
    }
    if vault.get().is_none() { named.clear(); }
    // Layers no longer named (or base pack gone) are taken off.
    if let Ok(d) = std::fs::read_dir(&root) {
        for e in d.filter_map(Result::ok) { let n = e.file_name().to_string_lossy().to_string(); if !named.iter().any(|(x, _)| *x == n) { remove_layer(&root, &n); } }
    }
    let Some(token) = vault.get() else { return vec![] };
    named.into_iter().map(|(name, repo)| {
        let home = PaidHome::new(&root.join(&name));
        let out = match check_access_in(net, &token, &repo) {
            Access::Paid => {
                let r = fetch_latest_in(net, &token, &repo).and_then(|(m, z)| {
                    let mv = parse_manifest(&m)?.version;
                    if home.current().as_deref() == Some(mv.as_str()) && home.current_dir().zip(home.manifest(&mv)).map(|(d, man)| verify_dir(&d, &man).is_ok()).unwrap_or(false) { return Ok(Outcome::Current(mv)); }
                    install_pack(&home, &z, &m).map(Outcome::Unlocked)
                });
                home.mark_checked(now); r.unwrap_or_else(Outcome::Unchanged)
            }
            Access::Free | Access::SignedOut => { let had = home.current().is_some(); remove_layer(&root, &name); if had { Outcome::Off } else { Outcome::NoAccess } }
            Access::Unknown => Outcome::Unchanged("GitHub couldn't be reached".into()),
        };
        (name, out)
    }).collect()
}

/// Once a day, if this computer was ever unlocked. None when nothing was due.
pub fn recheck_if_due(net: &dyn Net, home: &PaidHome, vault: &dyn Vault, now: f64) -> Option<Outcome> {
    if !home.root.exists() || !home.due(now) { return None; }
    Some(refresh(net, home, vault, now))
}

/// What a card says for an outcome: (headline, one line).
pub fn words(o: &Outcome) -> (String, String) {
    match o {
        Outcome::Unlocked(v) | Outcome::Current(v) => (UNLOCKED.into(), format!("Paid pack {v} is in place. Everything you had still works the same.")),
        Outcome::NoAccess => (TITLE.into(), NO_ACCESS.into()),
        Outcome::Off => (OFF.into(), String::new()),
        Outcome::Unchanged(why) => (TITLE.into(), format!("That didn't work: {why}. Nothing changed.")),
    }
}

/// The code card's line.
pub fn code_words(d: &DeviceCode) -> String {
    format!("Your code is {}. Press Open GitHub, type the code there and say yes. I'll wait here.", d.user_code)
}

/// The whole unlock, start to end. `show` is told each step (the code to type, then the result).
pub enum Step { Code(DeviceCode), Done(Outcome), NotOpen }
pub fn unlock(net: &dyn Net, vault: &dyn Vault, home: &PaidHome, client: Option<String>, sleep: &dyn Fn(u64), show: &dyn Fn(Step)) {
    let Some(client) = client else { show(Step::NotOpen); return };
    let d = match request_code(net, &client) { Ok(d) => d, Err(e) => { show(Step::Done(Outcome::Unchanged(e))); return } };
    show(Step::Code(d.clone()));
    let token = match wait_for_token(net, &client, &d, sleep) { Ok(t) => t, Err(e) => { show(Step::Done(Outcome::Unchanged(e))); return } };
    if let Err(e) = vault.put(&token) { show(Step::Done(Outcome::Unchanged(e))); return; }
    let o = refresh(net, home, vault, crate::jobs::now());
    if matches!(o, Outcome::Unlocked(_) | Outcome::Current(_)) { start_pack(home); }
    show(Step::Done(o));
}
