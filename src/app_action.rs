//! The app's own actions, asked for in words (ui-contract U8: one place). What the right-click menu holds also works
//! typed in the box or tapped on the Ask home; only these exact phrases count, so an ordinary question never quits
//! the app or flips a setting.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AppAction { Helpers, Record, QueryRecord, NameMe, FactBook, CheckInOn, CheckInOff, CardsPop, Summon, About, Quit, Chat, Tidy }

const PHRASES: &[(&str, AppAction)] = &[
    ("your helpers", AppAction::Helpers), ("my helpers", AppAction::Helpers), ("show my helpers", AppAction::Helpers),
    ("the record", AppAction::Record), ("show the record", AppAction::Record), ("open the record", AppAction::Record),
    ("query the record", AppAction::QueryRecord),
    ("name me", AppAction::NameMe), ("rename you", AppAction::NameMe),
    ("open what you remember about me", AppAction::FactBook), ("what i remember about you", AppAction::FactBook),
    ("turn on morning check-in", AppAction::CheckInOn), ("turn on the morning check-in", AppAction::CheckInOn),
    ("turn off morning check-in", AppAction::CheckInOff), ("turn off the morning check-in", AppAction::CheckInOff),
    ("let cards pop up again", AppAction::CardsPop),
    ("summon from rar", AppAction::Summon),
    ("about openrappter", AppAction::About), ("about you", AppAction::About),
    ("quit openrappter", AppAction::Quit),
    ("open the chat", AppAction::Chat), ("open chat", AppAction::Chat),
    ("open tidy up", AppAction::Tidy),
];

/// The action these words ask for: the whole line, any case, ignoring outer spaces, a trailing "." "!" "…" and "please".
pub fn app_action(text: &str) -> Option<AppAction> {
    let mut t = text.trim().to_lowercase();
    loop {
        let before = t.len();
        t = t.trim_end_matches(['.', '!', '?', '\u{2026}']).trim().to_string();
        if let Some(r) = t.strip_suffix(", please").or_else(|| t.strip_suffix(" please")) { t = r.trim().to_string(); }
        if let Some(r) = t.strip_prefix("please ") { t = r.trim().to_string(); }
        if t.len() == before { break; }
    }
    PHRASES.iter().find(|(p, _)| *p == t).map(|(_, a)| *a)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_phrases_any_case() {
        assert_eq!(app_action("Quit OpenRappter"), Some(AppAction::Quit));
        assert_eq!(app_action("  your helpers.  "), Some(AppAction::Helpers));
        assert_eq!(app_action("Name me…"), Some(AppAction::NameMe));
        assert_eq!(app_action("please turn off the morning check-in"), Some(AppAction::CheckInOff));
        assert_eq!(app_action("Summon from RAR, please"), Some(AppAction::Summon));
        assert_eq!(app_action("Open the chat"), Some(AppAction::Chat));
        assert_eq!(app_action("open Tidy up."), Some(AppAction::Tidy));
    }

    #[test]
    fn every_ask_home_chip_is_an_action() {
        // controllers/ask writes the chips as ("label", "words") pairs; the words must be ones the app knows.
        let ask = include_str!("../controllers/ask/ask_agent.py");
        let body = &ask[ask.find("def actions():").unwrap()..ask.find("PAGE = ").unwrap()];
        let pairs: Vec<&str> = body.split("\", \"").skip(1).map(|r| r.split('"').next().unwrap()).collect();
        assert!(pairs.len() >= 9, "{pairs:?}");
        for w in pairs { assert!(app_action(w).is_some(), "a chip the app does not know: {w}"); }
        for w in ["Turn on morning check-in", "Turn off morning check-in"] { assert!(body.contains(w) && app_action(w).is_some()); }
    }

    #[test]
    fn ordinary_questions_are_not_actions() {
        for t in ["What do you remember about me?", "how do I quit openrappter", "quit", "record", "what is the record for apples", "tidy up", "", "about"] {
            assert_eq!(app_action(t), None, "{t}");
        }
    }
}
