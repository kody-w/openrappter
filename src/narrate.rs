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

/// Spoken replies wait in line. Nothing is said while the person is talking; one line at a time; a line whose
/// sound failed still moves the line on; and a dictation that overlaps the creature's own voice is dropped.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct Speaker { line: std::collections::VecDeque<String>, listening: bool, since: Option<f64>, said: Vec<(f64, f64)> }

impl Speaker {
    pub fn new() -> Self { Self::default() }
    pub fn push(&mut self, words: &str) { if !words.trim().is_empty() { self.line.push_back(words.to_string()); } }
    pub fn listening(&mut self, on: bool) { self.listening = on; }
    /// The person cut in: what was still in line is not said any more.
    pub fn clear(&mut self) { self.line.clear(); }
    pub fn waiting(&self) -> usize { self.line.len() }
    /// True while a line is being said.
    pub fn speaking(&self) -> bool { self.since.is_some() }
    /// The next line to say now, or None (listening, already speaking, or nothing waiting).
    pub fn next(&mut self, now: f64) -> Option<String> {
        if self.listening || self.since.is_some() { return None; }
        let w = self.line.pop_front()?;
        self.since = Some(now);
        Some(w)
    }
    /// The line is over, heard or not. The line always moves on.
    pub fn done(&mut self, _heard: bool, now: f64) {
        if let Some(t) = self.since.take() { self.said.push((t, now)); }
        if self.said.len() > 32 { self.said.remove(0); }
    }
    /// Keep a dictation only when none of it overlapped the creature's own voice.
    pub fn keep_dictation(&self, from: f64, to: f64, words: &str) -> Option<String> {
        let over = self.said.iter().any(|&(a, b)| from < b && to > a) || self.since.is_some_and(|a| to > a);
        if over || words.trim().is_empty() { None } else { Some(words.to_string()) }
    }
}

/// What the creature says aloud when something needs the person's OK. It asks for a press, never for a spoken
/// answer: no spoken "yes" counts.
pub fn approval_words(who: &str, what: &str) -> String {
    let what = what.trim().trim_end_matches('.');
    let who = who.trim();
    if who.is_empty() { format!("I need your OK: {what}. Approve or decline on screen.") } else { format!("{who} needs your OK: {what}. Approve or decline on screen.") }
}

/// The words to say aloud for a card that needs the person's OK ("Mail wants to send a text for you."), or None
/// for any other card. It asks for a press on screen; a spoken answer never counts.
pub fn card_words(need: &crate::needs::Need) -> Option<String> {
    if need.reminds() { return Some(need.title.clone()); }
    if need.source.as_deref() != Some("doors") { return None; }
    let (who, what) = need.title.split_once(" wants to ")?;
    Some(approval_words(who, what))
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
