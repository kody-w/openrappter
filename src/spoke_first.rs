//! How often it spoke first (deck card "How Often Does It Speak First?"). Interrupting as rarely as possible is half of what
//! OpenRappter is for, so each time something shows that nobody asked for is one line in the Record, on this computer only.
//! "How often did you interrupt me this week?" is answered from those lines, by nobody's guess (at_once.rs).
//! A reminder at its time was asked for: it is told apart, not counted.
use crate::record::{log_in, read_from, Event};
use std::path::Path;

/// The kind of these lines in the Record.
pub const KIND: &str = "unasked";
const ASKED: &str = "reminder shown";
const BEGAN: &str = "spoke-first-since";

/// Counting begins with the first start that can count. Before that day it doesn't claim to know.
pub fn begin(home: &Path) {
    let f = home.join(BEGAN);
    if !f.exists() { let _ = std::fs::create_dir_all(home); let _ = std::fs::write(f, &crate::record::local(crate::jobs::now())[..16]); }
}

/// Something shows by itself. `asked`: the person had asked for it to come (a reminder).
pub fn note(home: &Path, what: &str, asked: bool) {
    let title: String = what.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(80).collect();
    let _ = log_in(home, &Event::new("openrappter", if asked { ASKED } else { KIND }, &title));
}

/// How many days back a question about this goes: 1 for today, 7 for a week. None: it asks something else.
fn days(asked: &str) -> Option<i64> {
    let l = asked.trim().trim_end_matches(['.', '!', '?']).to_lowercase();
    if l.len() > 90 { return None; }
    let rest = ["how often did you ", "how often have you ", "how many times did you ", "how many times have you ", "wie oft hast du "].iter().find_map(|p| l.strip_prefix(p))?;
    let rest = ["interrupt me", "interrupted me", "speak first", "spoken first", "disturb me", "disturbed me", "mich gestört", "mich unterbrochen"].iter().find_map(|p| rest.strip_prefix(p))
        .or_else(|| ["mich heute gestört", "mich heute unterbrochen"].contains(&rest).then_some(" today"))
        .or_else(|| ["mich diese woche gestört", "mich diese woche unterbrochen"].contains(&rest).then_some(" this week"))?;
    match rest.trim() { "" | "this week" | "in the last week" | "in the last seven days" | "in the last 7 days" => Some(7), "today" => Some(1), _ => None }
}

/// The answer, from the Record alone. `now`: seconds; `zone`: this computer's offset.
pub fn answer_at(home: &Path, asked: &str, now: f64, zone: i64) -> Option<String> {
    let days = days(asked)?;
    let day = |ago: i64| crate::record::at(now - ago as f64 * 86400.0, zone)[..10].to_string();
    let from = day(days - 1);
    let events = read_from(home, &from).events;
    let shown: Vec<&Event> = events.iter().filter(|e| e.kind == KIND).collect();
    let reminders = events.iter().filter(|e| e.kind == ASKED).count();
    let span = if days == 1 { "today" } else { "in the last seven days" };
    let mut say = match shown.len() { 0 => format!("Not once {span}."), 1 => format!("Once {span}:"), n => format!("{n} times {span}:") };
    let when = |e: &Event| {
        let d = e.day().to_string();
        let name = if d == day(0) { "today".to_string() } else if d == day(1) { "yesterday".into() } else { crate::clock::spoken(&d).split(' ').next().unwrap_or("").to_string() };
        format!("{name} at {}", crate::clock::hour(e.time.get(11..16).unwrap_or("")))
    };
    for e in shown.iter().rev().take(5) { say += &format!("\n- {}: \"{}\"", when(e), e.what); }
    if shown.len() > 5 { say += &format!("\n- and {} before that", shown.len() - 5); }
    if reminders > 0 { say += &format!("\n\n{} you had asked for {} not counted.", if reminders == 1 { "One reminder".into() } else { format!("{reminders} reminders") }, if reminders == 1 { "is" } else { "are" }); }
    // Not a whole span yet: it says since when it counts.
    let since = std::fs::read_to_string(home.join(BEGAN)).unwrap_or_default();
    match since.get(..10) {
        Some(d) if d >= from.as_str() => say += &format!("\n\nI count since {} at {}.", crate::clock::spoken(d), since.get(11..16).unwrap_or("")),
        None => return Some("I haven't begun to count that here. I count from my next start on.".into()),
        _ => {}
    }
    Some(say)
}
pub fn answer(asked: &str) -> Option<String> {
    days(asked)?;
    answer_at(&crate::record::default_home(), asked, crate::jobs::now(), crate::record::offset())
}

#[cfg(test)]
mod tests {
    use super::*;
    /// The number is the one a hand count of the same lines gives.
    #[test]
    fn the_number_is_the_hand_count_of_the_week() {
        let h = std::env::temp_dir().join(format!("spoke-first-{}", std::process::id())); let _ = std::fs::remove_dir_all(&h);
        let ask = |q: &str| answer_at(&h, q, 1_798_200_000.0, 0);   // Friday, 25 December 2026, 12:00
        assert!(ask("how often did you interrupt me this week?").unwrap().contains("haven't begun"), "it doesn't claim a zero it never counted");
        std::fs::create_dir_all(h.join("record")).unwrap(); std::fs::write(h.join(BEGAN), "2026-12-01T08:00").unwrap();
        assert_eq!(ask("How often did you interrupt me this week?").unwrap(), "Not once in the last seven days.");
        let line = |day: &str, kind: &str, what: &str| {
            use std::io::Write;
            let mut f = std::fs::OpenOptions::new().create(true).append(true).open(h.join("record").join(format!("{day}.jsonl"))).unwrap();
            writeln!(f, "{}", serde_json::json!({"time": format!("{day}T09:30:00+00:00"), "who": "openrappter", "what": what, "kind": kind})).unwrap();
        };
        line("2026-12-18", KIND, "too long ago"); line("2026-12-19", KIND, "Six days ago"); line("2026-12-24", KIND, "The plan is ready");
        line("2026-12-24", "job", "something it did"); line("2026-12-25", ASKED, "Call the plumber"); line("2026-12-25", KIND, "3 skills kept");
        let a = ask("how many times did you interrupt me in the last week").unwrap();
        assert!(a.starts_with("3 times in the last seven days:") && a.contains("today at 09:30: \"3 skills kept\"") && a.contains("yesterday at 09:30") && a.contains("Saturday at 09:30: \"Six days ago\""), "{a}");
        assert!(a.contains("One reminder you had asked for is not counted.") && !a.contains("too long ago") && !a.contains("I count since"), "{a}");
        assert!(ask("How often did you interrupt me today?").unwrap().starts_with("Once today:"));
        std::fs::write(h.join(BEGAN), "2026-12-24T08:00").unwrap();
        assert!(ask("Wie oft hast du mich diese Woche gestört?").unwrap().contains("I count since"), "it says when it hasn't counted the whole week");
        for q in ["how often did you interrupt me while I was in Rome", "how often should I water a cactus", "don't interrupt me"] { assert!(ask(q).is_none(), "{q}"); }
        let _ = std::fs::remove_dir_all(&h);
    }
}
