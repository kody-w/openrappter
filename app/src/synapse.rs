//! Synapse: one host that lets many Brainstems (homes) share one computer.
//!
//! A home is a folder: `homes/<name>/{agents/, memory/, soul.md, card.json}`. The unchanged Python Brainstem kernel
//! answers. Synapse keeps K spare Python workers already started (warm). Each chat takes one spare; the spare loads
//! only that home, answers, writes only to that home's `memory/`, and exits. A replacement starts in the background.
//! Pinned homes keep one long-lived worker. Works on every desktop because nothing forks: spares are new processes.
//!
//! The pure pieces (card, routes, spare counting, the unload check) are at the top and have tests.
//! The runtime (processes, HTTP, undo, cleaning log) is below them.
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

// ── card ──────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Lane {
    #[default]
    Quick,
    Pinned,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Card {
    pub name: String,
    pub old_port: Option<u16>,
    #[serde(default)]
    pub lane: Lane,
    #[serde(default, alias = "owner_world")]
    pub world: Option<String>,
    /// RFC 3339 UTC, e.g. "2026-12-31T00:00:00Z". None = never.
    #[serde(default)]
    pub expires: Option<String>,
    /// Optional: the command this home answers through (the prompt is added as its last word), e.g.
    /// "copilot.cmd -s -p" on a Windows PC. Needs a worker layer that can answer through a command (own_ai.py).
    /// None = the kernel's own way.
    #[serde(default)]
    pub ai: Option<String>,
    /// Optional: where this home's chat log is saved. Default `synapse/books/<home>.json`. A Brainstem that moves
    /// in keeps its old place.
    #[serde(default)]
    pub book: Option<PathBuf>,
    /// Optional: this home's own kernel folder, so one Synapse holds homes on different kernels. None = synapse.json's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kernel: Option<PathBuf>,
    /// Optional: this home's own layer file (apply()), loaded before its kernel. None = synapse.json's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layer: Option<PathBuf>,
    /// Optional: this home's own Python (its kernel's packages). None = synapse.json's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub python: Option<PathBuf>,
    /// Optional: settings this home's workers start with (answering command, model, data folder...). Never secrets.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub env: BTreeMap<String, String>,
    /// Optional: this home's agents/ and soul.md come from this GitHub repo (owner/name) at `sha`, not the folder.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repo: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sha: Option<String>,
    /// Optional: this home may grow (its agents write new agents, its soul, files), as a Brainstem of its own may. Only its
    /// card stays fixed. Off: anything changed outside `memory/` fails the call.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub grows: bool,
}

/// What a worker is started with. Homes with the same profile share one warm parent.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct Profile {
    pub python: Option<PathBuf>,
    pub kernel: PathBuf,
    pub layer: Option<PathBuf>,
    pub env: BTreeMap<String, String>,
}

impl Profile {
    /// The home's own kernel, layer and settings, falling back to synapse.json's kernel and layer.
    pub fn of(card: &Card, kernel: &Path, layer: Option<&Path>) -> Profile {
        Profile {
            python: card.python.clone(),
            kernel: card.kernel.clone().unwrap_or_else(|| kernel.to_path_buf()),
            layer: card.layer.clone().or_else(|| layer.map(Path::to_path_buf)),
            env: card.env.clone(),
        }
    }
    /// True when this is synapse.json's own set (shares the normal spares).
    pub fn is_default(&self, kernel: &Path, layer: Option<&Path>) -> bool {
        self.python.is_none() && self.kernel == kernel && self.layer.as_deref() == layer && self.env.is_empty()
    }
}

pub fn parse_card(text: &str) -> Result<Card, String> {
    let c: Card = serde_json::from_str(text).map_err(|e| format!("card.json: {e}"))?;
    if c.name.trim().is_empty() || c.name.contains(['/', '\\']) || c.name.starts_with('.') {
        return Err(format!("card.json: bad name {:?}", c.name));
    }
    if c.ai.as_deref().is_some_and(|a| a.trim().is_empty()) {
        return Err("card.json: ai is empty; leave it out to use the kernel's own way".into());
    }
    if let Some(e) = &c.expires {
        parse_utc(e).ok_or(format!("card.json: bad expires {e:?}"))?;
    }
    match (&c.repo, &c.sha) {
        (None, None) => {}
        (Some(r), Some(s)) => crate::synapse_repo::check_pointer(r, s).map_err(|e| format!("card.json: {e}"))?,
        _ => return Err("card.json: repo and sha go together".into()),
    }
    Ok(c)
}

/// Seconds since 1970 for "YYYY-MM-DDTHH:MM:SSZ" (or a date alone). No time zones other than Z.
pub fn parse_utc(s: &str) -> Option<u64> {
    let s = s.trim().trim_end_matches('Z');
    let (date, time) = s.split_once('T').unwrap_or((s, "00:00:00"));
    let d: Vec<i64> = date.split('-').map(|x| x.parse().ok()).collect::<Option<_>>()?;
    let t: Vec<i64> = time.split(':').map(|x| x.split('.').next()?.parse().ok()).collect::<Option<_>>()?;
    if d.len() != 3 || t.len() != 3 || !(1..=12).contains(&d[1]) || !(1..=31).contains(&d[2]) {
        return None;
    }
    // days from civil (Howard Hinnant)
    let (y, m, dd) = (if d[1] <= 2 { d[0] - 1 } else { d[0] }, d[1], d[2]);
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + dd - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    let secs = days * 86400 + t[0] * 3600 + t[1] * 60 + t[2];
    u64::try_from(secs).ok()
}

pub fn is_expired(card: &Card, now_secs: u64) -> bool {
    card.expires.as_deref().and_then(parse_utc).is_some_and(|e| e <= now_secs)
}

/// The home a chat's `user_guid` names. The GUID is the address: the home folder named by it holds that caller's
/// agents (hotloaded for this call only) and its memory. Only a well-formed GUID (8-4-4-4-12 hex) counts, so the
/// cloud kernel's deliberately invalid shared GUID ("c0p110t0-...") never picks a home.
pub fn guid_home(v: &serde_json::Value) -> Option<String> {
    let g = v.get("user_guid")?.as_str()?.trim().to_lowercase();
    let parts: Vec<&str> = g.split('-').collect();
    let ok = parts.len() == 5 && parts.iter().zip([8, 4, 4, 4, 12]).all(|(p, n)| p.len() == n && p.bytes().all(|b| b.is_ascii_hexdigit()));
    ok.then_some(g)
}

// ── routes ────────────────────────────────────────────────────────────────────

/// Which port answers for which home. The main port takes `{"home": name, ...}`; each home's old port answers for
/// that home with the kernel's own `/chat` body, so existing callers keep working.
#[derive(Debug, Default, PartialEq)]
pub struct Routes {
    pub by_port: BTreeMap<u16, String>,
}

pub fn build_routes(cards: &[Card], main_port: u16, allowed: std::ops::RangeInclusive<u16>) -> Result<Routes, String> {
    build_routes_allowing(cards, main_port, allowed, &[])
}

/// Like build_routes, plus old ports outside the range that are named one by one.
pub fn build_routes_allowing(cards: &[Card], main_port: u16, allowed: std::ops::RangeInclusive<u16>, extra: &[u16]) -> Result<Routes, String> {
    let mut r = Routes::default();
    for c in cards {
        let Some(p) = c.old_port else { continue };
        if !allowed.contains(&p) && !extra.contains(&p) {
            return Err(format!("{}: old_port {p} is outside {}-{}", c.name, allowed.start(), allowed.end()));
        }
        if p == main_port {
            return Err(format!("{}: old_port {p} is the main port", c.name));
        }
        if let Some(other) = r.by_port.insert(p, c.name.clone()) {
            return Err(format!("old_port {p} claimed by both {other} and {}", c.name));
        }
    }
    Ok(r)
}

/// Which home a request is for: the port's home, else the `home` field.
pub fn resolve_home(routes: &Routes, port: u16, body_home: Option<&str>) -> Option<String> {
    routes.by_port.get(&port).cloned().or_else(|| body_home.map(str::to_string))
}

// ── spares in the Brainstem bundle ─────────────────────────────────────────────────────

/// Counts only; the runtime owns the processes. `ready` are warm spares waiting; `starting` are being started.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct SpareCount {
    pub want: usize,
    pub ready: usize,
    pub starting: usize,
    pub taken: u64,
    pub exited: u64,
}

impl SpareCount {
    pub fn new(want: usize) -> Self {
        SpareCount { want, ..Default::default() }
    }
    /// How many new spares to start now so ready + starting reaches `want`.
    pub fn to_start(&self) -> usize {
        self.want.saturating_sub(self.ready + self.starting)
    }
    pub fn started(&mut self, n: usize) {
        self.starting += n;
    }
    pub fn became_ready(&mut self) {
        self.starting = self.starting.saturating_sub(1);
        self.ready += 1;
    }
    pub fn failed_to_start(&mut self) {
        self.starting = self.starting.saturating_sub(1);
    }
    /// A chat takes a spare. False when none is ready (the caller waits).
    pub fn take(&mut self) -> bool {
        if self.ready == 0 {
            return false;
        }
        self.ready -= 1;
        self.taken += 1;
        true
    }
    pub fn worker_exited(&mut self) {
        self.exited += 1;
    }
    /// Every taken spare must exit (unload is guaranteed). Live = taken and not yet exited.
    pub fn live_taken(&self) -> u64 {
        self.taken - self.exited.min(self.taken)
    }
}

/// Where this home's chat log is saved: the card's `book`, else `<state>/books/<home>.json`.
pub fn book_path(card: &Card, state: &Path) -> PathBuf {
    card.book.clone().unwrap_or_else(|| state.join("books").join(format!("{}.json", card.name)))
}

/// Paths Synapse answers itself. Anything else on a home's port goes to that home's kernel.
pub fn synapse_owns(method: &str, path: &str) -> bool {
    matches!((method, path.split('?').next().unwrap_or("")), ("GET", "/health") | ("POST", "/chat") | ("POST", "/undo"))
}

/// Bytes <-> a JSON string with one char per byte (U+0000..U+00FF), so any body passes through without base64.
pub fn bytes_to_latin1(b: &[u8]) -> String { b.iter().map(|&c| c as char).collect() }
pub fn latin1_to_bytes(s: &str) -> Vec<u8> { s.chars().map(|c| c as u32 as u8).collect() }

/// The one line a worker reads for one call. Carries the home's own answering command when its card names one.
pub fn job_for(card: &Card, home: &Path, book: &Path, body: &serde_json::Value) -> serde_json::Value {
    let mut j = serde_json::json!({"home": home, "book": book, "body": body});
    if let Some(ai) = &card.ai {
        j["ai"] = ai.clone().into();
    }
    j
}

// ── unload check  ────────────────────────────────────────────────

pub type FileSet = BTreeMap<String, u64>; // relative path ("/" separators) -> content hash

#[derive(Debug, Default, PartialEq, Serialize)]
pub struct UnloadReport {
    pub memory_writes: Vec<String>,
    pub leaks: Vec<String>,
}

impl UnloadReport {
    pub fn clean(&self) -> bool {
        self.leaks.is_empty()
    }
}

/// After a call the home folder must be its base set plus its own memory writes. Anything added, removed or changed
/// outside `memory/` is a leak, and fails the call.
pub fn unload_check(before: &FileSet, after: &FileSet) -> UnloadReport {
    let mut rep = UnloadReport::default();
    let keys: BTreeSet<&String> = before.keys().chain(after.keys()).collect();
    for k in keys {
        if before.get(k) == after.get(k) {
            continue;
        }
        if k.starts_with("memory/") {
            rep.memory_writes.push(k.clone());
        } else {
            let what = match (before.contains_key(k), after.contains_key(k)) {
                (false, true) => "added",
                (true, false) => "removed",
                _ => "changed",
            };
            rep.leaks.push(format!("{what}: {k}"));
        }
    }
    rep
}

pub fn file_set(dir: &Path) -> FileSet {
    fn walk(base: &Path, d: &Path, out: &mut FileSet) {
        let Ok(rd) = std::fs::read_dir(d) else { return };
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() {
                walk(base, &p, out);
            } else if let Ok(bytes) = std::fs::read(&p) {
                use std::hash::{Hash, Hasher};
                let mut h = std::collections::hash_map::DefaultHasher::new();
                bytes.hash(&mut h);
                let rel = p.strip_prefix(base).unwrap().components()
                    .map(|c| c.as_os_str().to_string_lossy().into_owned()).collect::<Vec<_>>().join("/");
                out.insert(rel, h.finish());
            }
        }
    }
    let mut out = FileSet::new();
    walk(dir, dir, &mut out);
    out
}

// ── runtime ───────────────────────────────────────────────────────────────────

/// Who waits for which chat to end.
type Waiting = Arc<Mutex<BTreeMap<u64, std::sync::mpsc::Sender<(u32, i32)>>>>;
/// How long one answer may take.
pub const LONGEST: Duration = Duration::from_secs(400);

pub struct Config {
    pub root: PathBuf,   // holds homes/ and synapse/ (state); any folder works (portable)
    pub kernel: PathBuf, // the pinned kernel folder (brainstem.py)
    pub python: PathBuf,
    pub worker: PathBuf, // synapse/worker.py
    pub layer: Option<PathBuf>, // optional file with apply(), loaded by each worker before the kernel
    pub spares: usize,
    pub main_port: u16,
    /// Fork (one warm parent, a fresh child per chat; Mac/Linux) or Spares (warm spare processes; every desktop).
    pub style: Style,
    /// Spares style only: pinned homes keep their own long-lived worker. False = they share the spares (less memory).
    pub keep_pinned: bool,
    /// Optional site-packages folder, so Windows can run the real Python instead of the venv launcher.
    pub site: Option<PathBuf>,
    /// Passed to workers as SYNAPSE_MODEL ("kernel" = the kernel's own choice).
    pub model: Option<String>,
    /// Most homes awake at once; the rest wait in line for `wait_ms`, then are refused.
    pub max_wakes: usize,
    pub wait_ms: u64,
    /// The socket file workers use to ask another home (passed to them as SYNAPSE_SOCKET).
    pub socket: Option<PathBuf>,
    /// Other computers: name -> command that sends one chat there.
    pub machines: BTreeMap<String, Vec<String>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Style {
    Fork,
    Spares,
}

impl Style {
    /// Fork where the system has it; spares on Windows.
    /// `SYNAPSE_STYLE=spares` works on a Mac as it does on Windows, to try it there.
    pub fn default_here() -> Style { if cfg!(unix) && std::env::var("SYNAPSE_STYLE").as_deref() != Ok("spares") { Style::Fork } else { Style::Spares } }
}

/// How many Python processes Synapse keeps while awake and idle (no chat running).
pub fn warm_workers(style: Style, spares: usize, pinned_homes_seen: usize, keep_pinned: bool) -> usize {
    match style {
        Style::Fork => 1,
        Style::Spares => spares + if keep_pinned { pinned_homes_seen } else { 0 },
    }
}

/// The one warm parent in fork style, and the calls waiting on its children.
struct Zygote {
    child: Child,
    stdin: Mutex<ChildStdin>,
    waiting: Waiting,
    next: std::sync::atomic::AtomicU64,
}

struct Spare {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
}

pub struct Synapse {
    pub cfg: Config,
    pub count: Mutex<SpareCount>,
    ready: Mutex<Vec<Spare>>,
    pinned: Mutex<BTreeMap<String, Arc<Mutex<Option<Spare>>>>>,
    log_lock: Mutex<()>,
    pub clock: Mutex<crate::synapse_wake::IdleClock>,
    zygotes: Mutex<BTreeMap<Profile, Arc<Zygote>>>,
    home_locks: Mutex<BTreeMap<String, Arc<crate::synapse_swarm::WakeGate>>>,
    pub wakes: crate::synapse_swarm::WakeGate,
    looks: crate::synapse_swarm::WakeGate,
    /// Worker starts that failed in a row, and what the last one said.
    bad_starts: Mutex<(u32, String)>,
}

pub fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

impl Synapse {
    pub fn new(cfg: Config) -> Arc<Self> {
        let want = cfg.spares;
        let wakes = crate::synapse_swarm::WakeGate::new(cfg.max_wakes);
        Arc::new(Synapse { bad_starts: Default::default(), wakes, looks: crate::synapse_swarm::WakeGate::new(2), cfg, count: Mutex::new(SpareCount::new(want)), ready: Mutex::new(vec![]),
            pinned: Mutex::new(BTreeMap::new()), log_lock: Mutex::new(()),
            clock: Mutex::new(crate::synapse_wake::IdleClock::new(600, now_secs())),
            zygotes: Mutex::new(BTreeMap::new()), home_locks: Mutex::new(BTreeMap::new()) })
    }
    pub fn homes_dir(&self) -> PathBuf { self.cfg.root.join("homes") }
    pub fn state(&self) -> PathBuf { self.cfg.root.join("synapse") }

    pub fn log(&self, event: &str, mut fields: serde_json::Value) {
        fields["t"] = now_secs().into();
        fields["event"] = event.into();
        let _g = self.log_lock.lock().unwrap();
        let _ = std::fs::create_dir_all(self.state());
        crate::logcap::append_line(&self.state().join("synapse.log"), &fields.to_string(), crate::logcap::LIMIT);
        eprintln!("{fields}");
    }

    pub fn cards(&self) -> Vec<Card> {
        let mut v = vec![];
        if let Ok(rd) = std::fs::read_dir(self.homes_dir()) {
            for e in rd.flatten() {
                if let Ok(t) = std::fs::read_to_string(e.path().join("card.json")) {
                    match parse_card(&t) {
                        Ok(c) => v.push(c),
                        Err(err) => self.log("card.bad", serde_json::json!({"home": e.file_name().to_string_lossy(), "error": err})),
                    }
                }
            }
        }
        v.sort_by(|a, b| a.name.cmp(&b.name));
        v
    }

    /// Cleaning: expired homes move to synapse/expired/ (reversible) and the move is logged.
    pub fn clean_expired(&self) {
        let now = now_secs();
        for c in self.cards() {
            if is_expired(&c, now) {
                let dest = self.state().join("expired").join(format!("{}-{now}", c.name));
                let _ = std::fs::create_dir_all(dest.parent().unwrap());
                let ok = std::fs::rename(self.homes_dir().join(&c.name), &dest).is_ok();
                self.log("cleaned.expired_home", serde_json::json!({"home": c.name, "expires": c.expires, "moved": ok}));
            }
        }
    }

    fn default_profile(&self) -> Profile {
        Profile { python: None, kernel: self.cfg.kernel.clone(), layer: self.cfg.layer.clone(), env: BTreeMap::new() }
    }

    fn spawn_worker(&self, pinned: bool) -> Result<Spare, String> { self.spawn_python(if pinned { "--loop" } else { "" }) }

    fn spawn_python(&self, mode: &str) -> Result<Spare, String> { self.spawn_python_for(mode, &self.default_profile()) }

    fn spawn_python_for(&self, mode: &str, prof: &Profile) -> Result<Spare, String> {
        let mut cmd = if cfg!(unix) {
            let mut c = Command::new("nice");
            c.arg("-n").arg("10").arg(prof.python.as_ref().unwrap_or(&self.cfg.python));
            c
        } else {
            Command::new(prof.python.as_ref().unwrap_or(&self.cfg.python))
        };
        cmd.arg("-u").arg(&self.cfg.worker).arg("--kernel").arg(&prof.kernel);
        if !mode.is_empty() { cmd.arg(mode); }
        if self.cfg.style == Style::Spares { crate::procs::own_group(&mut cmd); }   // what it started ends with it
        if let Some(l) = &prof.layer { cmd.arg("--layer").arg(l); }
        if let Some(site) = &self.cfg.site { cmd.arg("--site").arg(site); }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console (conhost) per worker
        }
        let _ = std::fs::create_dir_all(self.state());
        crate::logcap::cap(&self.state().join("workers.log"), crate::logcap::LIMIT);
        let errlog = std::fs::OpenOptions::new().create(true).append(true)
            .open(self.state().join("workers.log")).map_err(|e| e.to_string())?;
        cmd.env("PYTHONDONTWRITEBYTECODE", "1").env("NO_PROXY", "*").env("no_proxy", "*")
            .env("OBJC_DISABLE_INITIALIZE_FORK_SAFETY", "YES")
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::from(errlog));
        if let Some(m) = &self.cfg.model { cmd.env("SYNAPSE_MODEL", m); }
        if let Some(sock) = &self.cfg.socket { cmd.env("SYNAPSE_SOCKET", sock); }
        for (k, v) in &prof.env { cmd.env(k, v); }
        let mut child = cmd.spawn().map_err(|e| format!("start worker: {e}"))?;
        let stdin = child.stdin.take().unwrap();
        let mut stdout = BufReader::new(child.stdout.take().unwrap());
        let mut line = String::new();
        stdout.read_line(&mut line).map_err(|e| e.to_string())?;
        if !line.starts_with("READY") {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("worker did not get ready: {line:?}"));
        }
        Ok(Spare { child, stdin, stdout })
    }

    /// Start spares until ready + starting reaches the wanted count. Each starts on its own thread.
    pub fn top_up(self: &Arc<Self>) {
        let n = { let mut c = self.count.lock().unwrap(); let n = c.to_start(); c.started(n); n };
        for _ in 0..n {
            let me = Arc::clone(self);
            std::thread::spawn(move || match me.spawn_worker(false) {
                Ok(s) => {
                    me.log("spare.ready", serde_json::json!({"pid": s.child.id()}));
                    me.ready.lock().unwrap().push(s);
                    me.count.lock().unwrap().became_ready();
                    *me.bad_starts.lock().unwrap() = (0, String::new());
                }
                Err(e) => {
                    me.count.lock().unwrap().failed_to_start();
                    { let mut b = me.bad_starts.lock().unwrap(); b.0 += 1; b.1 = e.clone(); }
                    me.log("spare.failed", serde_json::json!({"error": e}));
                }
            });
        }
    }

    /// Start the warm parent once (on the first chat). A reader thread hands each child's exit to its caller.
    fn zygote(self: &Arc<Self>, prof: &Profile) -> Result<Arc<Zygote>, String> {
        let mut g = self.zygotes.lock().unwrap();
        if let Some(z) = g.get(prof) {
            if still_running(&z.child) { return Ok(Arc::clone(z)); }
        }
        let sp = self.spawn_python_for("--zygote", prof)?;
        self.log("zygote.ready", serde_json::json!({"pid": sp.child.id(), "kernel": prof.kernel.display().to_string()}));
        let waiting: Waiting = Arc::default();
        let w2 = Arc::clone(&waiting);
        let mut stdout = sp.stdout;
        std::thread::spawn(move || loop {
            let mut line = String::new();
            if stdout.read_line(&mut line).unwrap_or(0) == 0 { break; }
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&line) {
                let (id, pid, exit) = (v["id"].as_u64().unwrap_or(0), v["pid"].as_u64().unwrap_or(0) as u32, v["exit"].as_i64().unwrap_or(-1) as i32);
                if let Some(tx) = w2.lock().unwrap().remove(&id) { let _ = tx.send((pid, exit)); }
            }
        });
        let z = Arc::new(Zygote { child: sp.child, stdin: Mutex::new(sp.stdin), waiting, next: 1.into() });
        g.insert(prof.clone(), Arc::clone(&z));
        Ok(z)
    }

    /// Fork style: send the job to the warm parent; its child answers into a reply file and exits.
    fn ask_fork(self: &Arc<Self>, job: &serde_json::Value, prof: &Profile) -> Result<(serde_json::Value, u32, i32), String> {
        let z = self.zygote(prof)?;
        let id = z.next.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let reply = self.state().join("replies").join(format!("{id}-{}.json", std::process::id()));
        let _ = std::fs::create_dir_all(reply.parent().unwrap());
        let mut j = job.clone();
        j["id"] = id.into();
        j["reply"] = reply.display().to_string().into();
        // Where a sign to end at once would be put (`stop` in worker.py).
        let stops = self.state().join("stops");
        let _ = std::fs::create_dir_all(&stops);
        if j["stop"].is_null() { j["stop"] = stops.join(reply.file_name().unwrap_or_default()).display().to_string().into(); }
        let stop = PathBuf::from(j["stop"].as_str().unwrap_or(""));
        let (tx, rx) = std::sync::mpsc::channel();
        z.waiting.lock().unwrap().insert(id, tx);
        {
            let mut w = z.stdin.lock().unwrap();
            writeln!(w, "{j}").and_then(|_| w.flush()).map_err(|e| format!("send to warm parent: {e}"))?;
        }
        let (pid, exit) = match rx.recv_timeout(LONGEST) { Ok(r) => r, Err(_) => {
            // Nobody waits for it any more: it is told to end, and what it still writes is not kept.
            let _ = std::fs::write(&stop, "1");
            std::thread::spawn(move || { std::thread::sleep(Duration::from_secs(5)); for f in [&reply, &reply.with_extension("json.tmp"), &stop] { let _ = std::fs::remove_file(f); } });
            return Err(format!("no answer from the child in {} s", LONGEST.as_secs()));
        } };
        let text = std::fs::read_to_string(&reply).map_err(|e| format!("child {pid} left no reply (exit {exit}): {e}"))?;
        let _ = std::fs::remove_file(&reply);
        let v = serde_json::from_str(&text).map_err(|e| format!("child reply: {e}"))?;
        self.log("cleaned.child_exit", serde_json::json!({"pid": pid, "exit": exit}));
        Ok((v, pid, exit))
    }

    fn take_spare(self: &Arc<Self>) -> Result<Spare, String> {
        let t0 = Instant::now();
        *self.bad_starts.lock().unwrap() = (0, String::new());
        loop {
            // Several in a row that cannot start at all will not start in four minutes either: say so now.
            { let b = self.bad_starts.lock().unwrap(); if b.0 >= 6 { return Err(format!("no worker can start: {}", b.1)); } }
            {
                let mut c = self.count.lock().unwrap();
                if c.take() {
                    let s = self.ready.lock().unwrap().pop().expect("count and list agree");
                    drop(c);
                    self.top_up();
                    return Ok(s);
                }
            }
            self.top_up(); // restarts any spare that failed to start
            if t0.elapsed() > Duration::from_secs(240) {
                return Err("no spare worker became ready in 240 s".into());
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }

    /// Copy the home's memory/ to synapse/undo/<key>/<stamp>/ (outside the home, so the base set never changes).
    pub fn snapshot(&self, key: &str, hdir: &Path) -> Result<String, String> {
        let stamp = format!("{:020}", SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos());
        let dest = self.state().join("undo").join(key).join(&stamp);
        copy_dir(&hdir.join("memory"), &dest).map_err(|e| e.to_string())?;
        let home = key;
        let dir = self.state().join("undo").join(home);
        let mut all: Vec<_> = std::fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten().map(|e| e.path()).collect();
        all.sort();
        while all.len() > 5 { let _ = std::fs::remove_dir_all(all.remove(0)); }
        Ok(stamp)
    }

    /// Undo: put back the memory/ from before the last call.
    pub fn undo(&self, home: &str) -> Result<String, String> {
        if home.contains(['/', '\\']) || home.starts_with('.') { return Err(format!("bad home {home:?}")); }
        let dir = self.state().join("undo").join(home);
        let mut all: Vec<_> = std::fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten().map(|e| e.path()).collect();
        all.sort();
        let last = all.pop().ok_or("nothing to undo")?;
        let mem = self.homes_dir().join(home).join("memory");
        let _ = std::fs::remove_dir_all(&mem);
        copy_dir(&last, &mem).map_err(|e| e.to_string())?;
        std::fs::remove_dir_all(&last).map_err(|e| e.to_string())?;
        let stamp = last.file_name().unwrap().to_string_lossy().into_owned();
        self.log("undo", serde_json::json!({"home": home, "restored": stamp}));
        Ok(stamp)
    }

    /// One chat for one home. Returns the kernel's reply plus a `synapse` block (worker pid, unload check, ...).
    pub fn chat(self: &Arc<Self>, home: &str, body: serde_json::Value) -> Result<serde_json::Value, String> {
        self.call(home, body, None, 0)
    }

    /// A chat that came from another home (`hops` = how many homes deep). Refused past MAX_HOPS.
    pub fn chat_hops(self: &Arc<Self>, home: &str, body: serde_json::Value, hops: u32) -> Result<serde_json::Value, String> {
        if hops > crate::synapse_swarm::MAX_HOPS {
            return Err(format!("too many homes asking each other ({hops} deep, most {})", crate::synapse_swarm::MAX_HOPS));
        }
        self.call(home, body, None, hops)
    }

    /// One chat, waiting in line at this rank (`synapse_swarm::PERSON` or `BACKGROUND`).
    pub fn chat_as(self: &Arc<Self>, rank: u8, home: &str, body: serde_json::Value) -> Result<serde_json::Value, String> {
        self.call_as(rank, home, body, None, 0, None)
    }

    /// The same, thought by these accounts (minds.rs). Never taken from a request: only this program may name a program to run.
    pub fn chat_with(self: &Arc<Self>, rank: u8, home: &str, body: serde_json::Value, minds: serde_json::Value) -> Result<serde_json::Value, String> {
        self.call_as(rank, home, body, None, 0, Some(minds))
    }

    /// Replies nobody came for (they hold what was said) go at the start.
    pub fn sweep(&self) {
        for d in ["replies", "stops"] { for e in std::fs::read_dir(self.state().join(d)).into_iter().flatten().flatten() {
            if e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|a| a > LONGEST + Duration::from_secs(60)) { let _ = std::fs::remove_file(e.path()); }
        } }
    }
    /// Any other path on a home's port: the kernel answers it (the web page at /, /agents, ...).
    /// Returns (status, content type, body bytes). The same unload check applies.
    pub fn pass_through(self: &Arc<Self>, home: &str, method: &str, path: &str, content_type: &str, body: &[u8])
        -> Result<(u16, String, Vec<u8>), String> {
        let raw = serde_json::json!({"method": method, "path": path, "content_type": content_type,
                                     "body_latin1": bytes_to_latin1(body)});
        self.raw_reply(self.call(home, serde_json::Value::Null, Some(raw), 0)?).map(|(c, t, b, _)| (c, t, b))
    }

    /// The same, thought by these accounts. Also what the worker says about them.
    #[allow(clippy::type_complexity)]
    pub fn pass_through_with(self: &Arc<Self>, home: &str, method: &str, path: &str, content_type: &str, body: &[u8], minds: serde_json::Value)
        -> Result<(u16, String, Vec<u8>, serde_json::Value), String> {
        let raw = serde_json::json!({"method": method, "path": path, "content_type": content_type, "body_latin1": bytes_to_latin1(body)});
        self.raw_reply(self.call_as(crate::synapse_swarm::PERSON, home, serde_json::Value::Null, Some(raw), 0, Some(minds))?)
    }

    #[allow(clippy::type_complexity)]
    fn raw_reply(&self, r: serde_json::Value) -> Result<(u16, String, Vec<u8>, serde_json::Value), String> {
        let w = &r["synapse"]["raw_reply"];
        Ok((w["status"].as_u64().unwrap_or(502) as u16, w["content_type"].as_str().unwrap_or("").to_string(),
            latin1_to_bytes(w["body_latin1"].as_str().unwrap_or("")), r["synapse"]["minds"].clone()))
    }

    fn call(self: &Arc<Self>, home: &str, body: serde_json::Value, raw: Option<serde_json::Value>, hops: u32) -> Result<serde_json::Value, String> {
        self.call_as(crate::synapse_swarm::PERSON, home, body, raw, hops, None)
    }

    fn call_as(self: &Arc<Self>, rank: u8, home: &str, body: serde_json::Value, raw: Option<serde_json::Value>, hops: u32, minds: Option<serde_json::Value>) -> Result<serde_json::Value, String> {
        let card = self.cards().into_iter().find(|c| c.name == home).ok_or(format!("no home {home:?}"))?;
        let book = book_path(&card, &self.state());
        self.call_in_as(rank, &card, &self.homes_dir().join(home), home, &book, body, raw, hops, minds)
    }

    /// One wake of the home folder `hdir` (a real home, or a throwaway or branch copy). `key` names its undo folder.
    #[allow(clippy::too_many_arguments)]
    pub fn call_in(self: &Arc<Self>, card: &Card, hdir: &Path, key: &str, book: &Path, body: serde_json::Value,
                   raw: Option<serde_json::Value>, hops: u32) -> Result<serde_json::Value, String> {
        self.call_in_as(crate::synapse_swarm::PERSON, card, hdir, key, book, body, raw, hops, None)
    }

    #[allow(clippy::too_many_arguments)]
    fn call_in_as(self: &Arc<Self>, rank: u8, card: &Card, hdir: &Path, key: &str, book: &Path, body: serde_json::Value,
                  raw: Option<serde_json::Value>, hops: u32, minds: Option<serde_json::Value>) -> Result<serde_json::Value, String> {
        // Looking at a home that may grow (its /health, its page) changes nothing: it waits for no chat of that home,
        // and takes no undo copy.
        let look = card.grows && raw.as_ref().is_some_and(|r| r["method"] == "GET");
        let wait = Duration::from_millis(self.cfg.wait_ms);
        // A pinned home answers one call at a time, whatever the style. Its own line comes before the shared one, so
        // calls waiting for one home never hold places other homes could use.
        let home_line = (card.lane == Lane::Pinned && !look)
            .then(|| Arc::clone(self.home_locks.lock().unwrap().entry(key.to_string()).or_insert_with(|| Arc::new(crate::synapse_swarm::WakeGate::new(1)))));
        let _turn = match &home_line { Some(l) => Some(l.take_as(rank, wait.max(Duration::from_secs(400)))?), None => None };
        // A look never waits behind a chat: it has a small gate of its own, so /health answers in a full house too.
        let _wake = if look { &self.looks } else { &self.wakes }.take_as(rank, wait)
            .inspect_err(|e| self.log("refused.busy", serde_json::json!({"home": key, "why": e})))?;
        let home = key;
        let hdir = hdir.to_path_buf();
        let _ = std::fs::create_dir_all(hdir.join("memory"));
        let _ = std::fs::create_dir_all(book.parent().unwrap());
        let mut job = job_for(card, &hdir, book, &body);
        job["hops"] = hops.into();
        if let Some(mut m) = minds {
            for k in ["stop", "deck", "budge", "spare", "since", "told", "person", "window", "here"] { if let Some(v) = m.as_object_mut().and_then(|m| m.remove(k)) { job[k] = v; } }
            job["minds"] = m;
        }
        if let (Some(r), Some(sha)) = (&card.repo, &card.sha) {
            let (src, fetched) = crate::synapse_repo::ensure(&self.state(), r, sha)?;
            if fetched { self.log("repo.fetched", serde_json::json!({"home": key, "repo": r, "sha": sha})); }
            job["source"] = src.display().to_string().into();
        }
        if let Some(r) = &raw { job["raw"] = r.clone(); }
        // Said while it works, gone when it is over (pace.rs).
        let _pace = (!look).then(|| crate::pace::Pace::new(&self.cfg.root, key)).flatten().inspect(|p| job["pace"] = p.0.display().to_string().into());
        let t0 = Instant::now();
        let prof = Profile::of(card, &self.cfg.kernel, self.cfg.layer.as_deref());
        let own = !prof.is_default(&self.cfg.kernel, self.cfg.layer.as_deref());

        let (reply, pid, exit) = if self.cfg.style == Style::Fork {
            let before = if look { FileSet::new() } else { file_set(&hdir) };
            let snap = if look { String::new() } else { self.snapshot(home, &hdir)? };
            let (w, pid, exit) = self.ask_fork(&job, &prof)?;
            (finish(w, before, if look { FileSet::new() } else { file_set(&hdir) }, snap), pid, Some(exit))
        } else if card.lane == Lane::Pinned && self.cfg.keep_pinned && !own {
            let slot = Arc::clone(self.pinned.lock().unwrap().entry(home.to_string()).or_default());
            let mut g = slot.lock().unwrap(); // one call at a time per pinned home
            if g.is_none() { *g = Some(self.spawn_worker(true)?); }
            let before = file_set(&hdir);
            let snap = self.snapshot(home, &hdir)?;
            let s = g.as_mut().unwrap();
            let pid = s.child.id();
            let reply = ask(s, &job);
            if reply.is_err() { if let Some(mut s) = g.take() { let _ = s.child.kill(); let _ = s.child.wait(); } }
            (finish(reply?, before, file_set(&hdir), snap), pid, None)
        } else {
            let before = file_set(&hdir);
            let snap = self.snapshot(home, &hdir)?;
            // A home with its own kernel, layer or settings gets a fresh worker of its own (the spares hold the default).
            let mut s = if own { self.spawn_python_for("", &prof)? } else { self.take_spare()? };
            let pid = s.child.id();
            let over = called_off(&job, pid);
            let reply = ask(&mut s, &job);
            over.store(true, std::sync::atomic::Ordering::SeqCst);
            drop(s.stdin);
            // Guaranteed unload: the worker must exit; if it has not within 10 s it is killed.
            let mut exit = None;
            for _ in 0..100 {
                if let Ok(Some(st)) = s.child.try_wait() { exit = Some(st.code().unwrap_or(-1)); break; }
                std::thread::sleep(Duration::from_millis(100));
            }
            if exit.is_none() { let _ = s.child.kill(); let _ = s.child.wait(); exit = Some(-9); }
            if !own { self.count.lock().unwrap().worker_exited(); }
            self.log("cleaned.worker_exit", serde_json::json!({"home": home, "pid": pid, "exit": exit}));
            (finish(reply?, before, file_set(&hdir), snap), pid, exit)
        };
        let mut reply = reply;
        let sy = &mut reply["synapse"];
        sy["home"] = home.into();
        sy["lane"] = serde_json::to_value(card.lane).unwrap();
        sy["worker_pid"] = pid.into();
        sy["worker_exit"] = serde_json::to_value(exit).unwrap();
        sy["seconds"] = ((t0.elapsed().as_secs_f64() * 100.0).round() / 100.0).into();
        if card.grows {
            let (kept, grown): (Vec<_>, Vec<_>) = sy["unload"]["leaks"].as_array().cloned().unwrap_or_default().into_iter()
                .partition(|l| l.as_str().is_some_and(|l| l.ends_with(": card.json")));
            sy["unload"]["leaks"] = kept.into();
            sy["unload"]["grown"] = grown.into();
        }
        let clean = sy["unload"]["leaks"].as_array().is_some_and(|a| a.is_empty());
        self.log("chat", serde_json::json!({"home": home, "pid": pid, "unload_clean": clean}));
        if !clean {
            return Err(format!("unload check failed for {home}: {}", sy["unload"]));
        }
        Ok(reply)
    }

    pub fn stop_all(&self) {
        let all: Vec<Arc<Zygote>> = std::mem::take(&mut *self.zygotes.lock().unwrap()).into_values().collect();
        for z in all {
            if let Ok(mut c) = Arc::try_unwrap(z).map(|z| z.child) { let _ = c.kill(); let _ = c.wait(); }
            else { self.log("zygote.busy_at_stop", serde_json::json!({})); }
        }
        for mut s in self.ready.lock().unwrap().drain(..) { let _ = s.child.kill(); let _ = s.child.wait(); }
        for slot in self.pinned.lock().unwrap().values() {
            if let Some(mut s) = slot.lock().unwrap().take() { let _ = s.child.kill(); let _ = s.child.wait(); }
        }
    }

    /// Process count and memory of every worker Synapse holds right now (plus this process).
    pub fn processes(&self) -> serde_json::Value {
        let mut pids = vec![std::process::id()];
        pids.extend(self.zygotes.lock().unwrap().values().map(|z| z.child.id()));
        pids.extend(self.ready.lock().unwrap().iter().map(|s| s.child.id()));
        for slot in self.pinned.lock().unwrap().values() {
            if let Some(s) = slot.lock().unwrap().as_ref() { pids.push(s.child.id()); }
        }
        let c = self.count.lock().unwrap().clone();
        let rss: Vec<u64> = pids.iter().map(|p| rss_kb(*p)).collect();
        serde_json::json!({"pids": pids, "count": pids.len(), "rss_kb": rss, "total_rss_mb": rss.iter().sum::<u64>() / 1024,
            "spare_count": {"ready": c.ready, "starting": c.starting, "taken": c.taken, "exited": c.exited}})
    }
}

/// Until the flag is set: when the sign to end is there (`stop` in the job), or it takes too long, this worker ends at
/// once with everything it started. The children of a warm parent look for that sign themselves (worker.py).
fn called_off(job: &serde_json::Value, pid: u32) -> Arc<std::sync::atomic::AtomicBool> {
    let over = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let (o, sign, t0) = (over.clone(), job["stop"].as_str().map(PathBuf::from), Instant::now());
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(100));
        if o.load(std::sync::atomic::Ordering::SeqCst) { return; }
        if sign.as_ref().is_some_and(|s| s.exists()) || t0.elapsed() > LONGEST { return crate::procs::stop_tree_of(pid); }
    });
    over
}

fn ask(s: &mut Spare, job: &serde_json::Value) -> Result<serde_json::Value, String> {
    writeln!(s.stdin, "{job}").and_then(|_| s.stdin.flush()).map_err(|e| format!("send to worker: {e}"))?;
    let mut line = String::new();
    s.stdout.read_line(&mut line).map_err(|e| format!("read from worker: {e}"))?;
    serde_json::from_str(&line).map_err(|e| format!("worker reply: {e}: {line:?}"))
}

fn finish(w: serde_json::Value, before: FileSet, after: FileSet, snap: String) -> serde_json::Value {
    let rep = unload_check(&before, &after);
    let mut out = w.get("kernel_response").cloned().filter(|v| v.is_object()).unwrap_or(serde_json::json!({}));
    if w.get("raw").and_then(|v| v.as_bool()) == Some(true) {
        out = serde_json::json!({});
        out["synapse"] = serde_json::json!({"raw_reply": {"status": w["status"], "content_type": w["content_type"], "body_latin1": w["body_latin1"]}});
        let rep = unload_check(&before, &after);
        out["synapse"]["unload"] = serde_json::to_value(&rep).unwrap();
        out["synapse"]["undo_snapshot"] = snap.into();
        out["synapse"]["minds"] = w["minds"].clone();
        return out;
    }
    out["synapse"] = serde_json::json!({"status": w["status"], "error": w.get("error"), "agents_called": w["agents_called"],
        "rand": w.get("rand"), "minds": w.get("minds"), "calls": w.get("calls"),
        "agents_loaded": w["agents_loaded"], "undo_snapshot": snap, "unload": rep,
        "base_files": before.len(), "files_after": after.len()});
    out
}

/// Resident memory of one process in KB (0 if gone). Unix: ps. Windows: tasklist.
pub fn rss_kb(pid: u32) -> u64 {
    if cfg!(windows) {
        let o = Command::new("tasklist").args(["/FI", &format!("PID eq {pid}"), "/FO", "CSV", "/NH"]).output();
        o.ok().and_then(|o| {
            let s = String::from_utf8_lossy(&o.stdout).to_string();
            let f = s.split("\",\"").last()?.trim().trim_matches('"').replace([',', '.', ' ', 'K'], "");
            f.trim().parse().ok()
        }).unwrap_or(0)
    } else {
        Command::new("ps").args(["-o", "rss=", "-p", &pid.to_string()]).output().ok()
            .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().parse().ok()).unwrap_or(0)
    }
}

pub fn copy_dir(src: &Path, dst: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    if !src.exists() { return Ok(()); }
    for e in std::fs::read_dir(src)?.flatten() {
        let p = e.path();
        if p.is_dir() { copy_dir(&p, &dst.join(e.file_name()))?; } else { std::fs::copy(&p, dst.join(e.file_name()))?; }
    }
    Ok(())
}

// ── tiny HTTP (no extra crates) ───────────────────────────────────────────────

pub fn read_request(stream: &mut impl Read) -> Option<(String, String, Vec<u8>)> {
    read_request_full(stream).map(|(m, p, _, b)| (m, p, b))
}

/// Method, path, content type and body of one request.
pub fn read_request_full(stream: &mut impl Read) -> Option<(String, String, String, Vec<u8>)> {
    let mut r = BufReader::new(stream);
    let mut first = String::new();
    r.read_line(&mut first).ok()?;
    let mut parts = first.split_whitespace();
    let (method, path) = (parts.next()?.to_string(), parts.next()?.to_string());
    let (mut len, mut ct) = (0usize, String::new());
    loop {
        let mut h = String::new();
        r.read_line(&mut h).ok()?;
        if h.trim().is_empty() { break; }
        if let Some((k, v)) = h.split_once(':') {
            if k.eq_ignore_ascii_case("content-length") { len = v.trim().parse().unwrap_or(0); }
            if k.eq_ignore_ascii_case("content-type") { ct = v.trim().to_string(); }
        }
    }
    let mut body = vec![0; len.min(16 << 20)];
    r.read_exact(&mut body).ok()?;
    Some((method, path, ct, body))
}

/// Write a reply exactly as the kernel gave it (status, content type, bytes).
pub fn write_raw(stream: &mut impl Write, code: u16, content_type: &str, body: &[u8]) {
    let ct = if content_type.is_empty() { "application/octet-stream" } else { content_type };
    // No other page may show this one inside itself, or guess at what it was given.
    let _ = write!(stream, "HTTP/1.1 {code} {}\r\nContent-Type: {ct}\r\nContent-Length: {}\r\nX-Frame-Options: DENY\r\nContent-Security-Policy: frame-ancestors 'none'\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n",
        if code < 400 { "OK" } else { "Error" }, body.len());
    let _ = stream.write_all(body);
}

pub fn write_json(stream: &mut impl Write, code: u16, v: &serde_json::Value) {
    let b = serde_json::to_vec_pretty(v).unwrap();
    let _ = write!(stream, "HTTP/1.1 {code} {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        if code == 200 { "OK" } else { "Error" }, b.len());
    let _ = stream.write_all(&b);
}

/// Serve one 127.0.0.1 port. `fixed` = the home this port answers for (an old port), or None for the main port.
/// A port cannot say who is calling, so its caller is `local-tcp`.
pub fn serve(sy: Arc<Synapse>, port: u16, fixed: Option<String>) -> std::io::Result<()> {
    let l = std::net::TcpListener::bind(("127.0.0.1", port))?;
    serve_tcp_listener(sy, l, port, fixed);
    Ok(())
}

/// Serve a TCP listener that is already open (bound here, or handed over by launchd).
pub fn serve_tcp_listener(sy: Arc<Synapse>, l: std::net::TcpListener, port: u16, fixed: Option<String>) {
    sy.log("listen", serde_json::json!({"port": port, "home": fixed}));
    std::thread::spawn(move || {
        for s in l.incoming().flatten() {
            let (sy, fixed) = (Arc::clone(&sy), fixed.clone());
            std::thread::spawn(move || crate::procs::and_hang_up(s, |s| { handle(sy, s, Some(port), fixed, crate::synapse_wake::LOCAL_TCP); }));
        }
    });
}

/// Serve the local socket file (Mac/Linux). The caller is named by its computer account.
#[cfg(unix)]
pub fn serve_socket(sy: Arc<Synapse>, l: std::os::unix::net::UnixListener) {
    std::thread::spawn(move || {
        for s in l.incoming().flatten() {
            let sy = Arc::clone(&sy);
            std::thread::spawn(move || serve_one(sy, s));
        }
    });
}

/// Serve one connection on the socket file. The caller is named by its computer account.
#[cfg(unix)]
pub fn serve_one(sy: Arc<Synapse>, s: std::os::unix::net::UnixStream) {
    #[cfg(target_os = "macos")]
    let uid = { use std::os::fd::AsRawFd; crate::synapse_wake::mac::peer_uid(s.as_raw_fd()) };
    #[cfg(not(target_os = "macos"))]
    let uid: Option<u32> = None; // Linux: not read yet, so nobody is admitted
    let caller = uid.map(crate::synapse_wake::socket_caller).unwrap_or_else(|| "unknown".into());
    handle(sy, s, None, None, &caller)
}

pub fn handle<S: Read + Write>(sy: Arc<Synapse>, mut s: S, port: Option<u16>, fixed: Option<String>, caller: &str) {
    let Some((method, path, content_type, body)) = read_request_full(&mut s) else { return };
    sy.clock.lock().unwrap().begin(now_secs());
    let mut v: serde_json::Value = serde_json::from_slice(&body).unwrap_or(serde_json::json!({}));
    let routes = Routes { by_port: fixed.iter().zip(port).map(|(h, p)| (p, h.clone())).collect() };
    let body_home = v.get("home").and_then(|h| h.as_str()).map(str::to_string).or_else(|| guid_home(&v));
    let home = resolve_home(&routes, port.unwrap_or(0), body_home.as_deref());
    let list = crate::synapse_wake::allow_list(&sy.cfg.root);
    let ok = |h: &str| crate::synapse_wake::admitted(&list, caller, h);
    if method == "POST" {
        if let Some((code, out)) = crate::synapse_swarm::route(&sy, path.split('?').next().unwrap_or(""), &v, &ok) {
            if code == 403 { sy.log("refused", serde_json::json!({"caller": caller, "path": path})); }
            write_json(&mut s, code, &out);
            sy.clock.lock().unwrap().end(now_secs());
            return;
        }
    }
    match (method.as_str(), path.split('?').next().unwrap_or("")) {
        ("GET", "/health") => write_json(&mut s, 200, &serde_json::json!({"status": "ok", "home": fixed,
            "caller": caller, "processes": sy.processes()})),
        ("POST", p @ ("/chat" | "/undo")) => match home {
            None => write_json(&mut s, 404, &serde_json::json!({"error": "say which home"})),
            Some(h) if !ok(&h) => {
                sy.log("refused", serde_json::json!({"caller": caller, "home": h}));
                write_json(&mut s, 403, &serde_json::json!({"error": format!("{caller} is not on the access list for {h}")}))
            }
            Some(h) if p == "/chat" => {
                let hops = v.get("hops").and_then(|x| x.as_u64()).unwrap_or(0) as u32;
                if let Some(o) = v.as_object_mut() { o.remove("home"); o.remove("hops"); }
                match crate::synapse_swarm::chat_any(&sy, &h, v, hops) {
                    Ok(r) => write_json(&mut s, 200, &r),
                    Err(e) => write_json(&mut s, 500, &serde_json::json!({"error": e})),
                }
            }
            Some(h) => match sy.undo(&h) {
                Ok(stamp) => write_json(&mut s, 200, &serde_json::json!({"restored": stamp})),
                Err(e) => write_json(&mut s, 500, &serde_json::json!({"error": e})),
            },
        },
        // Anything else on a home's own port: that home's kernel answers (web page at /, /agents, ...).
        (m, p) if fixed.is_some() && !synapse_owns(m, p) => {
            let h = fixed.clone().unwrap();
            if !ok(&h) {
                sy.log("refused", serde_json::json!({"caller": caller, "home": h, "path": p}));
                write_json(&mut s, 403, &serde_json::json!({"error": format!("{caller} is not on the access list for {h}")}));
            } else {
                match sy.pass_through(&h, m, &path, &content_type, &body) {
                    Ok((code, ct, bytes)) => write_raw(&mut s, code, &ct, &bytes),
                    Err(e) => write_json(&mut s, 502, &serde_json::json!({"error": e})),
                }
            }
        }
        _ => write_json(&mut s, 404, &serde_json::json!({"error": "not found"})),
    }
    sy.clock.lock().unwrap().end(now_secs());
}

/// Is the child still running? (Child::try_wait needs &mut; the warm parent is shared, so ask the system instead.)
fn still_running(c: &Child) -> bool {
    rss_kb(c.id()) > 0
}
