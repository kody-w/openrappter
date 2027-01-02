//! OpenRappter's gateway as the one mind (docs/one-product.md, step 3): what the person asks in the window goes to the
//! same assistant that answers in the terminal and on their other computers.
//!
//! So from version 5 on, unless `settings.json` says `"gateway": false`; before that only with `"gateway": true`. What is private never goes there: this program's own gate decides
//! that first, and such a question stays with the AI on this computer. So does what the gateway cannot take yet: a
//! picture of the window, files handed over, another raptr's home, and the long jobs.
use crate::mind::{MindClient, MindError};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// The setting that switches it on or off.
pub const SETTING: &str = "gateway";
/// The longest a question may take there.
const ANSWER: Duration = Duration::from_secs(600);
/// How long a gateway that was just started gets, and how long nobody tries again after it did not come.
const START: Duration = Duration::from_secs(40);
const REST: Duration = Duration::from_secs(60);
const AWAY: &str = "OpenRappter's gateway isn't running, and I couldn't start it. Ask me again in a minute: I'll try once more.";

/// What a talk of the window's is called there. A name of its own: the gateway goes on from a file of that name if there is
/// one, and the window's older ones may hold what was only said to the AI on this computer.
pub fn talk(id: &str) -> String { format!("window-{id}") }

/// The talks of one other dino (herd.rs, `talks`) are a folder of their own: never the gateway's.
pub fn on(home: &Path) -> bool {
    if home.parent().and_then(Path::file_name).is_some_and(|n| n == "talks") { return false; }
    if crate::settings::unreadable(home) { return false; } // It may say no in there.
    on_in(crate::settings::get(home, SETTING), env!("CARGO_PKG_VERSION"))
}
fn on_in(chosen: Option<Value>, ours: &str) -> bool { chosen.and_then(|v| v.as_bool()).unwrap_or_else(|| ours.split('.').next().and_then(|n| n.parse::<u32>().ok()) >= Some(5)) }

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
fn raptr(home: &Path) -> Option<PathBuf> { commands(home, if cfg!(windows) { &["raptr.cmd", "raptr.exe"] } else { &["raptr"] }).into_iter().next() }
/// The command from before 3.10, which had only the long name. This program stands under that name too (cli_link.rs): what
/// npm puts there is a script, and this is none.
fn old_command(home: &Path) -> bool {
    let script = |p: &PathBuf| { let mut two = [0u8; 2]; std::fs::File::open(p).and_then(|mut f| std::io::Read::read_exact(&mut f, &mut two)).is_ok() && &two == b"#!" };
    if cfg!(windows) { !commands(home, &["openrappter.cmd"]).is_empty() } else { commands(home, &["openrappter"]).iter().any(script) }
}
fn commands(home: &Path, names: &[&str]) -> Vec<PathBuf> { places(home).iter().flat_map(|d| names.iter().map(|n| d.join(n))).filter(|p| p.is_file()).collect() }
/// It is a script for Node.js, which lies in one of the same folders. An app opened by a click has neither on its path.
fn ask_raptr(home: &Path, raptr: &Path) -> Command {
    let mut c = Command::new(raptr);
    let path = std::env::var_os("PATH").unwrap_or_default();
    let all = raptr.parent().map(PathBuf::from).into_iter().chain(places(home)).chain(std::env::split_paths(&path));
    if let Ok(p) = std::env::join_paths(all) { c.env("PATH", p); }
    c
}
fn places(home: &Path) -> Vec<PathBuf> {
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
    dirs
}

/// Whether the gateway is the one mind here: switched on, and there. A computer that has none yet gets it off to the side,
/// and until then this program answers with its own mind. So it does beside a gateway from before the two were one: that
/// one is brought up to date the way its person chose (`update` in config.json), not from here.
pub fn in_use(home: &Path) -> bool {
    if !on(home) { return false; }
    let ours = env!("CARGO_PKG_VERSION");
    if let Some(v) = health(home) {
        let theirs = v["version"].as_str().unwrap_or("");
        let one = !before_one(theirs, ours);
        if one && behind(theirs, ours) { keep_pace(home, ours); }
        return one;
    }
    // One that sleeps is asked for its version before it is woken: an older one is not started, told or given anything.
    if let Some(r) = raptr(home) { return !before_one("4", ours) || version(home, &r).is_some_and(|v| !before_one(&v, ours)); }
    if !old_command(home) { bring_it(home); }
    false
}
/// What it says of itself, asked once for each file as it is, and again after a while when it could not say.
fn version(home: &Path, raptr: &Path) -> Option<String> {
    type Said = (PathBuf, Option<std::time::SystemTime>, Option<String>, Instant);
    static SAID: Mutex<Option<Said>> = Mutex::new(None);
    let real = raptr.canonicalize().unwrap_or_else(|_| raptr.into());
    let when = std::fs::metadata(&real).and_then(|m| m.modified()).ok();
    let mut said = SAID.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((p, w, v, at)) = &*said { if *p == real && *w == when && (v.is_some() || at.elapsed() < REST) { return v.clone(); } }
    let out = crate::procs::run_within(ask_raptr(home, raptr).arg("--version"), Duration::from_secs(20)).filter(|o| o.status.success());
    let v = out.and_then(|o| String::from_utf8_lossy(&o.stdout).lines().rev().map(|l| l.trim().trim_start_matches('v').to_string()).find(|l| l.starts_with(|c: char| c.is_ascii_digit()) && l.contains('.')));
    if v.is_none() { eprintln!("openrappter: {} does not say its version, so the gateway is not used", raptr.display()); }
    *said = Some((real, when, v.clone(), Instant::now()));
    v
}
/// From 5 on the gateway and this program carry one number.
fn before_one(theirs: &str, ours: &str) -> bool {
    let major = |v: &str| v.split('.').next().and_then(|n| n.parse::<u32>().ok());
    major(ours) >= Some(5) && major(theirs).is_some_and(|n| n < 5)
}

fn behind(theirs: &str, ours: &str) -> bool {
    let three = |v: &str| { let p: Vec<u32> = v.split('-').next().unwrap_or("").split('.').filter_map(|n| n.parse().ok()).collect(); (p.len() == 3).then_some(p) };
    matches!((three(theirs), three(ours)), (Some(t), Some(o)) if t < o)
}
/// The gateway this program brought follows it to its version: the person's yes was for OpenRappter, not for half of it. It
/// does so itself (`update`), which puts the old one back when anything is worse and does not try that release again. One
/// that the person installed is theirs to update, and who switched updates off keeps them off.
fn keep_pace(home: &Path, ours: &str) {
    static LAST: Mutex<Option<Instant>> = Mutex::new(None);
    if !for_real() || !brought(home) || updates_off(home) || declined(home, ours) { return; }
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    if last.is_some_and(|t| t.elapsed() < LONGEST) { return; }
    *last = Some(Instant::now());
    let (home, ours) = (home.to_path_buf(), ours.to_string());
    std::thread::spawn(move || {
        // Not into the middle of an answer: it comes when the gateway has had nothing to do for a while.
        let mut quiet = 0;
        for _ in 0..240 {
            std::thread::sleep(Duration::from_secs(15));
            quiet = if health(&home).is_some_and(|v| v["checks"]["busy"] == false) { quiet + 1 } else { 0 };
            if quiet >= 2 { if !updates_off(&home) && !declined(&home, &ours) { bring_along(&home, &ours); } return; } // Asked again: it was a while.
        }
    });
}
/// Whether this program brought it. Who closes the window while the installer runs leaves nobody to write that down when it is
/// done (`install`): then that it was begun counts, for one that lies in OpenRappter's own folder, where nobody else puts one.
fn brought(home: &Path) -> bool {
    let mind = home.join("mind");
    mind.join("gateway-brought").exists() || (mind.join("gateway-begun").exists() && raptr(home).is_some_and(|r| r.starts_with(home)))
}
fn bring_along(home: &Path, ours: &str) {
    let Some(raptr) = raptr(home) else { return };
    let log = std::fs::create_dir_all(home.join("logs")).and_then(|_| std::fs::File::create(home.join("logs").join("gateway-update.log")));
    let Ok((out, err)) = log.and_then(|f| Ok((f.try_clone()?, f))) else { return };
    let mut c = ask_raptr(home, &raptr);
    c.args(["update", "--to", ours]).env("OPENRAPPTER_HOME", home).env("OPENRAPPTER_PORT", port(home).to_string()).stdin(Stdio::null()).stdout(out).stderr(err);
    if let Ok(mut child) = crate::procs::own_group(&mut c).spawn() { let _ = child.wait(); }
}
/// "Not now" on the card for this release (update/package.ts) holds here too.
fn declined(home: &Path, ours: &str) -> bool {
    std::fs::read(home.join("update").join("state.json")).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .is_some_and(|v| v["declined"].as_array().is_some_and(|a| a.iter().any(|d| d == ours)))
}
fn updates_off(home: &Path) -> bool {
    std::fs::read(home.join("config.json")).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).is_some_and(|v| v["update"]["mode"] == "off")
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
/// An installer that an earlier start of this program began. Its number means nothing any more after an hour.
fn installing(pid: &Path) -> bool {
    std::fs::metadata(pid).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|t| t < Duration::from_secs(3600))
        && std::fs::read_to_string(pid).ok().and_then(|p| p.trim().parse().ok()).is_some_and(crate::file_lock::alive)
}
fn install(home: &Path) -> Result<(), String> {
    let say = |e: std::io::Error| e.to_string();
    let (dir, logs) = (home.join("mind"), home.join("logs"));
    std::fs::create_dir_all(&dir).and_then(|_| std::fs::create_dir_all(&logs)).map_err(say)?;
    // Another OpenRappter of the same home may be at it, or the installer of one that was closed meanwhile: it runs on.
    let pid = dir.join("gateway-install.pid");
    if installing(&pid) { return Ok(()); }
    let one = std::fs::OpenOptions::new().create(true).truncate(false).write(true).open(dir.join("gateway.lock")).map_err(say)?;
    if one.try_lock().is_err() { return Ok(()); }
    let script = dir.join(if cfg!(windows) { "install-gateway.ps1" } else { "install-gateway.sh" });
    std::fs::write(&script, INSTALLER).map_err(say)?;
    std::fs::write(dir.join("gateway-begun"), env!("CARGO_PKG_VERSION")).map_err(say)?;
    let mut c = if cfg!(windows) {
        let mut c = Command::new("powershell.exe");
        c.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"]).arg(&script).args(["-Method", "npm", "-NoPrompt", "-NoCopilot", "-NoOnboard"]);
        c
    } else {
        let mut c = Command::new("bash");
        c.arg(&script).args("--method npm --no-prompt --no-copilot --no-onboard --no-brainstem --no-gum".split(' '));
        c
    };
    if std::env::var_os("OPENRAPPTER_VERSION").is_none() { c.env("OPENRAPPTER_VERSION", env!("CARGO_PKG_VERSION")); }
    c.env("OPENRAPPTER_NO_BRAINSTEM", "1").env("OPENRAPPTER_ONLY_IF_MISSING", "1").env("OPENRAPPTER_HOME", home).env("TERM", "dumb");
    let out = crate::procs::run_known(&mut c, Duration::from_secs(1200), |p| { let _ = std::fs::write(&pid, p.to_string()); });
    let _ = std::fs::remove_file(&pid);
    let out = out.ok_or("it took too long")?;
    let said = [out.stdout, out.stderr].concat();
    let _ = std::fs::write(logs.join("gateway-install.log"), &said);
    let _ = std::fs::remove_file(&script);
    if !out.status.success() { return Err(format!("see {}", logs.join("gateway-install.log").display())); }
    // "✓ openrappter binary found at <place>/openrappter": that place may be on nobody's path yet.
    if let Some(at) = String::from_utf8_lossy(&said).lines().find_map(|l| l.split_once("openrappter binary found at ").map(|(_, p)| PathBuf::from(p.trim()))) {
        if let Some(d) = at.parent() { std::fs::write(dir.join("raptr-at"), d.display().to_string()).map_err(say)?; }
    }
    // Not one that lay there already.
    if String::from_utf8_lossy(&said).contains("npm install succeeded") { std::fs::write(dir.join("gateway-brought"), env!("CARGO_PKG_VERSION")).map_err(say)?; }
    let _ = std::fs::remove_file(dir.join("gateway-begun")); // Somebody was there to the end, and knows.
    if raptr(home).is_none() && !old_command(home) { return Err("it was installed, and I can't find it".into()); }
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
    let Ok(mut c) = ask_raptr(home, &raptr).args(["gateway", "start"]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn() else { return false };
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
    fn one_whose_installer_outlived_the_window_is_still_known_as_brought() {
        let home = std::env::temp_dir().join(format!("gateway-begun-{}", std::process::id()));
        let (mind, bin) = (home.join("mind"), home.join("node").join("bin"));
        std::fs::create_dir_all(&mind).and_then(|_| std::fs::create_dir_all(&bin)).unwrap();
        std::fs::write(bin.join(if cfg!(windows) { "raptr.cmd" } else { "raptr" }), "#!/bin/sh\n").unwrap();
        assert!(!brought(&home), "the person put it there");
        std::fs::write(mind.join("gateway-begun"), "5.0.0").unwrap();
        assert!(brought(&home));
        std::fs::remove_dir_all(&bin).unwrap();
        assert!(!brought(&home), "begun, and nothing came of it");
        std::fs::write(mind.join("gateway-brought"), "5.0.0").unwrap();
        assert!(brought(&home));
        let _ = std::fs::remove_dir_all(&home);
    }
    #[test]
    fn an_installer_that_still_runs_is_known_again() {
        let f = std::env::temp_dir().join(format!("gateway-pid-{}", std::process::id()));
        assert!(!installing(&f));
        for (said, runs) in [(std::process::id().to_string(), true), ("".into(), false), ("999999999".into(), false)] { std::fs::write(&f, &said).unwrap(); assert_eq!(installing(&f), runs, "{said}"); }
        std::fs::write(&f, std::process::id().to_string()).unwrap();
        std::fs::File::options().write(true).open(&f).unwrap().set_modified(std::time::SystemTime::now() - Duration::from_secs(4000)).unwrap();
        assert!(!installing(&f));
        let _ = std::fs::remove_file(&f);
    }
    #[cfg(unix)]
    #[test]
    fn an_older_raptr_is_known_before_it_is_woken_and_this_program_is_no_old_command() {
        use std::os::unix::fs::PermissionsExt;
        let home = std::env::temp_dir().join(format!("gateway-old-{}", std::process::id()));
        let bin = home.join("node/bin");
        std::fs::create_dir_all(&bin).unwrap();
        let put = |name: &str, text: &str| { let p = bin.join(name); let _ = std::fs::remove_file(&p); std::fs::write(&p, text).unwrap(); std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap(); p };
        assert_eq!(version(&home, &put("raptr", "#!/bin/sh\necho 3.9.1\n")).as_deref(), Some("3.9.1"));
        assert_eq!(version(&home, &put("raptr-5", "#!/bin/sh\necho 'something else'\necho v5.0.0\n")).as_deref(), Some("5.0.0"));
        assert_eq!(version(&home, &put("raptr-broken", "#!/bin/sh\nexit 1\n")), None);
        // Node.js beside it, and on no path of ours.
        put("only-here", "#!/bin/sh\necho 5.0.1\n");
        assert_eq!(version(&home, &put("raptr-node", "#!/usr/bin/env only-here\n")).as_deref(), Some("5.0.1"));
        assert!(!old_command(&home));
        std::os::unix::fs::symlink(std::env::current_exe().unwrap(), bin.join("openrappter")).unwrap();
        assert!(!old_command(&home));
        put("openrappter", "#!/usr/bin/env node\n");
        assert!(old_command(&home));
        let _ = std::fs::remove_dir_all(&home);
    }
    #[test]
    fn it_follows_to_a_newer_version_only() {
        for (theirs, ours, is) in [("5.0.0", "5.1.0", true), ("5.0.9", "5.0.10", true), ("5.1.0", "5.1.0", false), ("5.2.0", "5.1.0", false), ("", "5.1.0", false), ("5.0.0-rc.1", "5.0.0", false)] { assert_eq!(behind(theirs, ours), is, "{theirs} {ours}"); }
        let home = std::env::temp_dir().join(format!("gateway-off-{}", std::process::id()));
        std::fs::create_dir_all(&home).unwrap();
        assert!(!updates_off(&home));
        std::fs::write(home.join("config.json"), r#"{"update":{"mode":"off"}}"#).unwrap();
        assert!(updates_off(&home));
        std::fs::create_dir_all(home.join("update")).unwrap();
        std::fs::write(home.join("update/state.json"), r#"{"declined":["5.1.0"]}"#).unwrap();
        assert!(declined(&home, "5.1.0") && !declined(&home, "5.2.0"));
        let _ = std::fs::remove_dir_all(&home);
    }
    #[test]
    fn it_is_on_from_five_unless_somebody_chose() {
        for (chosen, ours, is) in [(None, "4.71.0", false), (None, "5.0.0", true), (None, "10.0.0", true), (Some(json!(false)), "5.0.0", false), (Some(json!(true)), "4.71.0", true)] { assert_eq!(on_in(chosen.clone(), ours), is, "{chosen:?} {ours}"); }
    }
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
        // It says its version, as the real one does.
        let its = home.join("node/bin").join(if cfg!(windows) { "raptr.cmd" } else { "raptr" });
        std::fs::write(&its, if cfg!(windows) { "@echo 5.0.0\r\n" } else { "#!/bin/sh\necho 5.0.0\n" }).unwrap();
        #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; std::fs::set_permissions(&its, std::fs::Permissions::from_mode(0o755)).unwrap(); }
        assert!(in_use(&home));
        let _ = std::fs::remove_dir_all(&home);
    }
}
