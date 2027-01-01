//! Nobody could answer just now: the question is kept and answered by itself as soon as somebody can think again. "Ask me again in a while" gave the
//! person a job. It is a job like any other (play.rs): it waits for an AI, goes on after a restart and lies "for you" when it is done.
use std::path::Path;

const HEAD: &str = "A question that was asked when no AI could answer";
/// What is said instead of "ask me again".
pub const KEPT: &str = "I can't think right now, so I've kept your question. I'll answer it by myself as soon as I can. You don't have to ask again.";
/// The same, behind a sentence that says why ("You're offline.").
pub const TOO: &str = "I've kept your question and answer it by myself as soon as I can.";
/// More than this wait for nobody: then something else is wrong, and it isn't piled up.
const MOST: usize = 5;

fn words(asked: &str) -> String { asked.split_whitespace().collect::<Vec<_>>().join(" ") }
fn job(asked: &str, now: f64) -> String {
    format!("{}\n\n{HEAD}, at {}. Answer it now, short and plain, as if they had just asked. Only answer: change nothing, send nothing, start nothing. If it only made sense at that moment, say so in one line.", words(asked), crate::record::local(now))
}
fn waits(home: &Path, asked: &str) -> Option<String> {
    let first = words(asked);
    crate::play::all(home).into_iter().find(|p| p.live() && p.words.contains(HEAD) && p.words.lines().next() == Some(first.as_str())).map(|p| p.id)
}
/// A question, and nothing that is to be done: an hour later nobody expects their folder to be moved. Greetings and scraps are not kept either.
pub fn is_question(asked: &str) -> bool {
    let w = words(asked).to_lowercase(); let n = w.split(' ').count();
    if !(3..=80).contains(&n) || asked.trim().lines().count() > 6 { return false; }
    let first = w.trim_start_matches(|c: char| !c.is_alphanumeric()).split(|c: char| !c.is_alphanumeric()).next().unwrap_or("").to_string();
    let does = ["can you", "could you", "would you", "will you", "please"].iter().any(|b| w.starts_with(b));
    !does && (w.ends_with('?') || ["what", "whats", "who", "whos", "when", "where", "wheres", "which", "why", "how", "is", "are", "does", "do", "did", "was", "were", "explain"].contains(&first.as_str()))
}
/// Kept, or it was kept already. False: it isn't one to keep, or it could not be written down; then nothing is promised.
pub fn keep(home: &Path, asked: &str) -> bool {
    if !is_question(asked) { return false; }
    if waits(home, asked).is_some() { return true; }
    if crate::play::all(home).iter().filter(|p| p.live() && p.words.contains(HEAD)).count() >= MOST { return false; }
    crate::play::start(home, &job(asked, crate::jobs::now()), None).is_ok()
}
/// They asked it again meanwhile and have their answer: it doesn't come a second time.
pub fn answered(home: &Path, asked: &str) { if let Some(id) = waits(home, asked) { crate::play::stop(home, &id); } }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_question_is_kept_once_and_goes_when_it_is_answered() {
        let h = std::env::temp_dir().join(format!("orp-later-{}", std::process::id())); let _ = std::fs::remove_dir_all(&h); std::fs::create_dir_all(h.join("mind")).unwrap();
        for q in ["how tall is Mount Everest", "What does  a boiler service cost?", "is it safe to eat rice from yesterday"] { assert!(is_question(q), "{q}"); }
        for q in ["hi", "delete my downloads folder", "can you move the invoices to 2026?", "please book the table?", "write me a poem about rivers", "why?"] { assert!(!is_question(q) && !keep(&h, q), "{q}"); }
        assert!(keep(&h, "How tall is Mount Everest?") && keep(&h, "How tall is  Mount Everest?"));
        let all = crate::play::all(&h); assert_eq!(all.len(), 1, "once");
        assert!(crate::play::title(&all[0].words) == "How tall is Mount Everest?" && all[0].words.contains("change nothing"), "{}", all[0].words);
        answered(&h, "What day is it?"); assert!(waits(&h, "How tall is Mount Everest?").is_some());
        answered(&h, "How tall is Mount Everest?"); assert!(h.join("mind/plays").read_dir().unwrap().flatten().any(|f| f.file_name().to_string_lossy().contains("stop")), "it is told to stop");
        for n in 0..9 { keep(&h, &format!("How tall is hill number {n}?")); } assert!(crate::play::all(&h).len() <= MOST, "not piled up");
        let _ = std::fs::remove_dir_all(&h);
    }
}
