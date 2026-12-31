//! Talking over it. While the creature says an answer the microphone listens too, and the person's words win: it stops at
//! once, hears them out, and answers that instead. The rule is RAPP Mirror's (src/lib/turn.ts): the person holds the
//! floor while they speak and while their words are still being understood, and it never starts talking over them.
//!
//! What the microphone hears may be the creature itself. The Mac takes its own sound out (native/Over.swift), and what is
//! left of it is told apart here: words it is saying right now are never the person's.
use std::collections::HashMap;
use std::time::{Duration, Instant};

/// The person has finished when nothing new was heard for this long. (Words come in bursts, up to a second apart.)
pub const PAUSE: Duration = Duration::from_millis(1400);
/// After only "hold on" the rest often follows a breath later. It is quiet already, so waiting costs nothing.
pub const BREATH: Duration = Duration::from_millis(3000);
/// A voice heard this short a time ago is still talking; words this much older than the voice's end are not all of them; and
/// this long at most is waited for either.
const STILL: Duration = Duration::from_millis(600);
const LAG: Duration = Duration::from_millis(500);
const LATE: Duration = Duration::from_secs(4);
/// These alone are enough to make it stop.
const STOPS: [&str; 13] = ["stop", "wait", "hold", "no", "hey", "quiet", "enough", "actually", "sorry", "pause", "shush", "hush", "cancel"];
/// And these, on their own, only ask for silence.
const ONLY_STOP: [&str; 20] = ["stop", "wait", "hold", "on", "no", "hey", "quiet", "enough", "ok", "okay", "please", "be", "pause", "shush", "hush", "talking", "that's", "thats", "a", "cancel"];

fn words(t: &str) -> Vec<String> {
    t.split_whitespace().map(|w| w.trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase().replace('’', "'")).filter(|w| !w.is_empty()).collect()
}

#[derive(Debug, PartialEq)]
pub enum Heard { Nothing, CutIn }

/// One answer being said, and what is heard meanwhile.
pub struct Floor { own: HashMap<String, usize>, heard: String, changed: Option<Instant>, theirs: bool }
impl Floor {
    pub fn saying(line: &str) -> Self { let mut own = HashMap::new(); for w in words(line) { *own.entry(w).or_default() += 1; } Self { own, heard: String::new(), changed: None, theirs: false } }

    /// Everything heard so far. `CutIn` once, the moment it is clear that somebody is talking over it.
    pub fn hear(&mut self, so_far: &str, now: Instant) -> Heard {
        if so_far.trim().is_empty() || so_far == self.heard { return Heard::Nothing; }
        (self.heard, self.changed) = (so_far.into(), Some(now));
        if self.theirs { return Heard::Nothing; }
        let all = words(so_far);
        let new = all.iter().filter(|w| !self.own.contains_key(*w)).count();
        // "Stop" may be in the answer too: heard more often than the answer has it, one of them is the person's.
        let stop = |s: &str| all.iter().filter(|w| *w == s).count() > self.own.get(s).copied().unwrap_or(0);
        if new >= 2 || STOPS.iter().any(|s| stop(s)) { self.theirs = true; return Heard::CutIn; }
        Heard::Nothing
    }
    /// The person has the floor.
    pub fn theirs(&self) -> bool { self.theirs }
    /// They have finished. `quiet`: how long no voice was heard, when that is known. The words come after the voice, on a busy
    /// computer long after it: while the voice sounds, or its last words are still to come, the person has not finished.
    pub fn over(&self, now: Instant, quiet: Option<Duration>) -> bool {
        let Some(t) = self.changed.filter(|_| self.theirs) else { return false };
        let (pause, since) = (if self.asked().is_some() { PAUSE } else { BREATH }, now.saturating_duration_since(t));
        if since < pause { return false; }
        // A room that is never quiet holds nobody up for long.
        if since >= pause + LATE { return true; }
        match quiet {
            None => true,
            Some(q) if q < STILL => false,
            // The voice went on after the last words that came: the rest of them is on its way.
            Some(q) if since > q + LAG => q >= pause + LAG * 2,
            Some(_) => true,
        }
    }
    /// What they asked, without the creature's own words before it. None: they only wanted it quiet.
    pub fn asked(&self) -> Option<String> {
        let all: Vec<&str> = self.heard.split_whitespace().collect();
        let own = |w: &str| words(w).iter().all(|w| self.own.contains_key(w));
        let from = all.iter().position(|w| !own(w)).unwrap_or(all.len());
        // Its own sound comes first and runs on: a stray word of the person's in the middle of it is not the start.
        let from = (from..all.len()).find(|&i| all[i..].iter().take(3).filter(|w| !own(w)).count() * 2 > all[i..].len().min(3)).unwrap_or(from);
        let said = all[from..].join(" ");
        (!words(&said).iter().all(|w| ONLY_STOP.contains(&w.as_str()))).then_some(said)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const LINE: &str = "Your week is quiet. On Tuesday you have the dentist, and on Friday the launch.";
    #[test]
    fn stop_is_heard_even_when_the_answer_says_it() {
        let (mut f, t) = (Floor::saying("The bus will stop at noon, no later."), Instant::now());
        assert_eq!(f.hear("The bus will stop at noon", t), Heard::Nothing);
        assert_eq!(f.hear("The bus will stop at noon stop", t), Heard::CutIn);
        assert_eq!(f.asked(), None, "it is only asked to be quiet");
    }
    #[test]
    fn its_own_voice_never_cuts_in() {
        let (mut f, t) = (Floor::saying(LINE), Instant::now());
        for s in ["Your", "Your week is", "Your week is quiet on Tuesday you have the dentist"] { assert_eq!(f.hear(s, t), Heard::Nothing); }
        assert!(!f.over(t + PAUSE * 4, None), "and nothing is asked");
    }
    #[test]
    fn talking_over_it_stops_it_once_and_the_words_are_the_next_question() {
        let (mut f, t) = (Floor::saying(LINE), Instant::now());
        assert_eq!(f.hear("Your week is quiet", t), Heard::Nothing);
        assert_eq!(f.hear("Your week is quiet what about", t), Heard::CutIn);
        assert_eq!(f.hear("Your week is quiet what about next month", t + Duration::from_millis(500)), Heard::Nothing, "it stops once");
        assert!(!f.over(t + Duration::from_millis(1700), None), "still talking a moment ago");
        assert!(f.over(t + Duration::from_millis(1900), None));
        assert_eq!(f.asked().as_deref(), Some("what about next month"));
    }
    #[test]
    fn it_waits_for_words_that_lag_behind_the_voice() {
        let (mut f, t, ms) = (Floor::saying(LINE), Instant::now(), Duration::from_millis);
        f.hear("Hold on. What about tomorrow", t);
        assert!(f.over(t + PAUSE, None), "by the words alone they would be done");
        assert!(!f.over(t + PAUSE, Some(ms(100))), "the voice still sounds");
        assert!(!f.over(t + ms(1900), Some(ms(1100))), "it sounded 0.8 s longer than the words go");
        f.hear("Hold on. What about tomorrow morning instead?", t + ms(2000));
        assert!(!f.over(t + ms(3000), Some(ms(2200))));
        assert!(f.over(t + ms(2000) + PAUSE, Some(ms(2700))) && f.asked().unwrap().ends_with("instead?"));
        assert!(f.over(t + ms(2000) + PAUSE + LATE, Some(ms(0))), "music goes on for ever");
        let mut g = Floor::saying(LINE);
        g.hear("What about tomorrow", t);
        assert!(g.over(t + PAUSE, Some(PAUSE)) && g.over(t + ms(3700), Some(ms(2900))), "words that never come are not waited for long");
    }
    #[test]
    fn stop_is_enough_and_asks_nothing() {
        for s in ["Stop.", "Wait", "okay, stop talking", "Hold on"] {
            let mut f = Floor::saying(LINE);
            assert_eq!(f.hear(s, Instant::now()), Heard::CutIn, "{s}");
            assert_eq!(f.asked(), None, "{s}");
            assert!(!f.over(Instant::now() + PAUSE, None), "the rest may follow a breath later");
            assert!(f.over(Instant::now() + BREATH, None));
        }
        let mut f = Floor::saying(LINE);
        f.hear("Hold on. What about tomorrow morning instead?", Instant::now());
        assert_eq!(f.asked().as_deref(), Some("Hold on. What about tomorrow morning instead?"));
    }
    #[test]
    fn one_odd_word_is_not_a_person() {
        let mut f = Floor::saying(LINE);
        assert_eq!(f.hear("Your weak is quiet", Instant::now()), Heard::Nothing, "it heard itself a little wrong");
    }
}
