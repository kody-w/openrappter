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

/// Never from a test or with a redirected home, unless a proof asks for it.
fn for_real() -> bool { crate::no_ui::allowed() || std::env::var_os("OPENRAPPTER_OWN_GATEWAY").is_some() }

/// The person's `raptr`: on the path, or where its installer puts it (an app opened by a click has a short path).
fn raptr(home: &Path) -> Option<PathBuf> { command(home, if cfg!(windows) { &["raptr.cmd", "raptr.exe"] } else { &["raptr"] }) }
fn command(home: &Path, names: &[&str]) -> Option<PathBuf> {
    let mut dirs = vec![home.join("node").join("bin")];
    // A trial home knows only its own, unless a proof asks for more.
    if for_real() {
        dirs.extend(std::env::var_os("PATH").iter().flat_map(std::env::split_paths));
        let user = std::env::home_dir().unwrap_or_default();
        dirs.extend([user.join(".local/bin"), user.join(".npm-global/bin"), "/opt/homebrew/bin".into(), "/usr/local/bin".into()]);
        dirs.extend(std::env::var_os("APPDATA").map(|a| PathBuf::from(a).join("npm")));
        // Where the installer said it is, when Node.js came from somewhere else.
        dirs.extend(std::fs::read_to_string(home.join("mind").join("raptr-at")).ok().map(|d| PathBuf::from(d.trim())));
    }
    dirs.iter().flat_map(|d| names.iter().map(|n| d.join(n))).find(|p| p.is_file())
}

/// Whether the gateway is the one mind here: switched on, and there. A computer that has none yet gets it off to the side,
/// and until then this program answers with its own mind. So it does beside a gateway from before the two were one: that
/// one is brought up to date the way its person chose (`update` in config.json), not from here.
pub fn in_use(home: &Path) -> bool {
    if !on(home) { return false; }
    if let Some(v) = health(home) { return !before_one(v["version"].as_str().unwrap_or(""), env!("CARGO_PKG_VERSION")); }
    if raptr(home).is_some() { return true; }
    // Before 3.10 the command had only its long name.
    if command(home, if cfg!(windows) { &["openrappter.cmd"] } else { &["openrappter"] }).is_none() { bring_it(home); }
    false
}
/// From 5 on the gateway and this program carry one number.
fn before_one(theirs: &str, ours: &str) -> bool {
    let major = |v: &str| v.split('.').next().and_then(|n| n.parse::<u32>().ok());
    major(ours) >= Some(5) && major(theirs).is_some_and(|n| n < 5)
}

/// Its installer comes with this program, so nothing is fetched to be run that was not signed with it.
const INSTALLER: &str = if cfg!(windows) { include_str!("../../install.ps1") } else { include_str!("../../install.sh") };
const LONGEST: Duration = Duration::from_secs(6 * 3600);

/// The same version as this program, beside the person's things (nothing of theirs is moved), with no question asked: they
/// chose OpenRappter already. One at a time, and after a failure it rests, longer each time.
fn bring_it(home: &Path) {
    static NEXT: Mutex<Option<(Option<Instant>, Duration)>> = Mutex::new(None);
    if !for_real() { return; }
    let rest = {
        let mut next = NEXT.lock().unwrap_or_else(|e| e.into_inner());
        let rest = match *next { None => Duration::from_secs(300), Some((None, _)) => return, Some((Some(t), rest)) if t.elapsed() < rest => return, Some((_, rest)) => (rest * 2).min(LONGEST) };
        *next = Some((None, rest));
        rest
    };
    let home = home.to_path_buf();
    std::thread::spawn(move || {
        if let Err(e) = install(&home) { eprintln!("openrappter: the gateway could not be installed ({e})"); }
        *NEXT.lock().unwrap_or_else(|e| e.into_inner()) = Some((Some(Instant::now()), rest));
    });
}
fn install(home: &Path) -> Result<(), String> {
    let say = |e: std::io::Error| e.to_string();
    let (dir, logs) = (home.join("mind"), home.join("logs"));
    std::fs::create_dir_all(&dir).and_then(|_| std::fs::create_dir_all(&logs)).map_err(say)?;
    // Another OpenRappter of the same home may be at it.
    let one = std::fs::OpenOptions::new().create(true).truncate(false).write(true).open(dir.join("gateway.lock")).map_err(say)?;
    if one.try_lock().is_err() { return Ok(()); }
    let script = dir.join(if cfg!(windows) { "install-gateway.ps1" } else { "install-gateway.sh" });
    std::fs::write(&script, INSTALLER).map_err(say)?;
    let mut c = if cfg!(windows) {
        let mut c = Command::new("powershell.exe");
        c.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"]).arg(&script).args(["-Method", "npm", "-NoPrompt", "-NoCopilot", "-NoOnboard"]);
        c
    } else {
        let mut c = Command::new("bash");
        c.arg(&script).args(["--method", "npm", "--no-prompt", "--no-copilot", "--no-onboard", "--no-brainstem", "--no-gum"]);
        c
    };
    if std::env::var_os("OPENRAPPTER_VERSION").is_none() { c.env("OPENRAPPTER_VERSION", env!("CARGO_PKG_VERSION")); }
    c.env("OPENRAPPTER_NO_BRAINSTEM", "1").env("OPENRAPPTER_HOME", home).env("TERM", "dumb");
    let out = crate::procs::run_within(&mut c, Duration::from_secs(1200)).ok_or("it took too long")?;
    let said = [out.stdout, out.stderr].concat();
    let _ = std::fs::write(logs.join("gateway-install.log"), &said);
    let _ = std::fs::remove_file(&script);
    if !out.status.success() { return Err(format!("see {}", logs.join("gateway-install.log").display())); }
    // "✓ openrappter binary found at <place>/openrappter": that place may be on nobody's path yet.
    if let Some(at) = String::from_utf8_lossy(&said).lines().find_map(|l| l.split_once("openrappter binary found at ").map(|(_, p)| PathBuf::from(p.trim()))) {
        if let Some(d) = at.parent() { std::fs::write(dir.join("raptr-at"), d.display().to_string()).map_err(say)?; }
    }
    if raptr(home).is_none() { return Err("it was installed, and I can't find it".into()); }
    Ok(())
}

/// Whether it answers, after starting it when it does not.
fn awake(home: &Path) -> bool {
    static TRIED: Mutex<Option<Instant>> = Mutex::new(None);
    if health(home).is_some() { return true; }
    let mut tried = TRIED.lock().unwrap_or_else(|e| e.into_inner());
    // Whoever waited here for the lock may find it running.
    if health(home).is_some() { return true; }
    if tried.is_some_and(|t| t.elapsed() < REST) || !for_real() { return false; }
    *tried = Some(Instant::now());
    let Some(raptr) = raptr(home) else { return false };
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

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn an_older_gateway_is_left_alone() {
        assert!(before_one("3.9.1", "5.0.0"));
        for (theirs, ours) in [("5.0.0", "5.0.0"), ("5.1.0", "5.0.0"), ("3.9.1", "4.71.0"), ("", "5.0.0")] { assert!(!before_one(theirs, ours), "{theirs} {ours}"); }
    }
    #[test]
    fn a_trial_home_gets_nothing_installed() {
        let home = std::env::temp_dir().join(format!("orp-own-gateway-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        std::fs::create_dir_all(&home).unwrap();
        std::fs::write(home.join("settings.json"), r#"{"gateway": true}"#).unwrap();
        assert!(!in_use(&home));
        std::thread::sleep(Duration::from_millis(200));
        assert!(!home.join("mind").exists());
        // Its own copy is found.
        std::fs::create_dir_all(home.join("node/bin")).unwrap();
        std::fs::write(home.join("node/bin").join(if cfg!(windows) { "raptr.cmd" } else { "raptr" }), "").unwrap();
        assert!(in_use(&home));
        let _ = std::fs::remove_dir_all(&home);
    }
}
