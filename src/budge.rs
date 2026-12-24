//! Cutting in. What the person says or types while an answer is being worked on goes into that answer, as between two
//! people, instead of waiting for its end. Each turn of the window's talk has a folder while it lasts. The window lays
//! the new words in it (`say`), the worker takes them before its next AI call, and once more before it hands over
//! (synapse/worker.py). Words it could not take any more are asked right after, by the door (one_mind.rs).
use std::path::{Path, PathBuf};

const MOST: usize = 20_000;

fn folder(mind: &Path, home: &str) -> Option<PathBuf> { crate::synapse_swarm::plain_name(home).then(|| mind.join("synapse").join("budge").join(home)) }
/// Names that sort by when they were made, also within one tick of the clock.
pub(crate) fn next() -> String {
    static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_micros()).unwrap_or(0);
    format!("{t:020}-{:06}", N.fetch_add(1, std::sync::atomic::Ordering::SeqCst))
}

/// One turn that can be cut in on. Gone with the turn.
pub struct Turn(pub PathBuf);
impl Turn {
    pub fn new(mind: &Path, home: &str) -> Option<Turn> {
        let d = folder(mind, home)?.join(next());
        std::fs::create_dir_all(&d).ok()?;
        Some(Turn(d))
    }
    /// It is over: which words went into the answer, and which came too late. From here on nobody can add any.
    pub fn end(self) -> (Vec<String>, Vec<String>) {
        let over = self.0.with_extension("over");
        if std::fs::rename(&self.0, &over).is_err() { return (vec![], vec![]); }
        let (mut taken, mut late) = (vec![], vec![]);
        let mut all: Vec<PathBuf> = std::fs::read_dir(&over).into_iter().flatten().flatten().map(|e| e.path()).collect();
        all.sort();
        for f in all {
            let Ok(words) = std::fs::read_to_string(&f) else { continue };
            match f.extension().and_then(|e| e.to_str()) { Some("taken") => taken.push(words), Some("txt") => late.push(words), _ => {} }
        }
        let _ = std::fs::remove_dir_all(&over);
        (taken, late)
    }
}
impl Drop for Turn { fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); } }

/// Cut in on the turn under way in this home. False: there is none (any more), so the words are a question of their own.
pub fn say(mind: &Path, home: &str, words: &str) -> bool {
    let words = words.trim();
    if words.is_empty() || words.len() > MOST { return false; }
    let Some(d) = folder(mind, home) else { return false };
    let mut turns: Vec<PathBuf> = std::fs::read_dir(d).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir() && p.extension().is_none()).collect();
    turns.sort();
    turns.iter().rev().any(|t| {
        crate::kept::write_private(&t.join(format!("{}.txt", next())), words.as_bytes()).is_ok()   // whole or not at all
    })
}

/// What a crash left behind would swallow words: it goes at the start.
pub fn sweep(mind: &Path) { let _ = std::fs::remove_dir_all(mind.join("synapse").join("budge")); }
