//! The app's own small settings, one file: `<home>/settings.json` (the Mac app keeps the same keys in its defaults:
//! creatureName, checkinOn, checkinDay, voiceDouble). A missing or unreadable file means every default.
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};

pub fn file(home: &Path) -> PathBuf { home.join("settings.json") }

pub fn read(home: &Path) -> Map<String, Value> {
    std::fs::read(file(home)).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).and_then(|v| v.as_object().cloned()).unwrap_or_default()
}

pub fn get(home: &Path, key: &str) -> Option<Value> { read(home).get(key).cloned() }

/// Set one key (None takes it away). Written whole or not at all.
pub fn set(home: &Path, key: &str, value: Option<Value>) {
    let mut m = read(home);
    match value { Some(v) => { m.insert(key.into(), v); } None => { m.remove(key); } }
    let _ = std::fs::create_dir_all(home);
    let p = file(home); let tmp = p.with_extension(format!("tmp-{}", std::process::id()));
    if std::fs::write(&tmp, serde_json::to_vec_pretty(&Value::Object(m)).unwrap_or_default()).is_ok() { let _ = std::fs::rename(&tmp, &p); }
}
