//! Find: see every AI on this computer. Each kind of AI is one small JSON file (a plug) that says how to spot it:
//! commands on the PATH, apps in /Applications, running programs, or a local address that answers. A plug may also
//! say how to tell it is signed in. Five plugs come built in (`plugs/*.json`); anyone can add one by dropping a file
//! in `~/.openrappter/plugs/`. A file there with the same name as a built-in one replaces it.
//!
//! Find only looks. It never writes, installs or starts anything, and nothing leaves this computer: every address it
//! asks is on this machine (127.0.0.1). Each look gives up after about a second, and all plugs look at once.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

pub const BUILT_IN: [&str; 5] = [
    include_str!("../plugs/claude-code.json"),
    include_str!("../plugs/codex-cli.json"),
    include_str!("../plugs/github-copilot-cli.json"),
    include_str!("../plugs/ollama.json"),
    include_str!("../plugs/rapp-brainstem.json"),
];

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct Plug {
    pub name: String,
    /// One plain line: what it is.
    pub what: String,
    #[serde(default)]
    pub detect: Detect,
    #[serde(default)]
    pub signed_in: Option<SignedIn>,
    /// The name for several of them on the card, e.g. "Brainstems" (else the name with an "s").
    #[serde(default)]
    pub many: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize, PartialEq)]
pub struct Detect {
    #[serde(default)] pub commands: Vec<String>,
    #[serde(default)] pub apps: Vec<String>,
    #[serde(default)] pub processes: Vec<String>,
    #[serde(default)] pub health: Option<Health>,
}

/// A local address that answers when the AI is running. `ports` is one port or `[first, last]`.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct Health {
    pub ports: Vec<u16>,
    #[serde(default = "root_path")] pub path: String,
    /// Keys the JSON reply must have, so something else answering on the same port is not counted.
    #[serde(default)] pub expect: Vec<String>,
    /// A key in the reply: ports whose replies share its value are one AI (one folder answering on several ports).
    #[serde(default)] pub same_when: Option<String>,
    /// A file that marks a folder as this kind of AI. A program holding one of the ports open from such a folder,
    /// but not answering in time, is still listed ("running, not answering") and never left off in silence.
    #[serde(default)] pub folder_has: Option<String>,
}
fn root_path() -> String { "/".into() }

/// How to tell you are signed in, read-only and offline. Either a command that exits 0 (and prints `contains`, if
/// set), or a JSON `file` (lines starting with // are skipped) whose key `has` holds something that is not empty.
#[derive(Debug, Clone, Default, Deserialize, Serialize, PartialEq)]
pub struct SignedIn {
    #[serde(default)] pub command: Vec<String>,
    #[serde(default)] pub contains: Option<String>,
    #[serde(default)] pub file: Option<String>,
    #[serde(default)] pub has: Option<String>,
}

/// Does this file text say signed in: the key holds a non-empty value.
pub fn file_says_signed_in(text: &str, key: &str) -> bool {
    let clean: String = text.lines().filter(|l| !l.trim_start().starts_with("//")).collect::<Vec<_>>().join("\n");
    match serde_json::from_str::<Value>(&clean).ok().and_then(|v| v.get(key).cloned()) {
        Some(Value::Array(a)) => !a.is_empty(), Some(Value::Object(o)) => !o.is_empty(), Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Bool(b)) => b, Some(Value::Number(_)) => true, _ => false,
    }
}

/// The ports to look on: `OPENRAPPTER_FIND_PORTS=8123,8124` instead of the plug's own range (tests use a random
/// port). The person's own Brainstem ports 7071 and 7181 are never on an override list.
pub fn scan_ports(h: &Health, over: Option<&str>) -> Vec<u16> {
    match over.filter(|s| !s.trim().is_empty()) {
        Some(list) => list.split(',').filter_map(|p| p.trim().parse::<u16>().ok()).filter(|p| !crate::brainstem::PERSON_PORTS.contains(p)).collect(),
        // Tests, proofs and redirected homes never knock on the person's own Brainstem ports.
        None if !crate::no_ui::allowed() => h.port_list().into_iter().filter(|p| !crate::mind::PERSON_PORTS.contains(p)).collect(),
        None => h.port_list(),
    }
}

impl Health {
    pub fn port_list(&self) -> Vec<u16> {
        match self.ports.as_slice() { [a, b] if b > a => (*a..=*b).collect(), p => p.to_vec() }
    }
}

pub fn parse_plug(text: &str) -> Result<Plug, String> {
    let p: Plug = serde_json::from_str(text).map_err(|e| format!("not a plug: {e}"))?;
    if p.name.trim().is_empty() { return Err("a plug needs a name".into()); }
    let d = &p.detect;
    if d.commands.is_empty() && d.apps.is_empty() && d.processes.is_empty() && d.health.is_none() {
        return Err(format!("{} says nothing about how to find it", p.name));
    }
    if let Some(h) = &d.health { if h.ports.is_empty() || h.ports.len() > 2 { return Err(format!("{}: ports is one port or [first, last]", p.name)); } }
    Ok(p)
}

/// The built-in plugs, then the user's; a user plug with the same name (any case) replaces the built-in one.
pub fn merge(built_in: Vec<Plug>, user: Vec<Plug>) -> Vec<Plug> {
    let mut out = built_in;
    for u in user {
        match out.iter().position(|b| b.name.eq_ignore_ascii_case(&u.name)) { Some(i) => out[i] = u, None => out.push(u) }
    }
    out
}

pub fn load(user_dir: &Path) -> (Vec<Plug>, Vec<String>) {
    let built: Vec<Plug> = BUILT_IN.iter().filter_map(|t| parse_plug(t).ok()).collect();
    let mut user = vec![]; let mut skipped = vec![];
    let mut files: Vec<PathBuf> = std::fs::read_dir(user_dir).map(|r| r.flatten().map(|e| e.path()).collect()).unwrap_or_default();
    files.sort();
    for f in files.into_iter().filter(|f| f.extension().is_some_and(|e| e == "json")) {
        match std::fs::read_to_string(&f).map_err(|e| e.to_string()).and_then(|t| parse_plug(&t)) {
            Ok(p) => user.push(p),
            Err(e) => skipped.push(format!("{}: {e}", f.display())),
        }
    }
    (merge(built, user), skipped)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum State { Ready, Running, Installed, NotRunning, NotSignedIn, Busy }

impl State {
    pub fn word(self) -> &'static str {
        match self { State::Ready => "ready", State::Running => "running", State::Installed => "installed", State::NotRunning => "installed, not running", State::NotSignedIn => "not signed in", State::Busy => "running, not answering" }
    }
}

/// What one look saw for one plug (before any wording).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Seen {
    pub command: Option<String>,
    pub app: Option<String>,
    pub process: bool,
    /// Ports that answered, grouped: one group per AI.
    pub answering: Vec<Group>,
    /// Ports held open from a folder of this kind that did not answer in time: one group per folder.
    pub busy: Vec<Group>,
    /// How long each of those has been running, in plain words, by folder ("5 days").
    pub busy_on_for: Vec<(String, String)>,
    /// None when the plug has no sign-in check, or nothing was installed to check.
    pub signed_in: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Group { pub ports: Vec<u16>, pub folder: Option<String> }

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Found {
    pub name: String,
    pub what: String,
    pub state: State,
    /// The plain reason, e.g. "signed in", "answering on ports 7071 and 7074".
    pub why: String,
    #[serde(skip_serializing_if = "Vec::is_empty")] pub ports: Vec<u16>,
    #[serde(skip_serializing_if = "Option::is_none")] pub folder: Option<String>,
    /// The services this computer starts on its own that serve this AI, in plain words (Details page only).
    #[serde(default, skip_serializing_if = "Vec::is_empty")] pub started_by: Vec<String>,
}

fn ports_words(p: &[u16]) -> String {
    let s: Vec<String> = p.iter().map(|x| x.to_string()).collect();
    match s.len() { 0 => String::new(), 1 => format!("port {}", s[0]), _ => format!("ports {} and {}", s[..s.len() - 1].join(", "), s[s.len() - 1]) }
}

/// Turn what was seen into lines: one per AI. Nothing seen means nothing listed.
pub fn judge(plug: &Plug, seen: &Seen) -> Vec<Found> {
    let mk = |state, why: String, ports: Vec<u16>, folder: Option<String>| Found { name: plug.name.clone(), what: plug.what.clone(), state, why, ports, folder, started_by: vec![] };
    // Too busy to answer is still there. Its ports are left out of the record on purpose, so Tidy (which works from
    // ports) can never offer to switch off something that was only slow.
    let busy = seen.busy.iter().filter(|b| !seen.answering.iter().any(|g| g.folder.is_some() && g.folder == b.folder)).map(|g| {
        let mut why = format!("running on {}, not answering", ports_words(&g.ports));
        if let Some((_, age)) = seen.busy_on_for.iter().find(|(f, _)| Some(f) == g.folder.as_ref()) { why.push_str(&format!(", on for {age}")); }
        if let Some(f) = &g.folder { why.push_str(&format!(", from {}", short_home(f))); }
        mk(State::Busy, why, vec![], g.folder.clone())
    });
    if !seen.answering.is_empty() || !seen.busy.is_empty() {
        return seen.answering.iter().map(|g| {
            let mut why = format!("answering on {}", ports_words(&g.ports));
            if let Some(f) = &g.folder { why.push_str(&format!(", from {}", short_home(f))); }
            match seen.signed_in { Some(true) => why.push_str(", signed in"), Some(false) => why.push_str(", not signed in: run openrappter login"), None => {} }
            let state = if seen.signed_in == Some(false) { State::NotSignedIn } else { State::Ready };
            mk(state, why, g.ports.clone(), g.folder.clone())
        }).chain(busy).collect();
    }
    let installed = seen.command.is_some() || seen.app.is_some() || seen.process;
    if !installed { return vec![]; }
    let place = seen.command.as_deref().or(seen.app.as_deref()).map(short_home).unwrap_or_else(|| "running now".into());
    let (state, why) = match seen.signed_in {
        Some(true) => (State::Ready, format!("signed in ({place})")),
        Some(false) => (State::NotSignedIn, format!("installed but not signed in ({place})")),
        None if seen.process => (State::Running, format!("running now ({place})")),
        None if plug.detect.health.is_some() => (State::NotRunning, format!("installed, not running ({place})")),
        None => (State::Installed, format!("installed ({place})")),
    };
    vec![mk(state, why, vec![], None)]
}

/// Ports that answered, with the reply. Ports whose replies share the plug's `same_when` value are one AI; ports
/// without that value each stand alone.
pub fn group(health: &Health, replies: &[(u16, Value)]) -> Vec<Group> {
    let mut by: BTreeMap<String, Vec<u16>> = BTreeMap::new();
    let mut alone = vec![];
    for (port, reply) in replies {
        if health.expect.iter().any(|k| reply.get(k).is_none()) { continue; }
        match health.same_when.as_ref().and_then(|k| reply.get(k)).and_then(|v| v.as_str()) {
            Some(folder) => by.entry(folder.to_string()).or_default().push(*port),
            None => alone.push(Group { ports: vec![*port], folder: None }),
        }
    }
    let mut out: Vec<Group> = by.into_iter().map(|(f, mut p)| { p.sort(); Group { ports: p, folder: Some(f) } }).collect();
    out.extend(alone);
    out.sort_by_key(|g| g.ports[0]);
    out
}

/// Where a command lives, looking in the PATH and the usual places a Mac app's short PATH leaves out.
pub fn which(cmd: &str, dirs: &[PathBuf]) -> Option<PathBuf> {
    dirs.iter().map(|d| d.join(cmd)).find(|p| is_program(p))
}
#[cfg(unix)]
fn is_program(p: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(p).map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0).unwrap_or(false)
}
#[cfg(not(unix))]
fn is_program(p: &Path) -> bool { p.is_file() || p.with_extension("exe").is_file() }
pub fn search_dirs() -> Vec<PathBuf> {
    let home = crate::needs::home();
    let mut d: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
    for extra in ["/opt/homebrew/bin", "/usr/local/bin"] { d.push(extra.into()); }
    for extra in [".local/bin", ".npm-global/bin", "bin", ".cargo/bin"] { d.push(home.join(extra)); }
    let mut seen = std::collections::HashSet::new();
    d.retain(|x| seen.insert(x.clone()));
    d
}

/// "/Users/me/..." as "~/...".
pub fn short_home(p: &str) -> String {
    let h = crate::needs::home(); let h = h.to_string_lossy();
    match p.strip_prefix(h.as_ref()) { Some(rest) if !h.is_empty() => format!("~{rest}"), _ => p.to_string() }
}

/// The running programs' names (last part of each path).
fn running() -> Vec<String> {
    let out = std::process::Command::new("/bin/ps").args(["-axo", "comm="]).stdin(std::process::Stdio::null()).output();
    let text = out.map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default();
    text.lines().map(|l| l.trim().rsplit('/').next().unwrap_or("").to_string()).filter(|s| !s.is_empty()).collect()
}

/// GET a path on this computer; the JSON reply if it answered 200 within the time.
pub fn get_local(port: u16, path: &str, wait: Duration) -> Option<Value> {
    if !crate::no_ui::allowed() && crate::mind::PERSON_PORTS.contains(&port) { return None; }
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let mut s = TcpStream::connect_timeout(&addr, wait).ok()?;
    s.set_read_timeout(Some(wait)).ok()?; s.set_write_timeout(Some(wait)).ok()?;
    write!(s, "GET {path} HTTP/1.0\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n").ok()?;
    let mut buf = vec![]; let start = Instant::now();
    let mut chunk = [0u8; 8192];
    while start.elapsed() < wait && buf.len() < 1 << 20 {
        match s.read(&mut chunk) { Ok(0) => break, Ok(n) => buf.extend_from_slice(&chunk[..n]), Err(_) => break }
    }
    let text = String::from_utf8_lossy(&buf);
    let (head, body) = text.split_once("\r\n\r\n")?;
    if !head.lines().next()?.contains(" 200") { return None; }
    serde_json::from_str(body.trim()).ok().or(Some(Value::Null))
}

/// Which ports are open, many at once (a closed port on this computer says no at once).
fn open_ports(ports: &[u16]) -> Vec<u16> {
    let quiet = !crate::no_ui::allowed();
    let ports: Vec<u16> = ports.iter().copied().filter(|p| !(quiet && crate::mind::PERSON_PORTS.contains(p))).collect();
    let ports = ports.as_slice();
    let chunks: Vec<Vec<u16>> = ports.chunks(ports.len().div_ceil(32).max(1)).map(|c| c.to_vec()).collect();
    let hands: Vec<_> = chunks.into_iter().map(|c| std::thread::spawn(move || {
        c.into_iter().filter(|p| TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], *p)), Duration::from_millis(1000)).is_ok()).collect::<Vec<u16>>()
    })).collect();
    let mut out: Vec<u16> = hands.into_iter().flat_map(|h| h.join().unwrap_or_default()).collect();
    out.sort(); out
}

fn ask_health(h: &Health) -> (Vec<Group>, Vec<Group>, Option<bool>) {
    let open = open_ports(&scan_ports(h, std::env::var("OPENRAPPTER_FIND_PORTS").ok().as_deref()));
    // One second each, then three, then eight for a port that was open but slow, all at once. Only the slow ones
    // wait longer. On a busy computer one second twice was not enough: the count of Brainstems changed from one look
    // to the next (5, then 6, then 5), and a list that changes by itself cannot be trusted.
    let hands: Vec<_> = open.into_iter().map(|p| { let path = h.path.clone(); std::thread::spawn(move || {
        let r = get_local(p, &path, Duration::from_secs(1)).or_else(|| get_local(p, &path, Duration::from_secs(3))).or_else(|| get_local(p, &path, Duration::from_secs(8)));
        if r.is_none() && std::env::var_os("OPENRAPPTER_FIND_WHY").is_some() { eprintln!("port {p} was open but did not answer {path}"); }
        (p, r) }) }).collect();
    let all: Vec<(u16, Option<Value>)> = hands.into_iter().filter_map(|t| t.join().ok()).collect();
    let silent: Vec<u16> = all.iter().filter(|(_, r)| r.is_none()).map(|(p, _)| *p).collect();
    let replies: Vec<(u16, Value)> = all.into_iter().filter_map(|(p, r)| r.map(|v| (p, v))).collect();
    let folders: Vec<(u16, String)> = match &h.folder_has {
        Some(_) => silent.iter().filter_map(|p| Some((*p, folder_of_port(*p)?))).collect(),
        None => vec![],
    };
    (group(h, &replies), busy_groups(h, &folders), health_signed_in(&replies))
}

/// What the answers themselves say about sign-in (a Brainstem's `"copilot": "✓"`): signed in when any one is, None
/// when no answer says. The same rule `--estate` uses, so `--find`, `--estate` and `--say` agree.
pub fn health_signed_in(replies: &[(u16, Value)]) -> Option<bool> {
    let said: Vec<bool> = replies.iter().filter_map(|(_, v)| v["copilot"].as_str().map(|c| c == "\u{2713}" || c == "ok")).collect();
    if said.is_empty() { None } else { Some(said.contains(&true)) }
}

/// The folder the program holding this port runs in.
fn folder_of_port(port: u16) -> Option<String> {
    let pid = pid_on_port(port)?;
    let out = std::process::Command::new("/usr/sbin/lsof").args(["-a", "-p", &pid.to_string(), "-d", "cwd", "-Fn"]).stdin(std::process::Stdio::null()).stderr(std::process::Stdio::null()).output().ok()?;
    String::from_utf8_lossy(&out.stdout).lines().find_map(|l| l.strip_prefix('n').map(String::from))
}

/// How long the program holding a port has been running, in plain words.
fn age_of_port(port: u16) -> Option<String> {
    let pid = pid_on_port(port)?;
    let out = std::process::Command::new("/bin/ps").args(["-o", "etime=", "-p", &pid.to_string()]).stdin(std::process::Stdio::null()).stderr(std::process::Stdio::null()).output().ok()?;
    crate::tidy::plain_age(String::from_utf8_lossy(&out.stdout).trim())
}

/// Silent ports whose folder holds the marking file, one group per folder.
pub fn busy_groups(h: &Health, silent: &[(u16, String)]) -> Vec<Group> {
    let Some(mark) = &h.folder_has else { return vec![] };
    let mut by: BTreeMap<String, Vec<u16>> = BTreeMap::new();
    for (port, folder) in silent { if Path::new(folder).join(mark).is_file() { by.entry(folder.clone()).or_default().push(*port); } }
    by.into_iter().map(|(f, mut p)| { p.sort(); Group { ports: p, folder: Some(f) } }).collect()
}

/// Run a sign-in check, giving up after `wait`. Nothing is typed into it.
/// Some(true) or Some(false) only when the tool itself answered. A check that could not start or ran out of time is
/// None ("I couldn't tell"), never "not signed in": on a busy computer that used to flip the answer from run to run.
fn check_signed_in(s: &SignedIn, dirs: &[PathBuf], wait: Duration) -> Option<bool> {
    if let (Some(f), Some(k)) = (&s.file, &s.has) {
        let path = f.replacen('~', &crate::needs::home().to_string_lossy(), 1);
        return Some(std::fs::read_to_string(path).map(|t| file_says_signed_in(&t, k)).unwrap_or(false));
    }
    let Some(first) = s.command.first() else { return None };
    let Some(prog) = which(first, dirs).or_else(|| Some(PathBuf::from(first)).filter(|p| p.is_absolute())) else { return None };
    let child = std::process::Command::new(prog).args(&s.command[1..]).stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped()).spawn();
    let Ok(mut child) = child else { return None };
    let (tx, rx) = std::sync::mpsc::channel();
    let mut out = child.stdout.take(); let mut err = child.stderr.take();
    std::thread::spawn(move || { let mut t = String::new(); if let Some(o) = out.as_mut() { let _ = o.read_to_string(&mut t); } if let Some(e) = err.as_mut() { let _ = e.read_to_string(&mut t); } let _ = tx.send(t); });
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let text = rx.recv_timeout(Duration::from_millis(500)).unwrap_or_default();
                return Some(status.success() && s.contains.as_ref().is_none_or(|c| text.contains(c.as_str())));
            }
            Ok(None) if start.elapsed() < wait => std::thread::sleep(Duration::from_millis(20)),
            _ => { let _ = child.kill(); let _ = child.wait(); return None; }
        }
    }
}

/// Look for one plug.
pub fn look(plug: &Plug, dirs: &[PathBuf], procs: &[String]) -> Seen {
    let d = &plug.detect;
    let command = d.commands.iter().find_map(|c| which(c, dirs)).map(|p| p.to_string_lossy().into_owned());
    let app = d.apps.iter().map(|a| a.replace('~', &crate::needs::home().to_string_lossy())).find(|a| Path::new(a).exists());
    let process = d.processes.iter().any(|p| procs.iter().any(|r| r == p));
    let (answering, busy, health_signed) = d.health.as_ref().map(ask_health).unwrap_or_default();
    let installed = command.is_some() || app.is_some() || process || !answering.is_empty() || !busy.is_empty();
    // Sign-in commands can be slow to start (a big program); they get three seconds, the rest one.
    let signed_in = match (&plug.signed_in, installed) { (Some(s), true) => check_signed_in(s, dirs, Duration::from_secs(8)), _ => health_signed };
    let busy_on_for = busy.iter().filter_map(|g| Some((g.folder.clone()?, age_of_port(*g.ports.first()?)?))).collect();
    Seen { command, app, process, answering, busy, busy_on_for, signed_in }
}

/// Every plug at once; one line per AI found, in plug order.
pub fn find_all(plugs: &[Plug]) -> Vec<Found> {
    let dirs = std::sync::Arc::new(search_dirs());
    let procs = std::sync::Arc::new(running());
    let hands: Vec<_> = plugs.iter().cloned().map(|p| { let (d, r) = (dirs.clone(), procs.clone()); std::thread::spawn(move || judge(&p, &look(&p, &d, &r))) }).collect();
    let mut found: Vec<Found> = hands.into_iter().flat_map(|h| h.join().unwrap_or_default()).collect();
    let services = managed();
    for f in &mut found {
        f.started_by = f.ports.iter().filter_map(|p| pid_on_port(*p)).filter_map(|pid| services.get(&pid)).map(|l| if cfg!(windows) { l.clone() } else { plain_label(l) }).collect();
    }
    found
}

/// `launchctl list` (PID, Status, Label per line; "-" when not running): which running programs the Mac manages.
pub fn parse_launchctl(text: &str) -> BTreeMap<u32, String> {
    text.lines().filter_map(|l| {
        let mut w = l.split('\t');
        let pid: u32 = w.next()?.trim().parse().ok()?;
        let _status = w.next()?;
        let label = w.next()?.trim();
        (!label.is_empty()).then(|| (pid, label.to_string()))
    }).collect()
}

/// "com.example.brainstem-journal" as "brainstem journal".
pub fn plain_label(label: &str) -> String {
    let last = label.rsplit('.').next().unwrap_or(label);
    let words = last.replace(['-', '_'], " ");
    if words.trim().is_empty() { label.to_string() } else { words.trim().to_string() }
}

/// Programs this computer starts and keeps running on its own (Mac: launchd; Windows: services, scheduled tasks and
/// the Run entries, see `started`).
pub fn managed() -> BTreeMap<u32, String> {
    if cfg!(windows) { return crate::started::managed_now(); }
    if !cfg!(target_os = "macos") { return BTreeMap::new(); }
    let out = std::process::Command::new("/bin/launchctl").arg("list").stdin(std::process::Stdio::null()).stderr(std::process::Stdio::null()).output();
    parse_launchctl(&out.map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default())
}

/// The program listening on this port on this computer.
pub fn pid_on_port(port: u16) -> Option<u32> {
    if cfg!(windows) { return crate::started::pid_on_port(port); }
    let out = std::process::Command::new("/usr/sbin/lsof").args(["-nP", &format!("-iTCP:{port}"), "-sTCP:LISTEN", "-t"]).stdin(std::process::Stdio::null()).stderr(std::process::Stdio::null()).output().ok()?;
    String::from_utf8_lossy(&out.stdout).lines().next()?.trim().parse().ok()
}

/// The Details page lines for one AI: where it lives, then each service that starts it.
pub fn detail_lines(f: &Found) -> Vec<String> { detail_lines_on(f, cfg!(windows)) }

/// The same, saying which system starts it ("Started by Windows: <name>" or "Started by your Mac: <name>").
pub fn detail_lines_on(f: &Found, windows: bool) -> Vec<String> {
    let by = if windows { "Started by Windows" } else { "Started by your Mac" };
    let mut v = vec![line(f)];
    for s in &f.started_by { v.push(format!("    {by}: {s}")); }
    v
}

/// The words at the top of the card and the CLI.
pub fn headline(n: usize) -> String {
    match n { 0 => "I didn't find any helpers on this computer.".into(), 1 => "I found 1 helper on this computer.".into(), n => format!("I found {n} helpers on this computer.") }
}

/// The details line for one AI, with where it lives: "Claude Code: signed in (~/.local/bin/claude)".
/// With `OPENRAPPTER_HIDE_PATHS=1` (for pictures and screen shares) the folder part is left out.
pub fn line(f: &Found) -> String { line_on(f, std::env::var("OPENRAPPTER_HIDE_PATHS").map(|v| v == "1").unwrap_or(false)) }

pub fn line_on(f: &Found, hide: bool) -> String {
    if !hide { return format!("{}: {}", f.name, f.why); }
    let mut why = f.why.clone();
    if let Some(i) = why.find(", from ") { why.truncate(i); }
    if why.ends_with(')') { if let Some(i) = why.rfind(" (") { why.truncate(i); } }
    format!("{}: {}", f.name, why)
}

/// The card's lines: one per kind, each state said once, no paths or numbers of ports.
/// "Claude Code: ready", "5 Brainstems, all answering", "3 Brainstems: 2 ready, 1 not signed in".
pub fn summary(found: &[Found], plugs: &[Plug]) -> Vec<String> {
    let mut kinds: Vec<(&str, Vec<&Found>)> = vec![];
    for f in found { match kinds.iter_mut().find(|k| k.0 == f.name) { Some(k) => k.1.push(f), None => kinds.push((&f.name, vec![f])) } }
    kinds.into_iter().map(|(name, fs)| {
        if fs.len() == 1 { return format!("{name}: {}", fs[0].state.word()); }
        let many = plugs.iter().find(|p| p.name == name).and_then(|p| p.many.clone()).unwrap_or_else(|| format!("{name}s"));
        let n = fs.len();
        if fs.iter().all(|f| f.state == fs[0].state) {
            if fs[0].state == State::Ready && fs.iter().all(|f| !f.ports.is_empty()) { return format!("{n} {many}, all answering"); }
            return format!("{n} {many}, all {}", fs[0].state.word());
        }
        let mut counts: Vec<(State, usize)> = vec![];
        for f in &fs { match counts.iter_mut().find(|c| c.0 == f.state) { Some(c) => c.1 += 1, None => counts.push((f.state, 1)) } }
        format!("{n} {many}: {}", counts.iter().map(|(s, c)| format!("{c} {}", s.word())).collect::<Vec<_>>().join(", "))
    }).collect()
}

/// The Record's words for one Find run, grouped like the card:
/// "Found 9 AIs: Claude Code, Codex CLI, GitHub Copilot CLI, Ollama, 5 Brainstems".
pub fn record_words(found: &[Found], plugs: &[Plug]) -> (String, Vec<String>) {
    let mut kinds: Vec<(String, usize)> = vec![];
    for f in found { match kinds.iter_mut().find(|k| k.0 == f.name) { Some(k) => k.1 += 1, None => kinds.push((f.name.clone(), 1)) } }
    let parts: Vec<String> = kinds.iter().map(|(name, n)| if *n == 1 { name.clone() } else {
        let many = plugs.iter().find(|p| &p.name == name).and_then(|p| p.many.clone()).unwrap_or_else(|| format!("{name}s"));
        format!("{n} {many}")
    }).collect();
    let head = format!("Found {} helper{}", found.len(), if found.len() == 1 { "" } else { "s" });
    let text = if parts.is_empty() { head } else { format!("{head}: {}", parts.join(", ")) };
    (text, kinds.into_iter().map(|(n, _)| n).collect())
}

/// A look is worth a Record line only when it found something different from the last look in the past day.
/// (Every look used to write a line, and the Record became one sentence repeated.)
pub fn worth_recording(last: Option<&str>, text: &str) -> bool { last != Some(text) }

/// One Record line per Find run that found something new.
pub fn record_run(found: &[Found], plugs: &[Plug]) {
    let (text, refs) = record_words(found, plugs);
    let past = crate::record::read_since(&crate::record::default_home(), 86400.0);
    let last = past.events.iter().rev().find(|e| e.kind == "find").map(|e| e.what.as_str());
    if !worth_recording(last, &text) { return; }
    crate::record::log(crate::record::Event::new("openrappter", "find", &text).refs(&refs));
}

/// `openrappter --find [--details] [--json]`.
pub fn cli(args: &[String]) -> Option<i32> {
    if !args.iter().any(|a| a == "--find") { return None; }
    let (plugs, skipped) = load(&crate::needs::home().join(".openrappter").join("plugs"));
    let found = find_all(&plugs);
    record_run(&found, &plugs);
    if args.iter().any(|a| a == "--json") {
        let v = serde_json::json!({ "found": found, "count": found.len(), "plugs": plugs.iter().map(|p| &p.name).collect::<Vec<_>>(), "skipped": skipped });
        println!("{}", serde_json::to_string_pretty(&v).unwrap_or_default());
    } else {
        println!("{}", headline(found.len()));
        for l in summary(&found, &plugs) { println!("  {l}"); }
        if let Some(l) = crate::accounts::summary(&crate::accounts::look(&crate::needs::home(), &crate::record::default_home())) { println!("  {l}"); }
        for l in crate::doing::find_lines(&crate::record::default_home(), crate::jobs::now()) { println!("  {l}"); }
        if args.iter().any(|a| a == "--details") { println!("Details:"); for f in &found { for l in detail_lines(f) { println!("  {l}"); } } }
        for s in &skipped { eprintln!("Skipped a plug file that didn't read: {s}"); }
    }
    Some(0)
}
