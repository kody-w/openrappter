//! What a chat is doing while its answer is awaited: read, typing, stopped to look at something, typing on. The worker writes
//! one word per change (synapse/worker.py), true to what happens: an AI is writing, or an ability is at work. The window
//! shows it as one sees another person type (ui/chat.html).
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// One chat's file, gone with the chat.
pub struct Pace(pub PathBuf);
impl Pace {
    pub fn new(mind: &Path, home: &str) -> Option<Pace> { let p = file(mind, home)?; std::fs::create_dir_all(p.parent()?).ok()?; Some(Pace(p)) }
}
impl Drop for Pace { fn drop(&mut self) { let _ = std::fs::remove_file(&self.0); } }

fn file(mind: &Path, home: &str) -> Option<PathBuf> { crate::synapse_swarm::plain_name(home).then(|| mind.join("synapse").join("pace").join(home)) }

/// Now: `reading`, `typing` or `looking`, and at what. None: nobody has taken it up yet, or it is over.
pub fn now(mind: &Path, home: &str) -> Option<(String, String)> {
    let t = std::fs::read_to_string(file(mind, home)?).ok()?;
    let (word, what) = t.trim().split_once(' ').unwrap_or((t.trim(), ""));
    ["reading", "typing", "looking"].contains(&word).then(|| (word.into(), what.split(", ").map(crate::herd::spaced).collect::<Vec<_>>().join(", ")))
}

/// Do the work, and tell the page of every change while it lasts. `id`: the page's request.
pub fn tell<T>(mind: &Path, home: &str, id: &str, say: &(dyn Fn(Value) + Sync), work: impl FnOnce() -> T) -> T {
    let over = std::sync::atomic::AtomicBool::new(false);
    struct End<'a>(&'a std::sync::atomic::AtomicBool);
    impl Drop for End<'_> { fn drop(&mut self) { self.0.store(true, std::sync::atomic::Ordering::SeqCst); } }
    std::thread::scope(|s| {
        s.spawn(|| {
            let mut told = None;
            while !over.load(std::sync::atomic::Ordering::SeqCst) {
                let is = now(mind, home);
                if is.is_some() && is != told { let (word, what) = is.clone().unwrap_or_default(); say(json!({"type": "pace", "id": id, "is": word, "at": what})); told = is; }
                std::thread::sleep(Duration::from_millis(60));
            }
        });
        let _end = End(&over);
        work()
    })
}
