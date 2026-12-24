//! The card recorder: while the person has it on, everything that happens on a card (what it showed, every tap,
//! every message between the card and its page, snapshots of the page, closes) is kept in memory, then saved as one
//! HTML file that replays it step by step (the raw JSON rides inside it), to hand over instead of screenshots. Off by default; nothing is kept while it is off.

use serde_json::{json, Value};
use std::sync::Mutex;

const MAX_EVENTS: usize = 30_000;
const MAX_EVENT: usize = 40_000;

struct Rec { started: f64, events: Vec<Value>, dropped: usize, last_card: u64, frames: usize, window: Option<f64> }
static REC: Mutex<Option<Rec>> = Mutex::new(None);

pub fn on() -> bool { REC.lock().map(|r| r.is_some()).unwrap_or(false) }

/// Development only (the owner turned it on with ~/.openrappter/dev-record): keep recording, but only the last
/// `secs` seconds; older events and pictures fall away as new ones arrive. Still only the card, never the screen.
pub fn start_rolling(secs: f64) {
    start();
    if let Ok(mut g) = REC.lock() { if let Some(r) = g.as_mut() { r.window = Some(secs); } }
}

fn prune(r: &mut Rec) {
    let Some(w) = r.window else { return };
    let cut = (crate::jobs::now() - r.started) - w;
    let before = r.events.len();
    r.events.retain(|e| e["t"].as_f64().unwrap_or(0.0) >= cut);
    if r.events.len() != before { r.frames = r.events.iter().filter(|e| e["kind"] == "frame").count(); }
}

/// Write what is kept so far as a replay file, and keep recording.
pub fn snapshot(path: &std::path::Path) -> bool {
    let Ok(mut g) = REC.lock() else { return false };
    let Some(r) = g.as_mut() else { return false };
    prune(r);
    let doc = json!({
        "format": "openrappter-card-trace/1", "version": env!("CARGO_PKG_VERSION"), "started": r.started,
        "seconds": ((crate::jobs::now() - r.started) * 10.0).round() / 10.0, "dropped": r.dropped,
        "rolling_seconds": r.window, "events": r.events,
    });
    drop(g);
    if let Some(d) = path.parent() { let _ = std::fs::create_dir_all(d); }
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, player(&doc)).is_ok() && std::fs::rename(&tmp, path).is_ok()
}

pub fn start() {
    if let Ok(mut r) = REC.lock() {
        if r.is_none() { *r = Some(Rec { started: crate::jobs::now(), events: vec![], dropped: 0, last_card: 0, frames: 0, window: None }); }
    }
    note("started", json!({}));
}

/// Keep one event. Large values are cut to a readable prefix so one page cannot fill the recording.
pub fn note(kind: &str, data: Value) {
    let Ok(mut g) = REC.lock() else { return };
    let Some(r) = g.as_mut() else { return };
    prune(r);
    if r.events.len() >= MAX_EVENTS { r.dropped += 1; return; }
    let s = data.to_string();
    let data = if s.len() > MAX_EVENT { json!({"cut": true, "bytes": s.len(), "start": s.chars().take(MAX_EVENT).collect::<String>()}) } else { data };
    r.events.push(json!({"t": ((crate::jobs::now() - r.started) * 1000.0).round() / 1000.0, "kind": kind, "data": data}));
}

const MAX_FRAMES: usize = 900;

/// A picture of the whole card window (JPEG), with where the web part sits in it. Kept whole, never cut.
pub fn frame(w: f64, h: f64, jpg: &[u8], web: Option<Value>) {
    let Ok(mut g) = REC.lock() else { return };
    let Some(r) = g.as_mut() else { return };
    prune(r);
    if r.frames >= MAX_FRAMES { r.dropped += 1; return; }
    r.frames += 1;
    let t = ((crate::jobs::now() - r.started) * 1000.0).round() / 1000.0;
    r.events.push(json!({"t": t, "kind": "frame", "data": {"w": w, "h": h, "web": web, "jpg": crate::ui_page::b64_encode(jpg)}}));
}

/// What the card showed, kept only when it changed since the last one.
pub fn card(spec: &Value) {
    use std::hash::{Hash, Hasher};
    let s = spec.to_string();
    let mut h = std::collections::hash_map::DefaultHasher::new();
    s.hash(&mut h);
    let k = h.finish();
    {
        let Ok(mut g) = REC.lock() else { return };
        let Some(r) = g.as_mut() else { return };
        if r.last_card == k { return; }
        r.last_card = k;
    }
    note("card", spec.clone());
}

/// Stop and write the recording into `dir`. Returns the file, or None when nothing was recording.
pub fn stop(dir: &std::path::Path) -> Option<std::path::PathBuf> {
    note("stopped", json!({}));
    let r = REC.lock().ok()?.take()?;
    let stamp = chrono_like(r.started);
    let doc = json!({
        "format": "openrappter-card-trace/1",
        "version": env!("CARGO_PKG_VERSION"),
        "started": r.started,
        "seconds": ((crate::jobs::now() - r.started) * 10.0).round() / 10.0,
        "dropped": r.dropped,
        "events": r.events,
    });
    let _ = std::fs::create_dir_all(dir);
    let path = dir.join(format!("openrappter-card-trace-{stamp}.html"));
    std::fs::write(&path, player(&doc)).ok()?;
    Some(path)
}

const PLAYER: &str = include_str!("../ui/replay.html");

/// One static page that plays the recording back step by step; the raw recording rides inside it as JSON.
pub fn player(doc: &Value) -> String {
    let data = doc.to_string().replace('<', "\\u003c").replace('>', "\\u003e").replace('&', "\\u0026");
    PLAYER.replace("/*__TRACE__*/{}", &data)
}

/// The recording inside a saved player page.
pub fn from_player(html: &str) -> Option<Value> {
    let start = html.find("id=\"trace\">")? + "id=\"trace\">".len();
    let end = start + html[start..].find("</script>")?;
    serde_json::from_str(&html[start..end]).ok()
}

/// Seconds since 1970 as a sortable name part (UTC), with no date library.
fn chrono_like(t: f64) -> String {
    let s = t as i64;
    let (days, rem) = (s.div_euclid(86400), s.rem_euclid(86400));
    let (y, m, d) = civil(days);
    format!("{y:04}{m:02}{d:02}-{:02}{:02}{:02}", rem / 3600, rem % 3600 / 60, rem % 60)
}

fn civil(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + if m <= 2 { 1 } else { 0 }, m, d)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn records_only_while_on_and_saves_one_file() {
        note("ignored", json!({}));
        assert!(!on());
        start();
        card(&json!([{"kind": "label", "text": "a"}]));
        card(&json!([{"kind": "label", "text": "a"}]));
        note("tap", json!({"label": "Pin"}));
        note("big", json!({"html": "x".repeat(MAX_EVENT + 10)}));
        let dir = std::env::temp_dir().join(format!("orp-trace-{}", std::process::id()));
        let path = stop(&dir).unwrap();
        assert!(!on());
        assert_eq!(path.extension().unwrap(), "html");
        let v = from_player(&std::fs::read_to_string(&path).unwrap()).unwrap();
        let kinds: Vec<&str> = v["events"].as_array().unwrap().iter().map(|e| e["kind"].as_str().unwrap()).collect();
        assert_eq!(kinds, ["started", "card", "tap", "big", "stopped"]);
        assert_eq!(v["events"][3]["data"]["cut"], true);
        assert!(stop(&dir).is_none());
        let _ = std::fs::remove_dir_all(dir);
        assert_eq!(chrono_like(0.0), "19700101-000000");
        assert_eq!(chrono_like(951_782_400.0 + 3661.0), "20000229-010101");

        // Rolling (development): only the last window is kept, and a snapshot leaves it recording.
        start_rolling(0.2);
        note("old", json!({}));
        std::thread::sleep(std::time::Duration::from_millis(400));
        note("new", json!({}));
        let snap = std::env::temp_dir().join(format!("orp-trace-roll-{}.html", std::process::id()));
        assert!(snapshot(&snap));
        assert!(on());
        let v = from_player(&std::fs::read_to_string(&snap).unwrap()).unwrap();
        let kinds: Vec<&str> = v["events"].as_array().unwrap().iter().map(|e| e["kind"].as_str().unwrap()).collect();
        assert_eq!(kinds, ["new"]);
        let _ = std::fs::remove_file(snap);
        let _ = REC.lock().unwrap().take();
    }
}
