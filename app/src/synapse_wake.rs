//! Synapse wakes on the first call and sleeps when idle (the Rex lessons).
//!
//! - Nothing runs until a chat arrives. Mac: launchd holds the socket and starts Synapse on the first connection.
//!   Every desktop: `synapse ask` starts Synapse itself when nobody answers. Synapse exits after `idle_secs` with no calls.
//! - Local connection by default: a socket file on Mac/Linux; on Windows 127.0.0.1 only. Old TCP ports only for homes
//!   whose card.json names `old_port`.
//! - Nobody is admitted by default. The access list is the doors' allow list (`synapse/allow.json`), door
//!   `synapse.chat:<home>` (or `synapse.chat:*` for every home).
//! - Uninstall removes the wake-up job, the socket and synapse.json. It never touches homes/.
//! - Modes: personal is built; shared and per-account are named but not built (refused with a plain message).
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum Mode {
    /// One person, their own homes, on their own account. Built.
    #[default]
    Personal,
    /// Several people share one host and its homes. Not built.
    Shared,
    /// One host, each computer account gets its own homes. Not built.
    PerAccount,
}

/// `<root>/synapse.json`: everything one install needs. Missing fields take the defaults below.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Settings {
    #[serde(default)]
    pub mode: Mode,
    pub kernel: PathBuf,
    pub python: PathBuf,
    pub worker: PathBuf,
    #[serde(default)]
    pub layer: Option<PathBuf>,
    #[serde(default = "two")]
    pub spares: usize,
    #[serde(default = "ten_minutes")]
    pub idle_secs: u64,
    /// Socket file (Mac/Linux). Default `<root>/synapse.sock`.
    #[serde(default)]
    pub socket: Option<PathBuf>,
    /// Main TCP port, 127.0.0.1 only. Default: none on Mac/Linux, 7340 on Windows (no socket file there yet).
    #[serde(default)]
    pub port: Option<u16>,
    /// launchd label when Synapse is started by launchd on the Mac.
    #[serde(default)]
    pub launchd_label: Option<String>,
    /// "fork" (Mac/Linux default) or "spares" (Windows default).
    #[serde(default)]
    pub style: Option<crate::synapse::Style>,
    /// Spares style: pinned homes keep their own worker (true, the old way) or share the spares (false).
    #[serde(default = "yes")]
    pub keep_pinned: bool,
    /// Extra site-packages folder for the worker (Windows: lets `python` be the real interpreter, not the venv launcher).
    #[serde(default)]
    pub site_packages: Option<PathBuf>,
    /// Which model the kernel answers with. "kernel" = the kernel's own choice (its saved pick or GITHUB_MODEL),
    /// so a moved Brainstem answers exactly as before. Left out = the old Synapse default.
    #[serde(default)]
    pub model: Option<String>,
    /// Old ports outside 7300-7399 that are allowed anyway, named one by one (e.g. [7181] for a Brainstem that
    /// moves in and keeps its port).
    #[serde(default)]
    pub extra_old_ports: Vec<u16>,
    /// Most homes awake at the same moment (team, jury, branch included). The rest wait in line. Default 20.
    #[serde(default = "twenty")]
    pub max_wakes: usize,
    /// How long a chat waits in line for a free place before it is refused. Default 2000.
    #[serde(default = "two_seconds")]
    pub wait_ms: u64,
    /// Other computers, by name: the command that sends one chat there. Synapse adds `--home <home> <text>`.
    /// Example: {"pc": ["ssh", "my-pc-lan", "C:\\synapse\\synapse.exe", "ask", "--root", "C:\\synapse"]}.
    #[serde(default)]
    pub machines: std::collections::BTreeMap<String, Vec<String>>,
}
fn twenty() -> usize { 20 }
fn two_seconds() -> u64 { crate::synapse_swarm::WAKE_WAIT_MS }
fn yes() -> bool { true }
fn two() -> usize { 2 }
fn ten_minutes() -> u64 { 600 }

pub fn parse_settings(text: &str) -> Result<Settings, String> {
    let s: Settings = serde_json::from_str(text).map_err(|e| format!("synapse.json: {e}"))?;
    match s.mode {
        Mode::Personal => {}
        Mode::Shared => return Err("mode \"shared\" is not built yet; use \"personal\"".into()),
        Mode::PerAccount => return Err("mode \"per-account\" is not built yet; use \"personal\"".into()),
    }
    if s.spares == 0 || s.spares > 8 {
        return Err(format!("synapse.json: spares must be 1 to 8, not {}", s.spares));
    }
    if s.style == Some(crate::synapse::Style::Fork) && cfg!(windows) {
        return Err("style \"fork\" needs Mac or Linux; use \"spares\" on Windows".into());
    }
    if s.max_wakes == 0 || s.max_wakes > 64 {
        return Err(format!("synapse.json: max_wakes must be 1 to 64, not {}", s.max_wakes));
    }
    if let Some((m, _)) = s.machines.iter().find(|(m, c)| c.is_empty() || m.is_empty() || m.contains('/')) {
        return Err(format!("synapse.json: machine {m:?} needs a plain name and a command"));
    }
    if s.idle_secs == 0 {
        return Err("synapse.json: idle_secs must be more than 0".into());
    }
    Ok(s)
}

impl Settings {
    pub fn socket_path(&self, root: &Path) -> Option<PathBuf> {
        if cfg!(windows) { return None; }
        Some(self.socket.clone().unwrap_or_else(|| root.join("synapse.sock")))
    }
    pub fn main_port(&self) -> Option<u16> {
        self.port.or(if cfg!(windows) { Some(7340) } else { None })
    }
}

// ── who may call ──────────────────────────────────────────────────────────────

pub fn door_for(home: &str) -> String { format!("synapse.chat:{home}") }
pub const EVERY_HOME: &str = "synapse.chat:*";
/// A caller on the socket file, named by its computer account number.
pub fn socket_caller(uid: u32) -> String { format!("user:{uid}") }
/// Anyone on this computer reaching a 127.0.0.1 port (the port cannot say who they are).
pub const LOCAL_TCP: &str = "local-tcp";

pub fn allow_list(root: &Path) -> crate::doors::DoorAllowList {
    crate::doors::DoorAllowList::new(root.join("synapse").join("allow.json"))
}

/// Admitted only when the access list names this caller for this home (or every home). Empty list: nobody.
pub fn admitted(list: &crate::doors::DoorAllowList, caller: &str, home: &str) -> bool {
    list.allows(caller, &door_for(home)) || list.allows(caller, EVERY_HOME)
}

// ── sleeping when idle ────────────────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq)]
pub struct IdleClock {
    pub idle_secs: u64,
    pub last: u64,
    pub in_flight: u32,
}

impl IdleClock {
    pub fn new(idle_secs: u64, now: u64) -> Self { IdleClock { idle_secs, last: now, in_flight: 0 } }
    pub fn begin(&mut self, now: u64) { self.in_flight += 1; self.last = now; }
    pub fn end(&mut self, now: u64) { self.in_flight = self.in_flight.saturating_sub(1); self.last = now; }
    /// Time to exit: no call running and none for idle_secs.
    pub fn should_exit(&self, now: u64) -> bool { self.in_flight == 0 && now.saturating_sub(self.last) >= self.idle_secs }
}

// ── uninstall ─────────────────────────────────────────────────────────────────

/// What uninstall removes. Never anything under homes/ (your data is never at risk).
pub fn uninstall_plan(root: &Path, settings: Option<&Settings>, plist: Option<&Path>) -> Vec<PathBuf> {
    let mut v = vec![root.join("synapse.json")];
    if let Some(s) = settings.and_then(|s| s.socket_path(root)) { v.push(s); } else { v.push(root.join("synapse.sock")); }
    if let Some(p) = plist { v.push(p.to_path_buf()); }
    let homes = root.join("homes");
    v.retain(|p| !p.starts_with(&homes));
    v
}

/// The launchd socket name for one old TCP port (the key under Sockets in the plist).
pub fn launchd_socket_name(port: u16) -> String { format!("port-{port}") }

pub fn launchd_plist(label: &str, exe: &Path, root: &Path, socket: &Path, log: &Path) -> String {
    launchd_plist_full(label, exe, root, socket, log, &[], &std::collections::BTreeMap::new())
}

/// The launchd job: the socket file, plus one 127.0.0.1 TCP socket per old port, plus environment settings.
/// No RunAtLoad and no KeepAlive: launchd starts it when a caller connects.
pub fn launchd_plist_full(label: &str, exe: &Path, root: &Path, socket: &Path, log: &Path, ports: &[u16],
                          env: &std::collections::BTreeMap<String, String>) -> String {
    let x = |t: &str| t.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    let tcp: String = ports.iter().map(|p| format!(
        "\n    <key>{}</key><dict><key>SockNodeName</key><string>127.0.0.1</string><key>SockServiceName</key><string>{p}</string><key>SockFamily</key><string>IPv4</string></dict>",
        launchd_socket_name(*p))).collect();
    let env_xml = if env.is_empty() { String::new() } else {
        format!("\n  <key>EnvironmentVariables</key><dict>{}</dict>",
            env.iter().map(|(k, v)| format!("<key>{}</key><string>{}</string>", x(k), x(v))).collect::<String>())
    };
    let plist = launchd_plist_core(label, exe, root, socket, log);
    let plist = plist.replace("\n  </dict></dict>\n  <key>StandardErrorPath</key>", &format!("\n  </dict>{tcp}</dict>\n  <key>StandardErrorPath</key>"));
    plist.replace("\n</dict></plist>", &format!("{env_xml}\n</dict></plist>"))
}

fn launchd_plist_core(label: &str, exe: &Path, root: &Path, socket: &Path, log: &Path) -> String {
    let esc = |p: &Path| p.display().to_string().replace('&', "&amp;").replace('<', "&lt;");
    format!(r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>{label}</string>
  <key>ProgramArguments</key><array>
    <string>/usr/bin/nice</string><string>-n</string><string>10</string>
    <string>{exe}</string><string>serve</string><string>--root</string><string>{root}</string><string>--launchd</string>
  </array>
  <key>Sockets</key><dict><key>Listener</key><dict>
    <key>SockPathName</key><string>{sock}</string><key>SockPathMode</key><integer>384</integer>
  </dict></dict>
  <key>StandardErrorPath</key><string>{log}</string>
</dict></plist>
"#, exe = esc(exe), root = esc(root), sock = esc(socket), log = esc(log))
}

// ── macOS hooks: launchd hands over the socket; the socket says who is calling ──

#[cfg(target_os = "macos")]
pub mod mac {
    use std::os::raw::{c_char, c_int};
    extern "C" {
        fn launch_activate_socket(name: *const c_char, fds: *mut *mut c_int, cnt: *mut usize) -> c_int;
        fn getpeereid(fd: c_int, uid: *mut u32, gid: *mut u32) -> c_int;
        fn free(p: *mut std::ffi::c_void);
    }
    /// The listening sockets launchd opened for us under `name` (the plist's Sockets key).
    pub fn launchd_sockets(name: &str) -> Result<Vec<c_int>, String> {
        let n = std::ffi::CString::new(name).unwrap();
        let (mut fds, mut cnt): (*mut c_int, usize) = (std::ptr::null_mut(), 0);
        let rc = unsafe { launch_activate_socket(n.as_ptr(), &mut fds, &mut cnt) };
        if rc != 0 { return Err(format!("launch_activate_socket: error {rc} (not started by launchd?)")); }
        let v = unsafe { std::slice::from_raw_parts(fds, cnt).to_vec() };
        unsafe { free(fds as *mut _) };
        Ok(v)
    }
    pub fn peer_uid(fd: c_int) -> Option<u32> {
        let (mut uid, mut gid) = (0u32, 0u32);
        (unsafe { getpeereid(fd, &mut uid, &mut gid) } == 0).then_some(uid)
    }
}

// ── starting under launchd ────────────────────────────────────────────────────

/// launchd starts every socket job once when the job is loaded, even when nobody is connecting (seen on macOS:
/// a job that only runs /bin/sleep was started at load with reason "setup unix domain socket"; no RunAtLoad).
/// So when launchd starts Synapse, it checks in, waits a moment for a caller, and leaves at once if none is
/// waiting. It starts no Python. Checking in first matters: a job that leaves without checking in is restarted
/// by launchd about every 10 seconds.
pub const LAUNCHD_WAIT_MS: u64 = 2000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StartAction {
    /// A caller is waiting (or Synapse was started by hand): serve.
    Serve,
    /// Started by launchd at load with nobody waiting: leave now, start nothing.
    Leave,
}

pub fn start_action(started_by_launchd: bool, caller_waiting: bool) -> StartAction {
    if started_by_launchd && !caller_waiting { StartAction::Leave } else { StartAction::Serve }
}

/// After loading the job: is another program listening on this port? `lsof_fc` is the output of
/// `lsof -nP -iTCP:<port> -sTCP:LISTEN -Fc` (lines starting with "c" name each listening program). Run as the user,
/// lsof cannot see launchd's own sockets, so an empty answer is fine. Synapse itself may show up too: launchd
/// starts it once at load, holding the same port. Any other program is a clash.
pub fn port_taken_by_other(lsof_fc: &str) -> bool {
    lsof_fc.lines().filter_map(|l| l.strip_prefix('c')).any(|n| n != "launchd" && n != "synapse")
}

/// Before loading the job: is this 127.0.0.1 port free right now?
pub fn port_free(port: u16) -> bool {
    std::net::TcpListener::bind(("127.0.0.1", port)).is_ok()
}
