//! Changing the app for a newer one, and changing it back. The old app is set aside as `<name>.before-update.app` while
//! the new one moves in; `recover` puts it back if a crash left no app.
//!
//! A new app is on trial until it has shown that it works: it opened, and its own mind answered (`well`). The one that
//! put it in place waits for that (`watch`) and puts the old app back when it does not come. When nobody is left to
//! wait, the new app's own third start without having shown it does the same. (From Hatch, src/rollout.rs: a release is
//! only installed once the device's own mind has answered on it, and the exact old program is kept to go back to.)
//! The old app stays in `<home>/previous`, so the person can go back later too: `openrappter --update --back`.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

pub fn before_update(app: &Path) -> PathBuf { app.with_extension("before-update.app") }
fn trial_file(home: &Path) -> PathBuf { home.join("update-trial.json") }
fn read(home: &Path) -> Value { std::fs::read(trial_file(home)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null) }
fn write(home: &Path, v: &Value) { let _ = std::fs::create_dir_all(home); let _ = crate::kept::write_private(&trial_file(home), v.to_string().as_bytes()); }
/// Where the app from before the last update is kept.
pub fn previous(home: &Path, app: &Path) -> PathBuf { home.join("previous").join(app.file_name().unwrap_or_default()) }

/// Move a folder, also onto another disk.
fn put(from: &Path, to: &Path) -> Result<(), String> {
    if let Some(d) = to.parent() { std::fs::create_dir_all(d).map_err(|e| e.to_string())?; }
    if std::fs::rename(from, to).is_ok() { return Ok(()); }
    if let Err(e) = crate::synapse::copy_dir(from, to) { let _ = std::fs::remove_dir_all(to); return Err(e.to_string()); }
    // The copy is whole: what cannot be cleared away of the first is only in the way.
    let _ = std::fs::remove_dir_all(from);
    Ok(())
}
/// Held while an app is being changed, so that no other OpenRappter started meanwhile tidies up in the middle of it.
fn lock(app: &Path, wait: Duration) -> Result<crate::file_lock::FileLock, String> {
    crate::file_lock::FileLock::take(&app.with_extension("changing"), wait).map_err(|e| e.to_string())
}

/// True when it put the set-aside app back.
pub fn recover(app: &Path) -> bool {
    if !before_update(app).exists() { return false; }
    let Ok(_held) = lock(app, Duration::ZERO) else { return false };
    recover_held(app)
}
fn recover_held(app: &Path) -> bool {
    let old = before_update(app);
    if !old.exists() { return false; }
    if app.exists() { let _ = std::fs::remove_dir_all(&old); return false; }
    std::fs::rename(&old, app).is_ok()
}

/// Move `staged` into `app`'s place; on any failure the old app is back where it was.
pub fn swap_in(staged: &Path, app: &Path) -> Result<(), String> { exchange(staged, app, None) }

fn exchange(staged: &Path, app: &Path, keep: Option<&Path>) -> Result<(), String> {
    let _held = lock(app, Duration::from_secs(30))?;
    recover_held(app);
    if !staged.exists() { return Err("the new app is missing".into()); }
    let old = before_update(app);
    std::fs::rename(app, &old).map_err(|e| e.to_string())?;
    if let Err(e) = std::fs::rename(staged, app) { let _ = std::fs::rename(&old, app); return Err(e.to_string()); }
    if let Some(k) = keep {
        let _ = std::fs::remove_dir_all(k);
        // Nowhere to keep it means no way back: then the old one stays and the new one goes.
        if let Err(e) = put(&old, k) { if !old.exists() { return Err(e); } let _ = std::fs::remove_dir_all(app); let _ = std::fs::rename(&old, app); return Err(e); }
    }
    let _ = std::fs::remove_dir_all(&old);
    Ok(())
}

/// The program inside an app.
pub fn program(app: &Path) -> PathBuf { app.join("Contents").join("MacOS").join("openrappter") }

/// Take away what an update left half done, whatever it is: a single file in its place once stopped every later update.
pub fn clear(staged: &Path) { let _ = std::fs::remove_dir_all(staged); let _ = std::fs::remove_file(staged); }

/// Does the new app start at all? Asked before anything is moved.
fn starts(app: &Path) -> Result<(), String> {
    let end = Instant::now() + Duration::from_secs(20);
    let mut c = loop {
        match Command::new(program(app)).arg("--version").stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).spawn() {
            Ok(c) => break c,
            // It was written a moment ago, and a program that this one starts just then holds the file open for an instant.
            Err(e) if e.kind() == std::io::ErrorKind::ExecutableFileBusy && Instant::now() < end => std::thread::sleep(Duration::from_millis(20)),
            Err(_) => return Err("the new app does not start".into()),
        }
    };
    loop {
        match c.try_wait() { Ok(Some(s)) if s.success() => return Ok(()), Ok(Some(_)) | Err(_) => return Err("the new app does not start".into()), Ok(None) => {} }
        if Instant::now() > end { let _ = c.kill(); let _ = c.wait(); return Err("the new app does not start".into()); }
        std::thread::sleep(Duration::from_millis(50));
    }
}

/// Put the new app in place, on trial, and keep the old one.
pub fn try_new(home: &Path, staged: &Path, app: &Path, name: &str) -> Result<(), String> {
    starts(staged)?;
    exchange(staged, app, Some(&previous(home, app)))?;
    write(home, &json!({"app": app, "new": name, "state": "trying", "starts": 0}));
    Ok(())
}

/// The app is starting. True: it was on trial, failed to show that it works twice already, and the old one is back:
/// open that and leave.
pub fn starting(home: &Path, app: &Path) -> bool {
    let mut v = read(home);
    if v["state"] != "trying" || v["app"].as_str().map(Path::new) != Some(app) { return false; }
    let n = v["starts"].as_u64().unwrap_or(0) + 1;
    v["starts"] = n.into();
    write(home, &v);
    n > 2 && back(home, app, "it did not work after two starts").is_ok()
}

/// The new app works: it is open and its own mind answered.
pub fn well(home: &Path) {
    let mut v = read(home);
    if v["state"] == "trying" { v["state"] = "well".into(); write(home, &v); }
}
pub fn on_trial(home: &Path) -> bool { read(home)["state"] == "trying" }

/// Go back to the app from before the update. The one that is taken out is kept beside it, as the next one to go back to.
pub fn back(home: &Path, app: &Path, why: &str) -> Result<(), String> {
    let old = previous(home, app);
    if !program(&old).is_file() { return Err("there is no earlier app to go back to".into()); }
    let _held = lock(app, Duration::from_secs(30))?;
    let aside = before_update(app);
    let _ = std::fs::remove_dir_all(&aside);
    let had = app.exists();
    if had { std::fs::rename(app, &aside).map_err(|e| e.to_string())?; }
    if let Err(e) = put(&old, app) { if had { let _ = std::fs::remove_dir_all(app); let _ = std::fs::rename(&aside, app); } return Err(e); }
    if had { let _ = put(&aside, &old); }
    let v = read(home);
    write(home, &json!({"app": app, "new": v["new"], "state": "went back", "why": why}));
    Ok(())
}

/// Wait for the new app to show that it works, else put the old one back. `open` opens the app, `quit` ends one that is
/// open but does not answer. True: the new one stays.
pub fn watch(home: &Path, app: &Path, wait: Duration, open: impl Fn(&Path), quit: impl Fn(&Path)) -> bool {
    open(app);
    let end = Instant::now() + wait;
    while Instant::now() < end {
        if !on_trial(home) { return read(home)["state"] == "well"; }
        std::thread::sleep(Duration::from_millis(100));
    }
    quit(app);
    if back(home, app, "it did not open and answer").is_ok() { open(app); }
    false
}

/// The app a program at `exe` belongs to, seen through a set-aside copy: a program running from
/// `X.before-update.app` belongs to `X.app`.
pub fn app_of(exe: &Path) -> Option<PathBuf> {
    let app = exe.ancestors().find(|p| p.extension().map(|e| e == "app").unwrap_or(false))?;
    let name = app.file_name()?.to_string_lossy().to_string();
    Some(match name.strip_suffix(".before-update.app") { Some(base) => app.with_file_name(format!("{base}.app")), None => app.to_path_buf() })
}
