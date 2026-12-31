//! The screen stays still (ui-contract U1) and the health dot (U6).
//!
//! U1: while the person is looking at the card, a different card never replaces it by itself. A swap waits until the
//! person acts (a press, a typed ask, opening or closing the box); until then it is counted and the icon shows "+N".
//! U6: `bench/ready.sh` writes `~/.openrappter/ready.json`; a failed check marks the icon and names the failures.

use crate::creature::CreaturePresentation;
use crate::needs::Need;
use std::path::Path;
use std::time::{Duration, SystemTime};

/// How long after the person acted a swap still counts as theirs (the answer to a press arrives a moment later).
pub const ACTED_GRACE: Duration = Duration::from_secs(3);

/// Hold the card the person sees? `shown` is the card on screen, `next` the one that would replace it.
pub fn hold(visible: bool, asked_for_it: bool, acted_recently: bool, pinned: bool, shown: Option<&str>, next: Option<&str>) -> bool {
    if !visible || asked_for_it || acted_recently || shown == next { return false; }
    // A different card would take the place of one on screen, or of anything the person pinned.
    shown.is_some() || pinned
}

/// The card on screen still waits for the person, and another one would come in its place. It stays, also right after they
/// pressed something on it: what a press brings is that card's own next words, or the next card once it is over.
pub fn stands(shown: Option<&str>, now: &CreaturePresentation) -> bool {
    shown.is_some_and(|s| now.waiting.iter().any(|w| w == s) && now.need.as_ref().is_some_and(|n| n.id != s))
}

/// The card a press or a "not now" is meant for: the one that was drawn, never the one that took its place meanwhile.
/// None when none was drawn, or when it is over: then the press does nothing. `now` is the card that would be drawn next.
pub fn meant(shown: Option<&Need>, now: Option<&Need>, waiting: &[String]) -> Option<Need> {
    shown.filter(|s| now.is_some_and(|n| n.id == s.id) || waiting.contains(&s.id)).cloned()
}

/// A sign-in without its code helps nobody. While the person looks at the app's own card and its words change, it is drawn
/// again in its place; the card before it goes on waiting, so no "Allow" comes up where "Cancel sign-in" just was.
/// The same from one step of a sign-in to the next: after "Sign in" comes the sign-in.
pub fn renew(view: &mut CreaturePresentation, shown: Option<&Need>, looking: bool) {
    let sign_in = |n: &Need| matches!(n.id.as_str(), "creature:mind" | "creature:sign-in" | "creature:signing-in");
    let goes_on = shown.zip(view.own.as_ref()).is_some_and(|(s, o)| sign_in(s) && sign_in(o) && !view.waiting.contains(&s.id));
    if !looking || !(goes_on || outdated(shown, view.own.as_ref())) { return; }
    if let Some(own) = view.own.clone() { view.line = own.title.clone(); view.need = Some(own); }
}

/// The app's own card says something else now than when it was drawn.
fn outdated(shown: Option<&Need>, own: Option<&Need>) -> bool {
    let words = |n: &Need| (n.title.clone(), n.opts.iter().map(|o| (o.label.clone(), o.action.clone())).collect::<Vec<_>>());
    shown.zip(own).is_some_and(|(s, o)| s.id == o.id && words(s) != words(o))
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
    fn a_new_card_waits_while_one_is_on_screen() {
        assert!(hold(true, false, false, false, Some("a"), Some("b")));
        assert!(hold(true, false, false, false, Some("a"), None));
        assert!(!hold(true, false, true, false, Some("a"), Some("b")), "the person's press brings the next one");
        assert!(!hold(true, true, false, false, Some("a"), Some("b")), "asked for it");
        assert!(!hold(false, false, false, false, Some("a"), Some("b")), "nothing on screen");
        assert!(!hold(true, false, false, false, Some("a"), Some("a")), "same card updates in place");
    }

    #[test]
    fn a_card_that_still_waits_stands_and_one_that_is_over_does_not() {
        let mut v = CreaturePresentation { waiting: vec!["a".into(), "b".into()], need: Some(Need::new("b", "b", vec![])), ..Default::default() };
        assert!(stands(Some("a"), &v));
        assert!(!stands(Some("b"), &v), "the same card updates in place");
        assert!(!stands(None, &v), "none on screen");
        v.waiting.remove(0);
        assert!(!stands(Some("a"), &v), "answered: the next one may come");
        v.waiting.push("a".into()); v.need = None;
        assert!(!stands(Some("a"), &v), "a talk takes the place of any card");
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
