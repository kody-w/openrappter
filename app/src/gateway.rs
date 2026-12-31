//! OpenRappter's gateway as the one mind (docs/one-product.md, step 3): what the person asks in the window goes to the
//! same assistant that answers in the terminal and on their other computers.
//!
//! Off until `settings.json` says `"gateway": true`. What is private never goes there: this program's own gate decides
//! that first, and such a question stays with the AI on this computer. So does what the gateway cannot take yet: a
//! picture of the window, files handed over, another raptr's home, and the long jobs.
use crate::mind::{MindClient, MindError};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// The setting that switches it on.
pub const SETTING: &str = "gateway";
/// The longest a question may take there.
const ANSWER: Duration = Duration::from_secs(600);
/// How long a gateway that was just started gets, and how long nobody tries again after it did not come.
const START: Duration = Duration::from_secs(40);
const REST: Duration = Duration::from_secs(60);
const AWAY: &str = "OpenRappter's gateway isn't running, and I couldn't start it. In a terminal: openrappter gateway start";

/// What a talk of the window's is called there. A name of its own: the gateway goes on from a file of that name if there is
/// one, and the window's older ones may hold what was only said to the AI on this computer.
pub fn talk(id: &str) -> String { format!("window-{id}") }

pub fn on(home: &Path) -> bool { crate::settings::get(home, SETTING) == Some(Value::Bool(true)) }

/// Where it answers: `gateway-run.json`, which a running gateway keeps in the shared home, else its usual port.
fn port(home: &Path) -> u16 {
    std::fs::read(home.join("gateway-run.json")).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .and_then(|v| v["port"].as_u64()).and_then(|p| u16::try_from(p).ok()).filter(|p| *p > 0).unwrap_or(crate::brainstem::GATEWAY_PORT)
}

fn client(home: &Path, wait: Duration) -> MindClient {
    let secret = std::env::var("OPENRAPPTER_TOKEN").ok().filter(|s| !s.is_empty() && !s.contains(['\r', '\n']));
    MindClient::with_timeout(&format!("http://127.0.0.1:{}", port(home)), wait).with_secret(secret)
}

fn get(home: &Path, path: &str, wait: Duration) -> Option<Value> {
    let (code, body) = client(home, wait).call("GET", path, None).ok()?;
    if code != 200 { return None; }
    serde_json::from_slice(&body).ok()
}
/// Something else may have that port: a gateway says so by its `checks`.
pub fn health(home: &Path) -> Option<Value> { get(home, "/health", Duration::from_secs(4)).filter(|v| v["checks"]["gateway"] == true) }

fn post(home: &Path, path: &str, body: &Value, wait: Duration) -> Result<(u16, Value), MindError> {
    let (code, data) = client(home, wait).call("POST", path, Some(body.to_string().as_bytes()))?;
    Ok((code, serde_json::from_slice(&data).unwrap_or_else(|_| json!({"error": "The gateway gave no answer."}))))
}

/// The person's `raptr`: on the path, or where its installer puts it (an app opened by a click has a short path).
fn raptr() -> Option<PathBuf> {
    let names: &[&str] = if cfg!(windows) { &["raptr.cmd", "raptr.exe"] } else { &["raptr"] };
    let user = std::env::home_dir().unwrap_or_default();
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
    dirs.extend([user.join(".local/bin"), "/opt/homebrew/bin".into(), "/usr/local/bin".into()]);
    dirs.iter().flat_map(|d| names.iter().map(|n| d.join(n))).find(|p| p.is_file())
}

/// Whether it answers, after starting it when it does not.
fn awake(home: &Path) -> bool {
    static TRIED: Mutex<Option<Instant>> = Mutex::new(None);
    if health(home).is_some() { return true; }
    let mut tried = TRIED.lock().unwrap_or_else(|e| e.into_inner());
    // Whoever waited here for the lock may find it running.
    if health(home).is_some() { return true; }
    if tried.is_some_and(|t| t.elapsed() < REST) || !crate::no_ui::allowed() { return false; }
    *tried = Some(Instant::now());
    let Some(raptr) = raptr() else { return false };
    let Ok(mut c) = Command::new(raptr).args(["gateway", "start"]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn() else { return false };
    let end = Instant::now() + START;
    while Instant::now() < end {
        if health(home).is_some() { *tried = None; let _ = c.try_wait(); return true; }
        std::thread::sleep(Duration::from_millis(300));
    }
    let _ = c.kill();
    let _ = c.wait();
    false
}

pub fn careful(home: &Path) -> bool { crate::settings::get(home, "privacy").as_ref().and_then(Value::as_str).is_some_and(|p| p != "normal") }

/// The question as the gateway may have it, or None when it has to stay here. `plain` judges the whole talk at once
/// (one_mind.rs): a question goes on from what was said before it, and an answer tells what was read for it.
pub fn may_go(home: &Path, ask: &Value, plain: impl Fn(&[Value]) -> Option<Vec<Value>>) -> Option<Value> {
    // Whoever chose to be more careful than usual keeps everything here until the gateway knows that setting too.
    if careful(home) { return None; }
    let mut talk = ask["conversation_history"].as_array().cloned().unwrap_or_default();
    talk.push(json!({"role": "user", "content": ask["user_input"]}));
    let mut goes = plain(&talk)?;
    let words = goes.pop()?["content"].take();
    let mut out = json!({"user_input": words, "conversation_history": goes});
    if let Some(s) = ask["session_id"].as_str().filter(|s| !s.is_empty()) { out["session_id"] = json!(self::talk(s)); }
    Some(out)
}

/// Ask it. `named`: what the asker calls this talk. `stop`: the sign that calls this question off (one_mind.rs).
pub fn chat(home: &Path, mut ask: Value, named: Option<&str>, stop: Option<&Path>) -> (u16, Value) {
    if !awake(home) { return (503, json!({"error": AWAY})); }
    let off = || stop.is_some_and(Path::exists);
    let called_off = || (499, json!({"error": "It was called off."}));
    if off() { return called_off(); }
    // A key of its own for each try: the door has already made sure that the same send is asked once.
    let key = format!("window-{}-{:?}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos()));
    ask["idempotency_key"] = json!(key);
    let said = std::thread::scope(|s| {
        let asking = s.spawn(|| post(home, "/chat", &ask, ANSWER));
        let mut told = false;
        while !asking.is_finished() {
            // Said again until it has heard it: the question itself may not be there yet.
            if !told && off() { told = post(home, "/chat/stop", &json!({"key": key}), Duration::from_secs(5)).is_ok_and(|(_, v)| v["stopped"] == true); }
            std::thread::sleep(Duration::from_millis(40));
        }
        asking.join()
    });
    // An answer that was already on its way is not shown to somebody who was told that it had stopped.
    if off() { return called_off(); }
    match said {
        Ok(Ok((code, mut v))) => {
            // The window looks for the spoken words inside the answer.
            if let Some(voice) = v.as_object_mut().and_then(|o| o.remove("voice_response")).and_then(|x| x.as_str().map(String::from)) {
                v["response"] = json!(format!("{}|||VOICE|||{voice}", v["response"].as_str().unwrap_or("")));
            }
            if let (Some(n), 200) = (named, code) { v["session_id"] = json!(n); }
            if code == 401 { v = json!({"error": "The gateway wants its password: set OPENRAPPTER_TOKEN for this app too."}); return (502, v); }
            (code, v)
        }
        _ => (502, json!({"error": "The gateway stopped answering. Ask me again."})),
    }
}

/// Signing in there: `/login` and `/login/poll`, in the same words as the door's own.
pub fn login(home: &Path, path: &str) -> Value {
    if !awake(home) { return json!({"error": AWAY}); }
    post(home, path, &json!({}), Duration::from_secs(30)).map(|(_, v)| v).unwrap_or_else(|_| json!({"error": "The gateway did not answer."}))
}
