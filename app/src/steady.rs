//! The screen stays still (ui-contract U1) and the health dot (U6).
//!
//! U1: while the person is looking at the card, a different card never replaces it by itself. A swap waits until the
//! person acts (a press, a typed ask, opening or closing the box); until then it is counted and the icon shows "+N".
//! U6: `bench/ready.sh` writes `~/.openrappter/ready.json`; a failed check marks the icon and names the failures.

use crate::creature::CreaturePresentation;
use crate::needs::Need;
use std::path::Path;
use std::time::{Duration, Instant, SystemTime};

/// How long after the person acted a swap still counts as theirs (the answer to a press arrives a moment later).
pub const ACTED_GRACE: Duration = Duration::from_secs(3);

/// Hold the card the person sees? `shown` is the card on screen, `next` the one that would replace it.
pub fn hold(visible: bool, asked_for_it: bool, acted_recently: bool, pinned: bool, shown: Option<&str>, next: Option<&str>) -> bool {
    if !visible || asked_for_it || acted_recently || shown == next { return false; }
    // A different card would take the place of one on screen, or of anything the person pinned.
    shown.is_some() || pinned
}

/// How long a pause may be before somebody with words in the box no longer counts as writing.
pub const WRITING: Duration = Duration::from_secs(20);

/// The longest a card waits for somebody who goes on writing: some are over after two minutes.
pub const WRITING_MOST: Duration = Duration::from_secs(60);

/// The words in the box and when they last changed. While they write, no card takes the place of the box; after a pause it
/// does, or half a sentence left behind would keep every question away.
#[derive(Default)]
pub struct Writing { words: String, at: Option<Instant>, held: Option<Instant> }
impl Writing {
    /// Are they writing now? Asked at every look, with the words that stand in the box.
    pub fn look(&mut self, words: &str, now: Instant) -> bool {
        if words != self.words { self.words = words.into(); self.at = Some(now); }
        !words.trim().is_empty() && self.at.is_some_and(|t| now.duration_since(t) < WRITING)
    }
    /// Does this card wait for them? Not what they asked to be reminded of, nor its own cards: those say why it cannot hear
    /// them or think, often in answer to what they just did.
    pub fn keeps_out(&mut self, words: &str, card: Option<&Need>, now: Instant) -> bool {
        let writing = self.look(words, now);
        if !writing || !card.is_some_and(|n| !n.reminds() && !n.id.starts_with("creature:")) { self.held = None; return false; }
        now.duration_since(*self.held.get_or_insert(now)) < WRITING_MOST
    }
}

/// The card a press or a "not now" is meant for: the one that was drawn, never the one that took its place meanwhile.
/// None when none was drawn, or when it is over: then the press does nothing. `now` is the card that would be drawn next.
pub fn meant(shown: Option<&Need>, now: Option<&Need>, waiting: &[String]) -> Option<Need> {
    shown.filter(|s| now.is_some_and(|n| n.id == s.id) || waiting.contains(&s.id)).cloned()
}

/// Nobody reads a card in less than this. The page of questions on the dashboard waits as long (waiting.ts).
pub const UNREAD: Duration = Duration::from_millis(500);

/// Is a press on this card too early to be meant for it? `came` is how long it has been on the screen. The one before it can
/// be over, or the window can come up, just as the person presses something else in that place.
pub fn unread(came: Option<Duration>) -> bool { came.is_some_and(|t| t < UNREAD) }

/// What `keep` did: nothing, the card on screen stayed in front of the one that would come, or its next step came.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kept { No, Stays, GoesOn }

/// The cards of one sign-in: finding the mind, asking, and its code.
fn step(id: &str) -> bool { matches!(id, "creature:mind" | "creature:sign-in" | "creature:signing-in" | "creature:tools") }

/// How many other questions wait behind the card on screen. The steps of a sign-in are one question.
pub fn more(shown: &Need, asking: &[String]) -> usize {
    let one = |id: &str| if step(id) { "creature:sign-in".to_string() } else { id.to_string() };
    asking.iter().map(|id| one(id)).filter(|id| *id != one(&shown.id)).collect::<std::collections::BTreeSet<_>>().len()
}

/// While the person looks at a card that still waits for them, no other card is drawn in its place, also not right after a
/// press on it. It goes into the view itself, so that it is drawn again when its words or its size changed.
/// A sign-in goes on where it began: after "Sign in" comes its code, or why it failed, and no "Allow" of another card.
pub fn keep(view: &mut CreaturePresentation, shown: Option<&Need>, looking: bool) -> Kept {
    let (Some(s), Some(next)) = (shown.filter(|_| looking), view.need.as_ref()) else { return Kept::No };
    if next.id == s.id { return Kept::No; }
    let waits = view.waiting.contains(&s.id);
    let (card, kept) = match view.own.as_ref() {
        Some(own) if own.id == s.id => (own.clone(), Kept::Stays),
        Some(own) if !waits && step(&s.id) && step(&own.id) => (own.clone(), Kept::GoesOn),
        _ if waits => (s.clone(), Kept::Stays),
        _ => return Kept::No,
    };
    view.line = card.title.clone(); view.need = Some(card);
    kept
}

/// The card that Escape or the X puts away. None while no card asks to be shown, as during a talk: then only the panel
/// closes, and the card that stood there comes back after it.
pub fn put_away(shown: Option<&Need>, now: Option<&Need>, waiting: &[String]) -> Option<Need> {
    now.and_then(|_| meant(shown, now, waiting))
}

/// The last `ready.sh` result: None when there is none or it is older than `stale`.
#[derive(Debug, Clone, PartialEq)]
pub struct Health { pub ok: bool, pub failed: Vec<String> }

pub fn health(home: &Path, stale: Duration) -> Option<Health> {
    let p = home.join("ready.json");
    let age = std::fs::metadata(&p).and_then(|m| m.modified()).ok().and_then(|t| SystemTime::now().duration_since(t).ok())?;
    if age > stale { return None; }
    let v: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&p).ok()?).ok()?;
    let failed = v.get("failed").and_then(|f| f.as_array()).map(|a| a.iter().filter_map(|s| s.as_str().map(String::from)).collect()).unwrap_or_default();
    Some(Health { ok: v.get("ok").and_then(|o| o.as_bool()).unwrap_or(false), failed })
}

/// The icon's mark: "⚠︎" when broken, then "+N" for held swaps or "•N" for what waits; nothing when all is well.
pub fn mark(health: Option<&Health>, held: usize, waiting: usize) -> String {
    let mut m = String::new();
    if health.map(|h| !h.ok).unwrap_or(false) { m.push_str("\u{26A0}\u{FE0E}"); }
    if held > 0 { m.push_str(&format!("+{held}")); } else if waiting > 0 { m.push_str(&format!("\u{2022}{waiting}")); }
    m
}

/// The controllers the app keeps running by itself (ui-contract: Decide and Ask live in the app, nowhere else),
/// with how often. Each run is quiet (no chat line) and its answer and time land in `controllers/kept.json`.
pub const KEPT: &[(&str, &str, u64)] = &[("decide", "tick", 120), ("ask", "tick", 300)];

/// Start the keeper: each controller runs, then waits its period, for as long as the app is up.
pub fn keep_controllers(root: std::path::PathBuf) {
    if std::env::var_os("OPENRAPPTER_NO_KEEP").is_some() { return; }
    for (name, action, every) in KEPT.iter().copied() {
        let root = root.clone();
        // One thread each, so a long run of one (shaping can take minutes) never holds up the other.
        std::thread::spawn(move || loop {
            let got = crate::builtins::run_quiet(&root, name, action, &serde_json::json!({}));
            note_kept(&root, name, got.as_ref());
            std::thread::sleep(Duration::from_secs(every));
        });
    }
}

/// Record one keeper run: when, and whether the controller answered ok.
pub fn note_kept(root: &Path, name: &str, got: Option<&serde_json::Value>) {
    let f = root.join("controllers").join("kept.json");
    let mut v: serde_json::Value = std::fs::read_to_string(&f).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_else(|| serde_json::json!({}));
    let at = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let ok = got.and_then(|g| g.get("ok")).and_then(|o| o.as_bool()).unwrap_or(false);
    v[name] = serde_json::json!({"at": at, "ok": ok, "said": got.cloned().unwrap_or(serde_json::Value::Null)});
    let tmp = f.with_extension("json.tmp");
    if std::fs::write(&tmp, serde_json::to_string_pretty(&v).unwrap_or_default()).is_ok() { let _ = std::fs::rename(&tmp, &f); }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_press_right_after_a_card_came_is_not_meant_for_it() {
        assert!(unread(Some(Duration::ZERO)) && unread(Some(Duration::from_millis(499))));
        assert!(!unread(Some(UNREAD)) && !unread(None));
    }
    #[test]
    fn who_writes_is_not_interrupted_and_who_left_is_asked() {
        let (mut w, t) = (Writing::default(), Instant::now());
        assert!(!w.look("", t) && !w.look("  ", t));
        assert!(w.look("half", t) && w.look("half", t + WRITING / 2));
        assert!(!w.look("half", t + WRITING), "a pause");
        assert!(w.look("half a", t + WRITING) && w.look("half a", t + WRITING + WRITING / 2), "they go on");
        assert!(!w.look("", t + WRITING), "sent");
        let card = |id: &str, source: &str| -> Need { serde_json::from_value(serde_json::json!({"id": id, "title": id, "opts": [], "source": source})).unwrap() };
        assert!(w.keeps_out("so", Some(&card("a", "doors")), t));
        assert!(!w.keeps_out("so", Some(&card("creature:permission-Microphone", "")), t), "its own");
        assert!(!w.keeps_out("so", None, t));
        assert!(!w.keeps_out("so", Some(&card("tea", crate::clock::REMINDS)), t), "they asked for it at its time");
        let mut last = true;
        for n in 0..=6 { last = w.keeps_out(&"o".repeat(n + 1), Some(&card("a", "doors")), t + Duration::from_secs(10 * n as u64)); if n < 6 { assert!(last, "{n}"); } }
        assert!(!last, "a minute at most, also when they go on");
    }
    #[test]
    fn the_questions_behind_a_card_are_counted_and_a_sign_in_is_one() {
        let card = |id: &str| -> Need { serde_json::from_value(serde_json::json!({"id": id, "title": id, "opts": []})).unwrap() };
        let asking = |ids: &[&str]| ids.iter().map(|i| i.to_string()).collect::<Vec<_>>();
        assert_eq!(more(&card("a"), &asking(&["a"])), 0);
        assert_eq!(more(&card("a"), &asking(&["b", "a", "c"])), 2);
        assert_eq!(more(&card("creature:signing-in"), &asking(&["creature:mind", "creature:signing-in"])), 0);
        assert_eq!(more(&card("a"), &asking(&["a", "creature:mind", "creature:signing-in"])), 1);
    }
    #[test]
    fn a_new_card_waits_while_one_is_on_screen() {
        assert!(hold(true, false, false, false, Some("a"), Some("b")));
        assert!(hold(true, false, false, false, Some("a"), None));
        assert!(!hold(true, false, true, false, Some("a"), Some("b")), "the person's press brings the next one");
        assert!(!hold(true, true, false, false, Some("a"), Some("b")), "asked for it");
        assert!(!hold(false, false, false, false, Some("a"), Some("b")), "nothing on screen");
        assert!(!hold(true, false, false, false, Some("a"), Some("a")), "same card updates in place");
    }

    #[test]
    fn a_card_that_still_waits_stays_and_one_that_is_over_does_not() {
        let n = |id: &str| Need::new(id, id, vec![]);
        let v = CreaturePresentation { waiting: vec!["a".into(), "b".into()], need: Some(n("b")), ..Default::default() };
        let keep_in = |v: &CreaturePresentation, shown: Option<Need>, looking| { let mut v = v.clone(); let k = keep(&mut v, shown.as_ref(), looking); (k, v.need.map(|n| n.id), v.line) };
        assert_eq!(keep_in(&v, Some(n("a")), true), (Kept::Stays, Some("a".into()), "a".into()));
        assert_eq!(keep_in(&v, Some(n("a")), false).0, Kept::No, "nobody looks, or they asked for the first in line");
        assert_eq!(keep_in(&v, Some(n("b")), true).0, Kept::No, "the same card updates in place");
        assert_eq!(keep_in(&v, None, true).0, Kept::No, "none on screen");
        let over = CreaturePresentation { waiting: vec!["b".into()], ..v.clone() };
        assert_eq!(keep_in(&over, Some(n("a")), true), (Kept::No, Some("b".into()), v.line.clone()), "answered: the next one may come");
        let talk = CreaturePresentation { need: None, ..v.clone() };
        assert_eq!(keep_in(&talk, Some(n("a")), true).0, Kept::No, "a talk takes the place of any card");
        // Only a sign-in goes on by itself; another card of the app does not jump the queue.
        let own = |id: &str| CreaturePresentation { own: Some(n(id)), waiting: vec!["b".into(), id.into()], ..v.clone() };
        assert_eq!(keep_in(&own("creature:signing-in"), Some(n("creature:sign-in")), true).0, Kept::GoesOn);
        assert_eq!(keep_in(&own("creature:startup"), Some(n("creature:signing-in")), true).0, Kept::No);
        assert_eq!(keep_in(&own("creature:mind"), Some(n("a")), true).0, Kept::No);
    }

    #[test]
    fn a_pinned_answer_is_not_replaced_by_a_card() {
        assert!(hold(true, false, false, true, None, Some("b")));
        assert!(!hold(true, false, false, false, None, Some("b")));
    }

    #[test]
    fn health_reads_and_goes_stale() {
        let d = std::env::temp_dir().join(format!("steady-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        assert_eq!(health(&d, Duration::from_secs(60)), None);
        std::fs::write(d.join("ready.json"), r#"{"ok":false,"failed":["GitHub sign-in"]}"#).unwrap();
        let h = health(&d, Duration::from_secs(60)).unwrap();
        assert_eq!(h, Health { ok: false, failed: vec!["GitHub sign-in".into()] });
        std::thread::sleep(Duration::from_millis(20));
        assert_eq!(health(&d, Duration::from_millis(5)), None);
        std::fs::remove_dir_all(&d).ok();
    }

    #[test]
    fn a_press_is_for_the_card_that_was_drawn() {
        let card = |id: &str| Need::new(id, id, vec![crate::needs::NeedOption::new("Allow")]);
        let (a, b, both) = (card("a"), card("b"), ["b".to_string(), "a".to_string()]);
        let id = |n: Option<Need>| n.map(|n| n.id);
        assert_eq!(id(meant(Some(&a), Some(&a), &both)).as_deref(), Some("a"));
        assert_eq!(id(meant(Some(&a), Some(&b), &both)).as_deref(), Some("a"), "b moved in front while a was on screen");
        assert_eq!(meant(Some(&a), Some(&b), &both[..1]), None, "a is over: b was not what the person pressed");
        assert_eq!(meant(None, Some(&b), &both), None, "nothing was drawn yet");
        // While it talks no card is due: a click elsewhere closes the panel, and a comes back afterwards.
        assert_eq!(put_away(Some(&a), None, &both), None);
        assert_eq!(id(put_away(Some(&a), Some(&b), &both)).as_deref(), Some("a"));
        // One of the app's own cards stands in no queue: while it is the one to show, the press is its.
        assert_eq!(id(meant(Some(&a), Some(&a), &[])).as_deref(), Some("a"));
    }

    #[test]
    fn mark_is_quiet_when_all_is_well() {
        let ok = Health { ok: true, failed: vec![] };
        let bad = Health { ok: false, failed: vec!["x".into()] };
        assert_eq!(mark(Some(&ok), 0, 0), "");
        assert_eq!(mark(None, 0, 2), "\u{2022}2");
        assert_eq!(mark(Some(&bad), 3, 2), "\u{26A0}\u{FE0E}+3");
    }
}
