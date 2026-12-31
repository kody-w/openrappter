//! The app's own small settings, one file: `<home>/settings.json` (the Mac app keeps the same keys in its defaults:
//! creatureName, checkinOn, checkinDay, voiceDouble). A missing or unreadable file means every default.
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};

pub fn file(home: &Path) -> PathBuf { home.join("settings.json") }

pub fn read(home: &Path) -> Map<String, Value> {
    std::fs::read(file(home)).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).and_then(|v| v.as_object().cloned()).unwrap_or_default()
}

/// There, but not to be read: what somebody chose in it is not known.
pub fn unreadable(home: &Path) -> bool { std::fs::read(file(home)).is_ok_and(|b| !serde_json::from_slice::<Value>(&b).is_ok_and(|v| v.is_object())) }

pub fn get(home: &Path, key: &str) -> Option<Value> { read(home).get(key).cloned() }

/// Set one key (None takes it away). Written whole or not at all: a failed write says so and leaves no temp file;
/// a file that is there but unreadable is kept beside it as `settings.json.bad` before it is replaced.
pub fn set(home: &Path, key: &str, value: Option<Value>) -> std::io::Result<()> {
    let mut m = read(home);
    match value { Some(v) => { m.insert(key.into(), v); } None => { m.remove(key); } }
    std::fs::create_dir_all(home)?;
    let p = file(home);
    if let Ok(old) = std::fs::read(&p) {
        if !serde_json::from_slice::<Value>(&old).map(|v| v.is_object()).unwrap_or(false) { std::fs::write(p.with_extension("json.bad"), &old)?; }
    }
    let tmp = p.with_extension(format!("tmp-{}", std::process::id()));
    let body = serde_json::to_vec_pretty(&Value::Object(m)).map_err(std::io::Error::other)?;
    let r = std::fs::write(&tmp, body).and_then(|_| std::fs::rename(&tmp, &p));
    if r.is_err() { let _ = std::fs::remove_file(&tmp); }
    r
}
