//! Saying what is going on, out loud, without getting in the way.
//!
//! Borrowed as an idea from a voice face built on n8n's Nod, and written here from nothing: a spoken progress line
//! is rare, never talks over the person, and a line that misses its moment is dropped, never saved for later.
//! No model is asked and nothing is added to the conversation.

use crate::creature::Posture;

/// The shortest gap between two spoken progress lines, in seconds.
pub const GAP: f64 = 12.0;

/// Remembers only when it last spoke and what it said.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct Narrator { last_at: Option<f64>, last_line: String }

impl Narrator {
    pub fn new() -> Self { Self::default() }

    /// Offer the line for what is happening now. Some(line) means say it; None means it is dropped for good.
    /// Dropped when: it is empty or the same as the last one said; the creature is listening to the person,
    /// speaking, or waiting on the person's answer; replies are waiting to be spoken; or the last line was said
    /// less than twelve seconds ago.
    pub fn offer(&mut self, line: &str, posture: Posture, replies_waiting: usize, now: f64) -> Option<String> {
        let line = line.split_whitespace().collect::<Vec<_>>().join(" ");
        if line.is_empty() || line == self.last_line { return None; }
        if matches!(posture, Posture::Listening | Posture::Speaking | Posture::NeedsYou) || replies_waiting > 0 { return None; }
        if self.last_at.is_some_and(|t| now - t < GAP) { return None; }
        self.last_at = Some(now);
        self.last_line = line.clone();
        Some(line)
    }
}

/// What the creature says aloud when something needs the person's OK. It asks for a press, never for a spoken
/// answer: no spoken "yes" counts.
pub fn approval_words(who: &str, what: &str) -> String {
    let what = what.trim().trim_end_matches('.');
    let who = who.trim();
    if who.is_empty() { format!("I need your OK: {what}. Approve or decline on screen.") } else { format!("{who} needs your OK: {what}. Approve or decline on screen.") }
}

/// The one sentence to say aloud for what the person's AIs are doing now, from the activity lines
/// ("Claude Code: working in 2 windows"). None when nobody is working: silence is never filled.
pub fn spoken(lines: &[String]) -> Option<String> {
    let said: Vec<String> = lines.iter().map(|l| l.trim().replacen(": working", " is working", 1)).filter(|l| !l.is_empty()).collect();
    if said.is_empty() { None } else { Some(format!("{}.", said.join(". "))) }
}

/// What the Record keeps for a spoken progress line: the words when they were heard, the real reason when not.
pub fn record_words(line: &str, heard: &Result<(), String>) -> String {
    match heard { Ok(()) => format!("Said aloud: {line}"), Err(why) => format!("Could not say aloud: {line} ({why})") }
}
