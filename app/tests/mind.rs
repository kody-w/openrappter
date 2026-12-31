//! The Mac app's MindClientTests.swift and MindProtocolRegressionTests.swift, carried over one for one.
//! Every test talks only to its own listener on this device.
use openrappter::creature::MindHealth;
use openrappter::mind::*;
use serde_json::Value;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// Read one whole request (headers and body may arrive in separate pieces): its text and its body.
fn read_request(c: &mut TcpStream) -> Option<(String, String)> {
    let _ = c.set_read_timeout(Some(Duration::from_secs(5)));
    let (mut buf, mut piece) = (Vec::new(), [0u8; 65536]);
    loop {
        let n = c.read(&mut piece).ok()?;
        if n == 0 { return None; }
        buf.extend_from_slice(&piece[..n]);
        let req = String::from_utf8_lossy(&buf).to_string();
        let Some(end) = req.find("\r\n\r\n") else { continue };
        let want = req[..end].split("\r\n").find(|l| l.to_lowercase().starts_with("content-length:"))
            .and_then(|l| l.split(':').nth(1)).and_then(|v| v.trim().parse::<usize>().ok()).unwrap_or(0);
        if req[end + 4..].len() < want { continue; }
        let body = req[end + 4..].to_string();
        return Some((req, body));
    }
}

struct KernelState {
    hungry: AtomicBool,
    last_body: Mutex<Value>,
    login: Mutex<(bool, u32)>,   // started, polls
    /// What the Swift fake asserts while it answers; checked by the test when it stops the fake.
    complaints: Mutex<Vec<String>>,
    stopped: AtomicBool,
    health_status: String,
    respond_to_health: bool,
    copilot: String,
    /// A /chat body to answer with instead of the usual one.
    reply: Mutex<Option<String>>,
}

/// A tiny fake mind on a loopback port: answers /health and /chat in the rapp-chat/1.0 shape.
/// Keeps the client contract honest without a live Brainstem.
struct FakeKernel { port: u16, state: Arc<KernelState> }

impl FakeKernel {
    fn new() -> Self { Self::with("ok", true, "") }
    fn with(health_status: &str, respond_to_health: bool, copilot: &str) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let state = Arc::new(KernelState {
            hungry: AtomicBool::new(false), last_body: Mutex::new(Value::Null), login: Mutex::new((false, 0)), complaints: Mutex::new(vec![]),
            stopped: AtomicBool::new(false), health_status: health_status.into(), respond_to_health, copilot: copilot.into(), reply: Mutex::new(None),
        });
        let s = state.clone();
        std::thread::spawn(move || for c in listener.incoming() {
            if s.stopped.load(Ordering::SeqCst) { break; }
            if let Ok(c) = c { let s = s.clone(); std::thread::spawn(move || serve(c, &s)); }
        });
        Self { port, state }
    }
    fn url(&self) -> String { format!("http://127.0.0.1:{}", self.port) }
    fn last(&self, key: &str) -> Option<String> { self.state.last_body.lock().unwrap().get(key).and_then(Value::as_str).map(str::to_string) }
    fn stop(&self) {
        self.state.stopped.store(true, Ordering::SeqCst);
        let _ = TcpStream::connect(("127.0.0.1", self.port));
        assert_eq!(*self.state.complaints.lock().unwrap(), Vec::<String>::new());
    }
}

fn serve(mut c: TcpStream, s: &KernelState) {
    let Some((req, req_body)) = read_request(&mut c) else { return };
    let mut words = req.split(' ');
    let method = words.next().unwrap_or("").to_string();
    let path = words.next().unwrap_or("").to_string();
    let (mut status, mut body) = ("200 OK", "{}".to_string());
    if path == "/login" || path == "/login/poll" {
        let json = req.to_lowercase().contains("content-type: application/json");
        let mut complaints = s.complaints.lock().unwrap();
        if method != "POST" { complaints.push(format!("{path}: method was {method}, not POST")); }
        if req_body != "{}" { complaints.push(format!("{path}: body was not {{}}: {req}")); }
        if !json { complaints.push(format!("{path}: no content-type: application/json")); }
        let mut login = s.login.lock().unwrap();
        if method != "POST" || req_body != "{}" || !json {
            status = "400 Bad Request";
        } else if path == "/login" {
            *login = (true, 0);
            body = r#"{"user_code":"ABCD-1234","verification_uri":"https://github.com/login/device"}"#.into();
        } else if !login.0 {
            status = "409 Conflict";
        } else {
            login.1 += 1;
            body = if login.1 == 1 { r#"{"status":"pending"}"# } else { r#"{"status":"success"}"# }.into();
        }
    } else if path.starts_with("/health") {
        if !s.respond_to_health {
            let _ = c.read(&mut [0u8; 1]);
            return;
        }
        body = format!(r#"{{"status":"{}","copilot":"{}","version":"0.6.16","model":"fake","agents":["A","B"],"quarantined":[]}}"#, s.health_status, s.copilot);
    } else if path.starts_with("/chat") {
        if let Ok(obj) = serde_json::from_str::<Value>(&req_body) { if obj.is_object() { *s.last_body.lock().unwrap() = obj; } }
        if s.hungry.load(Ordering::SeqCst) {
            // Exactly what grail 0.6.16 returns with no sign-in: HTTP 500 and this text.
            status = "500 Internal Server Error";
            body = r#"{"error":"Not authenticated. Visit /login in your browser to sign in with GitHub."}"#.into();
        } else if let Some(r) = s.reply.lock().unwrap().clone() {
            body = r;
        } else {
            body = r#"{"schema":"rapp-chat/1.0","status":"success","response":"Hello!\n\n|||VOICE||| Hi there.","content":"Hello!","session_id":"s-1","agent_logs":""}"#.into();
        }
    } else { status = "404 Not Found"; }
    let resp = format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
    let _ = c.write_all(resp.as_bytes());
}

// ---- MindClientTests ----

#[test]
fn device_login_starts_then_polls_pending_and_success() {
    let mind = FakeKernel::new();
    let client = MindClient::with_timeout(&mind.url(), Duration::from_secs(5));

    let login = client.start_login().unwrap();
    assert_eq!(login.code, "ABCD-1234");
    assert_eq!(login.url, "https://github.com/login/device");
    let pending = client.login_poll().unwrap();
    assert_eq!(pending, "pending");
    let success = client.login_poll().unwrap();
    assert_eq!(success, "success");
    mind.stop();
}

#[test]
fn health_and_chat_contract() {
    let k = FakeKernel::new();
    let client = MindClient::with_timeout(&k.url(), Duration::from_secs(5));
    let h = client.health().unwrap();
    assert_eq!(h, MindHealth::new("ok", "0.6.16", "fake", 2));
    let r = client.chat("hello", Some("s-1"), &[]).unwrap();
    assert_eq!(r.text, "Hello!");
    assert_eq!(r.voice(), "Hi there.");
    assert_eq!(r.session_id.as_deref(), Some("s-1"));
    // Both the rapp-chat/1.0 field and the legacy alias go out, so any kernel answers.
    assert_eq!(k.last("message").as_deref(), Some("hello"));
    assert_eq!(k.last("user_input").as_deref(), Some("hello"));
    assert_eq!(k.last("session_id").as_deref(), Some("s-1"));
    k.stop();
}

#[test]
fn a_page_comes_through_chat_from_the_reply_or_from_an_agent() {
    let k = FakeKernel::new();
    let client = MindClient::with_timeout(&k.url(), Duration::from_secs(5));
    // In the reply itself, beside the voice: the words stay the words.
    *k.state.reply.lock().unwrap() = Some(serde_json::json!({"response": "A chart of your week.\n|||UI|||<!doctype html><html><p>chart</p></html>\n|||VOICE||| Here is your week.", "agent_logs": ""}).to_string());
    let r = client.chat("chart my week", None, &[]).unwrap();
    assert_eq!(r.text, "A chart of your week.");
    assert_eq!(r.voice(), "Here is your week.");
    assert_eq!(r.senses.get("ui").map(String::as_str), Some("<!doctype html><html><p>chart</p></html>"));
    // From an agent's output: the model never wrote the page out.
    *k.state.reply.lock().unwrap() = Some(serde_json::json!({"response": "Here is a timer.", "agent_logs": "[ShowPage] Shown to the person in the card: timer.\n|||UI|||<!doctype html><html><p>timer</p></html>\n[Other] done"}).to_string());
    let r = client.chat("a timer", None, &[]).unwrap();
    assert_eq!(r.senses.get("ui").map(String::as_str), Some("<!doctype html><html><p>timer</p></html>"));
    // Words that only look like a mark are not a page.
    *k.state.reply.lock().unwrap() = Some(serde_json::json!({"response": "No page.\n|||UI||| none today", "agent_logs": ""}).to_string());
    assert!(client.chat("x", None, &[]).unwrap().senses.get("ui").is_none());
    k.stop();
}

#[test]
fn hungry_kernel_is_hungry_not_crash() {
    let k = FakeKernel::new();
    k.state.hungry.store(true, Ordering::SeqCst);
    let client = MindClient::with_timeout(&k.url(), Duration::from_secs(5));
    match client.chat("hello", None, &[]) {
        Ok(_) => panic!("expected hungry"),
        Err(MindError::Hungry(why)) => assert!(why.contains("Not authenticated")),
        Err(other) => panic!("{other:?}"),
    }
    k.stop();
}

#[test]
fn runner_attaches_to_first_live_candidate() {
    let k = FakeKernel::new();
    let mut runner = MindRunner::with_env(&HashMap::from([("OPENRAPPTER_MIND".to_string(), k.url())]));
    runner.candidates.insert(0, "http://127.0.0.1:1".into());   // a dead one first
    let attached = runner.attach();
    assert_eq!(attached.and_then(|a| a.0.port()), Some(k.port));
    k.stop();
}

#[test]
fn runner_tries_only_the_named_mind_and_the_persons_brainstem() {
    // A named mind comes first; the retired kernel port is never a candidate any more, and a test never reaches 7071.
    let env = HashMap::from([("OPENRAPPTER_MIND".to_string(), "http://127.0.0.1:18795".to_string())]);
    let runner = MindRunner::with_env(&env);
    assert_eq!(runner.candidates.first().map(String::as_str), Some("http://127.0.0.1:18795"));
    assert!(runner.candidates.iter().all(|c| !c.ends_with(":18790") && !c.ends_with(":7071")), "{:?}", runner.candidates);
}

// ---- MindProtocolRegressionTests ----

type Seen = Arc<Mutex<Vec<(String, String)>>>;

/// A mind that answers every call with what `reply` says for (method, path). It answers in pieces
/// (chunked), so both ways of sending a body are read by the tests. `seen` lists the calls that came in.
fn client(reply: impl Fn(&str, &str) -> (u16, String) + Send + 'static) -> (MindClient, Seen) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let seen: Seen = Arc::new(Mutex::new(vec![]));
    let log = seen.clone();
    std::thread::spawn(move || for c in listener.incoming() {
        let Ok(mut c) = c else { continue };
        let Some((req, _)) = read_request(&mut c) else { continue };
        let mut words = req.split(' ');
        let (method, path) = (words.next().unwrap_or("").to_string(), words.next().unwrap_or("").to_string());
        let (status, body) = reply(&method, &path);
        log.lock().unwrap().push((method, path));
        let half = body.len() / 2;
        let mut out = format!("HTTP/1.1 {status} Fixture\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n").into_bytes();
        for piece in [&body.as_bytes()[..half], &body.as_bytes()[half..]] {
            if piece.is_empty() { continue; }
            out.extend_from_slice(format!("{:x}\r\n", piece.len()).as_bytes()); out.extend_from_slice(piece); out.extend_from_slice(b"\r\n");
        }
        out.extend_from_slice(b"0\r\n\r\n");
        let _ = c.write_all(&out);
    });
    (MindClient::new(&format!("http://127.0.0.1:{port}")), seen)
}

#[test]
fn copilot_access_required_by_health_and_chat() {
    let (mind, _) = client(|_, path| {
        if path == "/health" {
            return (200, r#"{"status":"ok","copilot":"no_access","version":"fake","agents":[]}"#.into());
        }
        (200, r#"{"error":"NO_COPILOT_ACCESS:owner","no_copilot_access":true}"#.into())
    });
    let health = mind.health().unwrap();
    assert!(health.is_hungry());
    assert_eq!(health.copilot, "no_access");
    match mind.chat("Hello", None, &[]) {
        Ok(_) => panic!("An account without Copilot must not be treated as unreachable"),
        Err(error) => assert_eq!(error, MindError::NoCopilot),
    }
}

#[test]
fn login_progress_keeps_failure_reason() {
    for reason in ["Login failed: access_denied", "NO_COPILOT_ACCESS:owner", "No login in progress"] {
        let (mind, seen) = client(move |_, _| (200, format!(r#"{{"status":"error","error":"{reason}"}}"#)));
        let progress = mind.login_progress().unwrap();
        for (method, path) in seen.lock().unwrap().iter() {
            assert_eq!(method, "POST");
            assert_eq!(path, "/login/poll");
        }
        assert_eq!(seen.lock().unwrap().len(), 1);
        assert_eq!(progress.error.as_deref(), Some(reason));
        assert_eq!(progress.status, "error");
        assert_eq!(progress.denied(), reason.contains("access_denied"));
        assert_eq!(progress.no_copilot(), reason.contains("NO_COPILOT_ACCESS"));
        assert_eq!(progress.lost(), reason.contains("No login"));
    }
}

#[test]
fn invalid_health_never_attaches_as_fed() {
    for body in ["{}", r#"{"status":"starting"}"#, "not a reply"] {
        let (mind, seen) = client(move |_, _| (200, body.to_string()));
        assert!(mind.health().is_err(), "Invalid health cannot mean ready");
        assert_eq!(seen.lock().unwrap().len(), 1, "the mind was asked");
    }
}

#[test]
fn malformed_sign_in_result_is_not_fifteen_minutes_of_pending() {
    for body in ["{}", r#"{"status":"unknown"}"#, r#"{"status":42}"#] {
        let (mind, seen) = client(move |_, _| (200, body.to_string()));
        assert!(mind.login_progress().is_err(), "Missing sign-in outcome must be an error");
        assert_eq!(seen.lock().unwrap().len(), 1, "the mind was asked");
    }
}

#[test]
fn device_code_requires_safe_page_and_nonempty_code() {
    for body in [
        r#"{"user_code":"","verification_uri":"https://github.com/login/device"}"#,
        r#"{"user_code":"ABCD","verification_uri":"file:///private/anything"}"#,
        r#"{"user_code":"ABCD","verification_uri":"/relative"}"#,
    ] {
        let (mind, seen) = client(move |_, _| (200, body.to_string()));
        assert!(mind.start_login().is_err(), "Invalid sign-in page must not open");
        assert_eq!(seen.lock().unwrap().len(), 1, "the mind was asked");
    }
}

#[test]
fn the_migration_gives_the_brainstem_its_hands_and_undo_takes_back_only_those() {
    let root = std::env::temp_dir().join(format!("or-hands-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let agents = root.join("brainstem/agents");
    std::fs::create_dir_all(&agents).unwrap();
    std::fs::write(agents.join("other_agent.py"), "x").unwrap();
    let p = openrappter::migrate::Paths { retired_agents: root.join("kernel/src/agents"), brainstem_agents: agents.clone(), backups: root.join("home/migrations") };
    let (id, _) = openrappter::migrate::apply(&p).unwrap();
    assert!(std::fs::read_to_string(agents.join("shelf_agent.py")).unwrap().contains("class ShelfAgent"));
    assert!(std::fs::read_to_string(agents.join("controller_shelf_agent.py")).unwrap().contains("class ControllerShelfAgent"));
    assert!(std::fs::read_to_string(agents.join("show_page_agent.py")).unwrap().contains("class ShowPageAgent"));
    openrappter::migrate::undo(&p, &id).unwrap();
    let left: Vec<_> = std::fs::read_dir(&agents).unwrap().flatten().map(|e| e.file_name()).collect();
    assert_eq!(left, vec![std::ffi::OsString::from("other_agent.py")]);
    let _ = std::fs::remove_dir_all(&root);
}

/// Only a question the person asks says that they sit here. A planned job goes to the same mind, and may touch nothing on the screen.
#[test]
fn a_planned_job_is_not_the_person_at_the_screen() {
    use openrappter::driver::MindLink;
    let k = FakeKernel::new();
    let link = openrappter::driver::Brainstems::new(vec![k.url()]);
    let here = || k.state.last_body.lock().unwrap().get("here").cloned();
    let _ = link.find();
    link.chat("water the garden", None, &[]).unwrap(); assert_eq!(here(), None);
    link.turn("press next page", None, &[]).unwrap(); assert_eq!(here(), Some(Value::Bool(true)));
    link.chat("water the garden", None, &[]).unwrap(); assert_eq!(here(), None);
    k.stop();
}
