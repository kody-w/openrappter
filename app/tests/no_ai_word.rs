//! Plain words on every screen: no "AI" in what a person reads on a card, a line or the record.
use openrappter::{doing, find, jobs, shelf};

fn plain(s: &str) -> bool { !s.split(|c: char| !c.is_alphanumeric()).any(|w| w == "AI" || w == "AIs") }

#[test]
fn cards_and_lines_say_helper_not_ai() {
    for s in [shelf::gave_words(0), shelf::gave_words(1), shelf::gave_words(3)] { assert!(plain(&s), "{s}"); }
    let one = doing::left_running_line(&[("grep".into(), 40000)]).unwrap();
    let two = doing::left_running_line(&[("grep".into(), 40000), ("sleep".into(), 90000)]).unwrap();
    assert!(plain(&one) && plain(&two), "{one} / {two}");
    let (found, _) = find::record_words(&[], &[]);
    assert!(plain(&found), "{found}");
    std::env::remove_var("OPENRAPPTER_WHO");
    assert!(plain(&jobs::outside_mind()));
    let home = std::env::temp_dir().join(format!("no-ai-{}", std::process::id()));
    shelf::offer_give(&home, 2);
    let cards: String = std::fs::read_dir(home.join("needs")).unwrap().flatten().map(|e| std::fs::read_to_string(e.path()).unwrap_or_default()).collect();
    assert!(cards.contains("kept") && plain(&cards), "{cards}");
    let _ = std::fs::remove_dir_all(home);
}
