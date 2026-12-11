//! The mind is a Brainstem reached only through `GET /health` and `POST /chat` (rapp-chat/1.0), plus its sign-in
//! pages. This is a client, never a brain. Same rules and same files as the Mac app's Mind.swift.
//! The web calls are plain HTTP/1.1 to a local address, written by hand: one call, one connection, a time limit.
use crate::creature::{LoginCode, LoginProgress, MindHealth, MindReply};
use crate::needs::home;
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[derive(Clone, Debug, PartialEq)]
pub enum MindError {
    Unreachable(String),
    BadStatus(u16),
    BadBody(String),
    /// The mind is up but cannot think: no sign-in. The creature shows this as "hungry".
    Hungry(String),
    NoCopilot,
    ToolsMissing,
    ServiceFailed(i32),
    /// A file could not be read or written (the Mac app throws the system's own file error here).
    Files(String),
}

// ---- One web call ----

/// "http://host:port/prefix" taken apart. Only plain http is spoken: the mind is on this device.
fn parts(base: &str) -> Option<(String, u16, String)> {
    let rest = base.get(..7).filter(|p| p.eq_ignore_ascii_case("http://")).map(|_| &base[7..])?;
    let (place, prefix) = match rest.find('/') { Some(i) => (&rest[..i], &rest[i..]), None => (rest, "") };
    let (host, port) = match place.rfind(':').filter(|i| !place[*i..].contains(']')) {
        Some(i) => (&place[..i], place[i + 1..].parse().ok()?),
        None => (place, 80),
    };
    if host.is_empty() { return None; }
    Some((host.trim_matches(|c| c == '[' || c == ']').to_string(), port, prefix.trim_end_matches('/').to_string()))
}

fn find(hay: &[u8], needle: &[u8]) -> Option<usize> { hay.windows(needle.len()).position(|w| w == needle) }

/// A whole answer (status, body) once enough has arrived; `None` means keep reading.
fn whole_answer(buf: &[u8], ended: bool) -> Option<Result<(u16, Vec<u8>), String>> {
    let short = || if ended { Some(Err("the answer was cut short".to_string())) } else { None };
    let Some(end) = find(buf, b"\r\n\r\n") else { return short() };
    let head = String::from_utf8_lossy(&buf[..end]).to_string();
    let body = &buf[end + 4..];
    let mut lines = head.split("\r\n");
    let Some(status) = lines.next().and_then(|l| l.split(' ').nth(1)).and_then(|s| s.parse::<u16>().ok()) else {
        return Some(Err("the answer was not HTTP".into()));
    };
    if (100..200).contains(&status) { return whole_answer(body, ended); }   // "carry on" notes come before the real answer
    let headers: Vec<(String, String)> = lines.filter_map(|l| l.split_once(':')).map(|(k, v)| (k.trim().to_lowercase(), v.trim().to_string())).collect();
    let header = |name: &str| headers.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str());
    if header("transfer-encoding").map(|v| v.to_lowercase().contains("chunked")).unwrap_or(false) {
        // Pieces: a length in hex on its own line, that many bytes, a line end; a zero length ends it.
        let (mut out, mut at) = (vec![], 0);
        loop {
            let Some(line) = find(&body[at..], b"\r\n") else { return short() };
            let size = String::from_utf8_lossy(&body[at..at + line]);
            let Ok(size) = usize::from_str_radix(size.split(';').next().unwrap_or("").trim(), 16) else { return Some(Err("the answer was garbled".into())) };
            at += line + 2;
            if size == 0 { return Some(Ok((status, out))); }
            if body.len() < at + size + 2 { return short(); }
            out.extend_from_slice(&body[at..at + size]);
            at += size + 2;
        }
    }
    match header("content-length").and_then(|v| v.parse::<usize>().ok()) {
        Some(n) if body.len() >= n => Some(Ok((status, body[..n].to_vec()))),
        Some(_) => short(),
        None => if ended { Some(Ok((status, body.to_vec()))) } else { None },
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct MindClient {
    pub base_url: String,
    /// The longest one whole call may take.
    pub timeout: Duration,
}

impl MindClient {
    /// The Mac app's own limit for a call: 45 seconds.
    pub fn new(base_url: &str) -> Self { Self::with_timeout(base_url, Duration::from_secs(45)) }
    pub fn with_timeout(base_url: &str, timeout: Duration) -> Self { Self { base_url: base_url.into(), timeout } }
    pub fn port(&self) -> Option<u16> { parts(&self.base_url).map(|p| p.1) }

    /// One call: the status and the body, or why the mind could not be reached.
    fn call(&self, method: &str, path: &str, body: Option<&[u8]>) -> Result<(u16, Vec<u8>), MindError> {
        let lost = |e: &dyn std::fmt::Display| MindError::Unreachable(e.to_string());
        let (host, port, prefix) = parts(&self.base_url).ok_or_else(|| MindError::Unreachable(self.base_url.clone()))?;
        let end = Instant::now() + self.timeout;
        let left = || end.checked_duration_since(Instant::now()).filter(|d| !d.is_zero()).ok_or_else(|| MindError::Unreachable("The request timed out.".into()));
        let mut stream = None;
        let mut why = MindError::Unreachable(self.base_url.clone());
        for addr in (host.as_str(), port).to_socket_addrs().map_err(|e| lost(&e))? {
            match TcpStream::connect_timeout(&addr, left()?) { Ok(s) => { stream = Some(s); break; } Err(e) => why = lost(&e) }
        }
        let Some(mut stream) = stream else { return Err(why) };
        let mut out = format!("{method} {prefix}/{} HTTP/1.1\r\nHost: {host}:{port}\r\nAccept: */*\r\nConnection: close\r\n", path.trim_start_matches('/'));
        if let Some(b) = body { out += &format!("Content-Type: application/json\r\nContent-Length: {}\r\n", b.len()); }
        let mut out = (out + "\r\n").into_bytes();
        out.extend_from_slice(body.unwrap_or(b""));
        stream.set_write_timeout(Some(left()?)).map_err(|e| lost(&e))?;
        stream.write_all(&out).map_err(|e| lost(&e))?;
        let (mut buf, mut piece) = (Vec::new(), [0u8; 16384]);
        loop {
            stream.set_read_timeout(Some(left()?)).map_err(|e| lost(&e))?;
            let n = match stream.read(&mut piece) {
                Ok(n) => n,
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(e) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => return Err(MindError::Unreachable("The request timed out.".into())),
                Err(e) => return Err(lost(&e)),
            };
            buf.extend_from_slice(&piece[..n]);
            if let Some(answer) = whole_answer(&buf, n == 0) { return answer.map_err(MindError::Unreachable); }
        }
    }

    pub fn health(&self) -> Result<MindHealth, MindError> {
        let (status, data) = self.call("GET", "/health", None)?;
        if status != 200 { return Err(MindError::BadStatus(status)); }
        let obj = object(&data).ok_or_else(|| MindError::BadBody(start_of(&data)))?;
        let state = text(&obj, "status").filter(|s| ["ok", "unauthenticated"].contains(&s.as_str())).ok_or_else(|| MindError::BadBody("Mind is not ready".into()))?;
        Ok(MindHealth {
            status: state,
            version: text(&obj, "version").unwrap_or_default(),
            model: text(&obj, "model").unwrap_or_default(),
            agent_count: obj.get("agents").and_then(Value::as_array).map(|a| a.len() as i64).unwrap_or(0),
            copilot: text(&obj, "copilot").unwrap_or_default(),
        })
    }

    /// Start the mind's GitHub sign-in. Its /login only takes a POST (a browser visit answers 405),
    /// so the app starts it and hands the person the code and the page to paste it on.
    pub fn start_login(&self) -> Result<LoginCode, MindError> {
        let obj = self.post_json("/login")?;
        if has_no_copilot(&obj) { return Err(MindError::NoCopilot); }
        match (text(&obj, "user_code").filter(|c| !c.is_empty()), text(&obj, "verification_uri").filter(|u| safe_page(u))) {
            (Some(code), Some(url)) => Ok(LoginCode { code, url }),
            _ => Err(MindError::BadBody(match obj.get("error") { Some(Value::String(e)) => e.clone(), Some(e) => e.to_string(), None => Value::Object(obj).to_string() })),
        }
    }

    /// Ask the mind whether the sign-in finished: "pending", "success"/"ok", or "expired"/"error".
    pub fn login_poll(&self) -> Result<String, MindError> { self.login_progress().map(|p| p.status) }

    pub fn login_progress(&self) -> Result<LoginProgress, MindError> {
        let obj = self.post_json("/login/poll")?;
        let error = text(&obj, "error");
        let no_copilot = has_no_copilot(&obj);
        let status = text(&obj, "status").or_else(|| if error.is_some() || no_copilot { Some("error".into()) } else { None })
            .filter(|s| ["pending", "ok", "success", "expired", "error"].contains(&s.to_lowercase().as_str()))
            .ok_or_else(|| MindError::BadBody("Missing sign-in result".into()))?;
        Ok(LoginProgress { status, error: if no_copilot { error.or(Some("NO_COPILOT_ACCESS".into())) } else { error } })
    }

    fn post_json(&self, path: &str) -> Result<Map<String, Value>, MindError> {
        let (status, data) = self.call("POST", path, Some(b"{}"))?;
        if status != 200 { return Err(MindError::BadStatus(status)); }
        object(&data).ok_or_else(|| MindError::BadBody(start_of(&data)))
    }

    /// One turn. Sends both `message` (rapp-chat/1.0) and the older name `user_input` so any mind answers.
    pub fn chat(&self, message: &str, session_id: Option<&str>, history: &[BTreeMap<String, String>]) -> Result<MindReply, MindError> {
        let mut body = json!({"schema": "rapp-chat/1.0", "message": message, "user_input": message, "conversation_history": history});
        if let Some(s) = session_id { body["session_id"] = json!(s); }
        let (status, data) = self.call("POST", "chat", Some(body.to_string().as_bytes()))?;
        let obj = object(&data).unwrap_or_default();
        let err = text(&obj, "error").unwrap_or_default();
        if has_no_copilot(&obj) { return Err(MindError::NoCopilot); }
        let e = err.to_lowercase();
        if status == 401 || e.contains("sign in") || e.contains("not authenticated") || e.contains("token") {
            return Err(MindError::Hungry(if err.is_empty() { format!("HTTP {status}") } else { err }));
        }
        if status != 200 { return Err(MindError::BadStatus(status)); }
        let response = text(&obj, "response").ok_or_else(|| MindError::BadBody(start_of(&data)))?;
        let (words, mut senses) = parse_senses(&response);
        // A page for the person (ui_page.rs): from the reply's own `ui` part, else from an agent's output, so the
        // model never has to write the page out a second time.
        match crate::ui_page::extract(senses.get("ui").map(String::as_str), &text(&obj, "agent_logs").unwrap_or_default()) {
            Some(page) => { senses.insert("ui".into(), page); }
            None => { senses.remove("ui"); }
        }
        Ok(MindReply { text: words, senses, session_id: text(&obj, "session_id").or_else(|| text(&obj, "sessionId")), raw: response, agent_logs: text(&obj, "agent_logs").unwrap_or_default() })
    }
}

fn object(data: &[u8]) -> Option<Map<String, Value>> { serde_json::from_slice::<Value>(data).ok().and_then(|v| v.as_object().cloned()) }
fn text(obj: &Map<String, Value>, key: &str) -> Option<String> { obj.get(key).and_then(Value::as_str).map(str::to_string) }
/// The first 200 bytes of an answer that could not be read, for the error.
fn start_of(data: &[u8]) -> String { String::from_utf8_lossy(&data[..data.len().min(200)]).to_string() }

fn has_no_copilot(obj: &Map<String, Value>) -> bool {
    // The Mac app reads a JSON 1 as true here as well.
    let flag = match obj.get("no_copilot_access") { Some(Value::Bool(b)) => *b, Some(Value::Number(n)) => n.as_f64() == Some(1.0), _ => false };
    flag || text(obj, "error").map(|e| e.to_uppercase().starts_with("NO_COPILOT_ACCESS")).unwrap_or(false)
}

/// The sign-in page must be a real https page with a host: nothing else is ever opened.
fn safe_page(url: &str) -> bool {
    if url.chars().any(|c| c.is_whitespace() || c.is_control()) { return false; }
    let Some(rest) = url.get(..8).filter(|p| p.eq_ignore_ascii_case("https://")).map(|_| &url[8..]) else { return false };
    let place = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host = place.rsplit('@').next().unwrap_or("");
    !host.split(':').next().unwrap_or("").is_empty() || host.starts_with('[')
}

/// Split a reply into its main words and its senses: `|||VOICE||| spoken version` becomes senses["voice"].
/// A marker is three bars, a capital letter, 1 to 15 more capitals, digits or underscores, three bars.
fn parse_senses(reply: &str) -> (String, BTreeMap<String, String>) {
    let b = reply.as_bytes();
    let mut marks: Vec<(usize, usize, String)> = vec![];   // where it starts, where it ends, its name
    let mut i = 0;
    while i + 3 <= b.len() {
        let name = if b[i..].starts_with(b"|||") && b.get(i + 3).map(u8::is_ascii_uppercase).unwrap_or(false) {
            let more = b[i + 4..].iter().take_while(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || **c == b'_').count();
            if (1..=15).contains(&more) && b[i + 4 + more..].starts_with(b"|||") { Some(i + 4 + more) } else { None }
        } else { None };
        match name {
            Some(stop) => { marks.push((i, stop + 3, reply[i + 3..stop].to_lowercase())); i = stop + 3; }
            None => i += 1,
        }
    }
    let Some(first) = marks.first() else { return (reply.trim().to_string(), BTreeMap::new()) };
    let mut senses = BTreeMap::new();
    for (n, (_, start, tag)) in marks.iter().enumerate() {
        let stop = marks.get(n + 1).map(|m| m.0).unwrap_or(reply.len());
        let content = reply[*start..stop].trim();
        if !content.is_empty() { senses.insert(tag.clone(), content.to_string()); }
    }
    (reply[..first.0].trim().to_string(), senses)
}

// ---- Find the mind, or start our own ----

pub const SERVICE_LABEL: &str = "com.openrappter.kernel";

pub type Log = Arc<dyn Fn(&str) + Send + Sync>;
pub type ServiceCommand = Arc<dyn Fn(&[String]) -> i32 + Send + Sync>;
pub type MakeClient = Arc<dyn Fn(&str, Duration) -> MindClient + Send + Sync>;

/// Attach or launch. Tried in order: `OPENRAPPTER_MIND`, the app's own mind on :18790, the usual Brainstem on :7071.
/// Launch = the pinned Brainstem (kernel.json + run.sh) in its own home on :18790. It never touches another one.
#[derive(Clone)]
pub struct MindRunner {
    child: Arc<Mutex<Option<Child>>>,
    pub candidates: Vec<String>,
    /// The folder holding kernel.json + run.sh.
    pub kernel_dir: PathBuf,
    /// `~/.openrappter/kernel`: the mind's own home.
    pub kernel_home: PathBuf,
    pub own_port: u16,
    pub log: Log,
    /// Where the "start at sign-in" file goes; `None` = the usual place.
    pub service_path: Option<PathBuf>,
    /// Talks to the system's service keeper. Returns its exit number (0 = fine).
    pub command: ServiceCommand,
    pub tools_ready: Arc<dyn Fn() -> bool + Send + Sync>,
    /// `~/.openrappter/no-autostart`: while this file is there, the person has said "do not start by yourself".
    pub no_autostart: PathBuf,
    pub automatic_startup_disabled: bool,
    pub make_client: MakeClient,
}

fn filed<T>(r: std::io::Result<T>) -> Result<T, MindError> { r.map_err(|e| MindError::Files(e.to_string())) }

/// Write whole or not at all: a reader never sees half a file.
fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), MindError> {
    let tmp = path.with_extension(format!("tmp-{}", std::process::id()));
    filed(fs::write(&tmp, bytes))?;
    filed(fs::rename(&tmp, path))
}

impl MindRunner {
    /// With this program's own surroundings.
    pub fn new(kernel_dir: PathBuf) -> Self { Self::with_env(kernel_dir, None, &std::env::vars().collect()) }

    pub fn with_env(kernel_dir: PathBuf, kernel_home: Option<PathBuf>, env: &HashMap<String, String>) -> Self {
        let mut candidates = vec![];
        if let Some(s) = env.get("OPENRAPPTER_MIND").filter(|s| !s.is_empty() && !s.chars().any(char::is_whitespace)) { candidates.push(s.clone()); }
        candidates.push("http://127.0.0.1:18790".to_string());
        // OPENRAPPTER_OWN_MIND=1: never share a Brainstem someone else installed on :7071; run your own.
        if env.get("OPENRAPPTER_OWN_MIND").map(String::as_str) != Some("1") { candidates.push("http://127.0.0.1:7071".into()); }
        Self {
            child: Arc::new(Mutex::new(None)), candidates, kernel_dir,
            kernel_home: kernel_home.unwrap_or_else(|| home().join(".openrappter").join("kernel")),
            own_port: env.get("OPENRAPPTER_OWN_PORT").and_then(|p| p.parse().ok()).unwrap_or(18790), log: Arc::new(|_| {}), service_path: None, command: Arc::new(launchctl), tools_ready: Arc::new(|| true),
            no_autostart: env.get("HOME").map(PathBuf::from).unwrap_or_else(home).join(".openrappter").join("no-autostart"),
            automatic_startup_disabled: env.contains_key("OPENRAPPTER_NO_LOGIN_ITEM"),
            make_client: Arc::new(|url, limit| MindClient::with_timeout(url, limit)),
        }
    }

    fn own_url(&self) -> String { format!("http://127.0.0.1:{}", self.own_port) }
    fn is_stopped(&self) -> bool { self.no_autostart.exists() }
    fn child_running(&self) -> bool { self.child.lock().unwrap().as_mut().map(|c| matches!(c.try_wait(), Ok(None))).unwrap_or(false) }
    fn domain() -> String { format!("gui/{}", user_number()) }
    fn service_name() -> String { format!("{}/{SERVICE_LABEL}", Self::domain()) }
    fn run(&self, args: &[&str]) -> i32 { (self.command)(&args.iter().map(|a| a.to_string()).collect::<Vec<_>>()) }

    /// The first candidate whose /health answers.
    pub fn attach(&self) -> Option<(MindClient, MindHealth)> {
        for url in &self.candidates {
            if let Ok(h) = (self.make_client)(url, Duration::from_secs(4)).health() {
                (self.log)(&format!("attached {url} v{} {} agents={}", h.version, h.model, h.agent_count));
                return Some(((self.make_client)(url, Duration::from_secs(45)), h));
            }
        }
        None
    }

    /// Start the pinned Brainstem as a child of this program (once). Returns its process number.
    pub fn launch(&self) -> Result<u32, MindError> {
        let mut child = self.child.lock().unwrap();
        if let Some(c) = child.as_mut() { if matches!(c.try_wait(), Ok(None)) { return Ok(c.id()); } }
        let next = filed(start_kernel(&self.kernel_dir.join("run.sh"), &self.kernel_home, self.own_port))?;
        let pid = next.id();
        (self.log)(&format!("launched kernel pid {pid} home {} port {}", self.kernel_home.display(), self.own_port));
        *child = Some(next);
        Ok(pid)
    }

    /// Attach, or launch and wait up to `wait` seconds for /health.
    pub fn attach_or_launch(&self, wait: f64) -> Result<(MindClient, MindHealth), MindError> {
        carry_hands(&self.kernel_home);
        if let Some(a) = self.attach() { return Ok(a); }
        self.launch()?;
        let own = MindClient::with_timeout(&self.own_url(), Duration::from_secs(3));
        let end = Instant::now() + Duration::from_secs_f64(wait.max(0.0));
        while Instant::now() < end {
            if let Ok(h) = own.health() {
                carry_hands(&self.kernel_home);
                (self.log)(&format!("own kernel healthy v{}", h.version));
                return Ok((MindClient::new(&own.base_url), h));
            }
            std::thread::sleep(Duration::from_secs(2));
        }
        Err(MindError::Unreachable(format!("own kernel did not answer /health within {}s", wait as i64)))
    }

    /// An installed or already loaded mind may simply be starting. Never bounce it to discover it.
    pub fn prepare_service(&self, allow_startup: bool) -> Result<(), MindError> {
        if !(self.tools_ready)() { return Err(MindError::ToolsMissing); }
        let loaded = self.run(&["print", &Self::service_name()]) == 0;
        if self.automatic_startup_disabled || (self.is_stopped() && !allow_startup) {
            return if loaded { self.refresh_launcher() } else { self.launch().map(|_| ()) };
        }
        if allow_startup { return self.install_service(true); }
        if loaded { return self.refresh_launcher(); }
        if self.service_installed() {
            self.refresh_launcher()?;
            if self.child_running() { return Ok(()); }
            let status = self.run(&["bootstrap", &Self::domain(), &self.launch_agent_path().to_string_lossy()]);
            return if status == 0 { Ok(()) } else { Err(MindError::ServiceFailed(status)) };
        }
        self.install_service(false)
    }

    /// Attach, or get our own mind going and look for it `attempts` times, two seconds apart (the Mac app tries 900).
    /// `sleep` does the waiting and may give up by returning an error; `on_waiting` hears about a slow start.
    pub fn find_mind(&self, attempts: usize, sleep: &mut dyn FnMut(f64) -> Result<(), MindError>, mut on_waiting: Option<&mut dyn FnMut()>) -> Result<(MindClient, MindHealth), MindError> {
        if let Some(attached) = self.attach() {
            if self.service_installed() || self.kernel_home.join("launcher").exists() {
                if let Err(e) = self.refresh_launcher() { (self.log)(&format!("attached mind is ready; launcher refresh failed: {e:?}")); }
            }
            return Ok(attached);
        }
        self.prepare_service(false)?;
        let own = (self.make_client)(&self.own_url(), Duration::from_secs(3));
        for attempt in 0..attempts {
            if let Ok(health) = own.health() { return Ok(((self.make_client)(&own.base_url, Duration::from_secs(45)), health)); }
            if attempt >= 30 && attempt % 30 == 0 { if let Some(f) = on_waiting.as_mut() { f(); } }
            sleep(2.0)?;
        }
        Err(MindError::Unreachable("Mind did not become ready".into()))
    }

    // ---- The mind outlives the app (the Mac's own service keeper) ----

    pub fn launch_agent_path(&self) -> PathBuf {
        self.service_path.clone().unwrap_or_else(|| home().join("Library").join("LaunchAgents").join(format!("{SERVICE_LABEL}.plist")))
    }
    pub fn service_installed(&self) -> bool { self.launch_agent_path().exists() }

    /// Copies kernel.json + run.sh into the mind's home (so the service does not depend on where the app lives),
    /// writes the service file, and loads it. It is restarted if it stops and started at sign-in. Never touches :7071.
    pub fn install_service(&self, allow_startup: bool) -> Result<(), MindError> {
        if !(self.tools_ready)() { return Err(MindError::ToolsMissing); }
        if self.automatic_startup_disabled || (self.is_stopped() && !allow_startup) { return self.launch().map(|_| ()); }
        let dst = self.kernel_home.join("launcher");
        self.refresh_launcher()?;
        let logs = self.kernel_home.join("logs");
        filed(fs::create_dir_all(&logs))?;
        let x = |s: &str| s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
        let p = |path: &Path| x(&path.to_string_lossy());
        let plist = format!(concat!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n",
            "<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n",
            "<plist version=\"1.0\">\n<dict>\n",
            "\t<key>EnvironmentVariables</key>\n\t<dict>\n",
            "\t\t<key>OPENRAPPTER_KERNEL_HOME</key>\n\t\t<string>{home}</string>\n",
            "\t\t<key>OPENRAPPTER_KERNEL_PORT</key>\n\t\t<string>{port}</string>\n",
            "\t\t<key>PATH</key>\n\t\t<string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>\n\t</dict>\n",
            "\t<key>KeepAlive</key>\n\t<true/>\n",
            "\t<key>Label</key>\n\t<string>{label}</string>\n",
            "\t<key>ProgramArguments</key>\n\t<array>\n\t\t<string>/bin/sh</string>\n\t\t<string>{run}</string>\n\t</array>\n",
            "\t<key>RunAtLoad</key>\n\t<true/>\n",
            "\t<key>StandardErrorPath</key>\n\t<string>{err}</string>\n",
            "\t<key>StandardOutPath</key>\n\t<string>{out}</string>\n",
            "\t<key>ThrottleInterval</key>\n\t<integer>60</integer>\n",
            "</dict>\n</plist>\n"),
            home = p(&self.kernel_home), port = self.own_port, label = SERVICE_LABEL, run = p(&dst.join("run.sh")),
            err = p(&logs.join("kernel.err.log")), out = p(&logs.join("kernel.log")));
        let agent = self.launch_agent_path();
        if let Some(d) = agent.parent() { filed(fs::create_dir_all(d))?; }
        write_atomic(&agent, plist.as_bytes())?;
        if allow_startup {
            let status = self.run(&["enable", &Self::service_name()]);
            if status != 0 { return Err(MindError::ServiceFailed(status)); }
        }
        if self.run(&["print", &Self::service_name()]) == 0 || self.child_running() { return Ok(()); }
        let r = self.run(&["bootstrap", &Self::domain(), &agent.to_string_lossy()]);
        (self.log)(&format!("service {SERVICE_LABEL} bootstrap exit {r}"));
        if r == 0 { Ok(()) } else { Err(MindError::ServiceFailed(r)) }
    }

    /// Swapping the files whole refreshes future starts without interrupting a mind that is already running.
    pub fn refresh_launcher(&self) -> Result<(), MindError> {
        let mut files = vec![];
        for name in ["kernel.json", "run.sh"] { files.push((name, filed(fs::read(self.kernel_dir.join(name)))?)); }
        if let Ok(b) = fs::read(self.kernel_dir.join("run-with-system-python.sh")) { files.push(("run-with-system-python.sh", b)); }
        // The app's own Python and kernel, when it carries them: the launcher is told where they are.
        let bundle = self.kernel_dir.join(format!("bundle-{}", if cfg!(target_arch = "aarch64") { "arm64" } else { "x86_64" }));
        let from = if bundle.join("python").join("bin").join("python3").exists() { bundle.to_string_lossy().into_owned() } else { String::new() };
        files.push(("bundle-from", from.into_bytes()));
        let dst = self.kernel_home.join("launcher");
        filed(fs::create_dir_all(&dst))?;
        for (name, data) in files {
            let to = dst.join(name);
            if to.exists() && filed(fs::read(&to))? == data { continue; }
            write_atomic(&to, &data)?;
        }
        #[cfg(unix)]
        { use std::os::unix::fs::PermissionsExt; filed(fs::set_permissions(dst.join("run.sh"), fs::Permissions::from_mode(0o755)))?; let _ = fs::set_permissions(dst.join("run-with-system-python.sh"), fs::Permissions::from_mode(0o755)); }
        Ok(())
    }

    pub fn stop_starting_at_login(&self) -> Result<(), MindError> {
        if self.service_installed() { filed(fs::remove_file(self.launch_agent_path()))?; }
        let status = self.run(&["disable", &Self::service_name()]);
        if status == 0 { Ok(()) } else { Err(MindError::ServiceFailed(status)) }
    }

    pub fn remove_service(&self) {
        self.run(&["bootout", &Self::service_name()]);
        let _ = fs::remove_file(self.launch_agent_path());
    }
}

// ---- The only places that reach outside this program ----

/// Start the pinned Brainstem: its run.sh, told where its home is and which port to answer on.
/// Give the creature's own mind the creature's own hands: the Shelf and controller shelf agent files, dropped into the agents folder of
/// its own Brainstem (only that one: the mind's own home, never another Brainstem on this computer). The Brainstem
/// itself is never changed; an agent file in its agents folder is how anything is added to one. Also notes where
/// this program is, so the agent calls this program and nothing else that shares its name. True when it is there.
pub fn carry_hands(kernel_home: &Path) -> bool {
    if let (Ok(me), Some(root)) = (std::env::current_exe(), kernel_home.parent()) { let _ = fs::write(root.join("program"), me.to_string_lossy().as_bytes()); }
    let agents = kernel_home.join("src").join("rapp_brainstem").join("agents");
    if !agents.is_dir() { return false; }
    let Some((name, src)) = crate::jobs::AGENT_FILES.iter().find(|(n, _)| *n == "shelf_agent.py") else { return false };
    // The controller shelf: finds an already built Brainstem controller on this computer only when no other tool fits.
    // ShowPage: the card can show a page, not only words (ui_page.rs).
    [(*name, *src), CONTROLLER_SHELF, SHOW_PAGE].iter().all(|(name, src)| {
        let to = agents.join(name);
        fs::read_to_string(&to).ok().as_deref() == Some(*src) || fs::write(&to, src.as_bytes()).is_ok()
    })
}

// ---- The creature's own mind thinks with the strongest model the account can use ----

/// The strongest Claude in a list of model ids: Opus before Sonnet, the newest version first. None when neither
/// is there (the kernel's own choice then stands).
pub fn strongest(models: &[String]) -> Option<String> {
    models.iter().filter_map(|m| claude_rank(m).map(|r| (r, m))).max_by(|a, b| a.0.cmp(&b.0)).map(|(_, m)| m.clone())
}

/// (family, major, minor) of a Claude id, the way the kernel reads them: `claude-opus-5.5`, `claude-opus-4-5`,
/// `claude-sonnet-4-20250514` (a date at the end is left out), `claude-opus-41` (4.1). Opus 2, Sonnet 1; others None.
pub fn claude_rank(id: &str) -> Option<(u8, u32, u32)> {
    let rest = id.strip_prefix("claude-")?;
    let (family, version) = rest.split_once('-')?;
    let f = match family { "opus" => 2, "sonnet" => 1, _ => return None };
    let mut parts: Vec<&str> = version.split(['.', '-']).collect();
    if parts.len() > 1 && parts.last().map(|p| p.len() >= 6).unwrap_or(false) { parts.pop(); }
    if parts.is_empty() || parts.len() > 2 || !parts.iter().all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit())) { return None; }
    let (major, minor) = match parts.as_slice() {
        [one] if one.len() == 2 => (one[..1].parse().ok()?, one[1..].parse().ok()?),
        [one] if one.len() == 1 => (one.parse().ok()?, 0),
        [a, b] if a.len() <= 2 && b.len() <= 2 => (a.parse().ok()?, b.parse().ok()?),
        _ => return None,
    };
    Some((f, major, minor))
}

impl MindClient {
    /// The models this mind can use (`available`), and the one it uses now.
    pub fn models(&self) -> Result<(Vec<String>, String), MindError> {
        let (status, data) = self.call("GET", "/models", None)?;
        if status != 200 { return Err(MindError::BadStatus(status)); }
        let v: Value = serde_json::from_slice(&data).map_err(|_| MindError::BadBody(start_of(&data)))?;
        // Only models the account's own list says are available: the kernel's built-in placeholders have no
        // "available" and must never be taken for the real list.
        let ids = v["models"].as_array().into_iter().flatten().filter(|m| m["available"].as_bool() == Some(true)).filter_map(|m| m["id"].as_str().map(String::from)).collect();
        Ok((ids, v["current"].as_str().unwrap_or_default().to_string()))
    }
    pub fn set_model(&self, id: &str) -> Result<(), MindError> {
        let (status, _) = self.call("POST", "/models/set", Some(json!({"model": id}).to_string().as_bytes()))?;
        if status == 200 { Ok(()) } else { Err(MindError::BadStatus(status)) }
    }
}

/// Give the creature's own mind the strongest model the account can use: `OPENRAPPTER_MODEL` if that is one of
/// them, else the strongest Claude. A choice the person made in the kernel's page is never changed: the creature
/// remembers what it chose itself (`<home>/model.json`) and only moves its own choice (so a newer Opus is taken up
/// when it comes). A kernel pick cleared since ("auto") is the person's choice too.
/// Ok(Some(model)) it set one; Ok(None) nothing to do; Err(()) not ready yet (no real model list): try again later.
pub fn prefer_strongest(client: &MindClient, kernel_home: &Path, home: &Path) -> Result<Option<String>, ()> {
    let sticky = fs::read_to_string(kernel_home.join("src").join("rapp_brainstem").join(".brainstem_model")).ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok()).and_then(|v| v["model"].as_str().map(String::from));
    let mine = fs::read_to_string(home.join("model.json")).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).and_then(|v| v["model"].as_str().map(String::from));
    if sticky != mine && (sticky.is_some() || mine.is_some()) { return Ok(None); }
    let (ids, current) = client.models().map_err(|_| ())?;
    if ids.is_empty() { return Err(()); }
    let Some(wanted) = std::env::var("OPENRAPPTER_MODEL").ok().filter(|m| ids.contains(m)).or_else(|| strongest(&ids)) else { return Ok(None) };
    if wanted == current && sticky.as_deref() == Some(wanted.as_str()) { return Ok(None); }
    client.set_model(&wanted).map_err(|_| ())?;
    let _ = fs::create_dir_all(home);
    let _ = fs::write(home.join("model.json"), json!({"model": wanted}).to_string());
    Ok(Some(wanted))
}

/// The creature's own Brainstem's address: :18790, or `OPENRAPPTER_OWN_PORT` (for proofs beside a running one).
pub fn own_mind_url() -> String { format!("http://127.0.0.1:{}", std::env::var("OPENRAPPTER_OWN_PORT").ok().and_then(|p| p.parse::<u16>().ok()).unwrap_or(18790)) }

/// The kernel folder this app carries: `OPENRAPPTER_KERNEL_DIR`, else `Contents/Resources/kernel` beside the program.
pub fn app_kernel_dir() -> Option<PathBuf> {
    if let Some(d) = std::env::var_os("OPENRAPPTER_KERNEL_DIR").map(PathBuf::from) { return d.join("run.sh").exists().then_some(d); }
    kernel_dir_for(&std::env::current_exe().ok()?)
}

/// Where a program's own kernel sits: `Contents/Resources/kernel` in a Mac app, or `kernel` beside the program
/// (the Windows zip and the Linux folder). The first one with a run.sh wins.
pub fn kernel_dir_for(exe: &Path) -> Option<PathBuf> {
    let dir = exe.parent()?;
    [dir.parent().map(|p| p.join("Resources").join("kernel")), Some(dir.join("kernel"))]
        .into_iter().flatten().find(|d| d.join("run.sh").exists())
}

/// The one tool a new creature's mind gets beyond the kernel's own and the Shelf: the controller shelf.
pub const CONTROLLER_SHELF: (&str, &str) = ("controller_shelf_agent.py", include_str!("../agents/controller_shelf_agent.py"));
/// The card's pages: tells the model each turn that it may show one self-contained HTML page under its words.
pub const SHOW_PAGE: (&str, &str) = ("show_page_agent.py", include_str!("../agents/show_page_agent.py"));

/// The standard home for this computer's controllers: `<openrappter home>/controllers` with its `registry.json`,
/// the one list of every controller by name. Made on first start when missing; what is there is never touched.
pub fn controllers_home(openrappter_home: &Path) -> bool {
    let dir = openrappter_home.join("controllers"); let reg = dir.join("registry.json");
    if !reg.is_file() {
        let _ = fs::create_dir_all(&dir);
        let _ = fs::OpenOptions::new().write(true).create_new(true).open(&reg)
            .and_then(|mut f| f.write_all(b"{\n \"controllers\": {},\n \"schema\": \"rapp-controllers/1\"\n}\n"));
    }
    seed_controller(&dir, "kaleidoscope", "Makes moving kaleidoscope pictures and gets better each time.", crate::seed::KALEIDOSCOPE);
    for (name, line, files) in crate::seed::BUILT_INS {
        let mut all: Vec<(&str, &[u8])> = files.to_vec();
        // teach makes controllers with the very shelf the app carries, so both make them the same way
        if *name == "teach" { all.push(("shelf.py", CONTROLLER_SHELF.1.as_bytes())); }
        seed_controller(&dir, name, line, &all);
    }
    seed_aliases(&dir, crate::seed::ALIASES);
    reg.is_file()
}

/// Lays down one controller that comes with the app, once: a folder already there is never touched, and the
/// registry only gains the name if it does not have it (a name once used never changes meaning).
pub fn seed_controller(dir: &Path, name: &str, line: &str, files: &[(&str, &[u8])]) -> bool {
    let root = dir.join(name);
    if !root.exists() {
        let tmp = dir.join(format!(".{name}.seeding"));
        let _ = fs::remove_dir_all(&tmp);
        let ok = files.iter().all(|(rel, bytes)| {
            let to = tmp.join(rel);
            to.parent().map(|p| fs::create_dir_all(p).is_ok()).unwrap_or(true) && fs::write(&to, bytes).is_ok()
        });
        if !ok || fs::rename(&tmp, &root).is_err() { let _ = fs::remove_dir_all(&tmp); return false; }
    }
    let reg = dir.join("registry.json");
    let Ok(mut v) = fs::read_to_string(&reg).map_err(|_| ()).and_then(|t| serde_json::from_str::<Value>(&t).map_err(|_| ())) else { return false };
    let Some(cs) = v.get_mut("controllers").and_then(|c| c.as_object_mut()) else { return false };
    if cs.contains_key(name) { return true; }
    cs.insert(name.into(), json!({"line": line, "status": "staging", "public": false, "alias_of": null}));
    let tmp = reg.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_string_pretty(&v).unwrap_or_default()).is_ok() && fs::rename(&tmp, &reg).is_ok()
}

/// Older names keep working: each is listed once as an alias of the built-in that keeps its promise now.
/// A name the registry already has is never changed.
pub fn seed_aliases(dir: &Path, aliases: &[(&str, &str)]) -> bool {
    let reg = dir.join("registry.json");
    let Ok(mut v) = fs::read_to_string(&reg).map_err(|_| ()).and_then(|t| serde_json::from_str::<Value>(&t).map_err(|_| ())) else { return false };
    let Some(cs) = v.get_mut("controllers").and_then(|c| c.as_object_mut()) else { return false };
    let mut changed = false;
    for (old, now) in aliases {
        if cs.contains_key(*old) { continue; }
        cs.insert((*old).into(), json!({"line": format!("This is now {now}."), "status": "alias", "public": true, "alias_of": now}));
        changed = true;
    }
    if !changed { return true; }
    let tmp = reg.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_string_pretty(&v).unwrap_or_default()).is_ok() && fs::rename(&tmp, &reg).is_ok()
}

/// How the kernel's launcher runs here: on Windows the PowerShell one beside run.sh (no sh needed), else run.sh.
pub fn launcher(run_sh: &Path) -> Command {
    let ps1 = run_sh.with_file_name("run.ps1");
    if cfg!(windows) && ps1.is_file() {
        let mut c = Command::new("powershell");
        c.args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"]).arg(ps1); c
    } else {
        let mut c = Command::new(if cfg!(windows) { "sh" } else { "/bin/sh" }); c.arg(run_sh); c
    }
}

fn start_kernel(run_sh: &Path, kernel_home: &Path, port: u16) -> std::io::Result<Child> {
    // Its own log, never the caller's output: a started mind outlives a one-off ask and must not hold its terminal.
    let logs = kernel_home.join("logs"); let _ = fs::create_dir_all(&logs);
    crate::logcap::cap(&logs.join("kernel.log"), crate::logcap::LIMIT);
    let log = fs::OpenOptions::new().create(true).append(true).open(logs.join("kernel.log"))?;
    let mut c = launcher(run_sh);
    c.env("OPENRAPPTER_KERNEL_HOME", kernel_home).env("OPENRAPPTER_KERNEL_PORT", port.to_string())
        .stdin(Stdio::null()).stdout(log.try_clone()?).stderr(log);
    // Started from the windowless face: no console window, and not stopped with it.
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; c.creation_flags(0x0800_0000 | 0x0000_0200); }
    c.spawn()
}

/// The Mac's service keeper. On any other desktop it is not there and this answers -1.
pub fn launchctl(args: &[String]) -> i32 {
    Command::new("/bin/launchctl").args(args).stdout(Stdio::null()).stderr(Stdio::null()).status().map(|s| s.code().unwrap_or(-1)).unwrap_or(-1)
}

/// The signed-in person's number, which the Mac's service keeper wants. Zero where there is no such thing.
fn user_number() -> u32 {
    #[cfg(unix)]
    { extern "C" { fn getuid() -> u32; } unsafe { getuid() } }
    #[cfg(not(unix))]
    { 0 }
}
