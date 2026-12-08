//! A quote counts only if it is in the Record word for word.
use openrappter::quotes::*;
use openrappter::record::{log_in, Event};

fn temp(tag: &str) -> std::path::PathBuf { let p = std::env::temp_dir().join(format!("or-quotes-{tag}-{}", std::process::id())); let _ = std::fs::remove_dir_all(&p); std::fs::create_dir_all(&p).unwrap(); p }

#[test]
fn the_borrowed_matching_rules() {
    let src = norm("19:04  openrappter: Took back 15 given skill copies (all)\n19:19  Claude Code: Claude Code started a helper (Explore)\n19:30 you: I did not switch off the test Brainstem");
    assert_eq!(norm("Don’t  STOP—now!"), "dont stop now");
    assert_eq!(quoted("It says \"one two three\" and “four five six”, then \"\"."), vec!["one two three", "four five six"]);
    assert_eq!(wrong("Took back 15 given skill copies", &src), None);
    assert_eq!(wrong("took back 15 GIVEN skill copies (all).", &src), None, "case and punctuation do not matter");
    assert!(wrong("Took back 16 given skill copies", &src).unwrap().starts_with("not in the Record"));
    assert!(wrong("ook back 15 given", &src).is_some(), "whole words only");
    assert_eq!(wrong("Took back 15 ... skill copies", &src), None, "a cut quote is checked piece by piece, in order");
    assert!(wrong("skill copies ... Took back 15", &src).is_some(), "pieces out of order");
    assert_eq!(wrong("Took back ... x", &src).unwrap(), "a piece of a cut quote is too short to check");
    assert_eq!(wrong("I did ... switch off the test Brainstem", &src).unwrap(), "a cut drops a \"not\", which changes what was said");
}

#[test]
fn an_answer_that_misquotes_the_record_is_held_back() {
    let home = temp("held");
    log_in(&home, &Event::new("Claude Code", "helper", "Claude Code started a helper (Explore)")).unwrap();
    let good = "Your Record says \"Claude Code started a helper (Explore)\". Press \"Thanks\" when done.";
    let bad = "Your Record says \"Codex CLI deleted three of your files\".";
    // The mind did not read the Record during this ask: nothing is checked, quotes are ordinary speech.
    assert_eq!(checked(&home, bad, openrappter::jobs::now()), bad);
    let asked = openrappter::jobs::now() - 1.0;
    mark_told(&home);
    assert_eq!(checked(&home, good, asked), good, "a true quote and a button name pass");
    assert_eq!(checked(&home, bad, asked), REFUSED);
    assert!(record_lines(&home, 3600.0).contains("Held back an answer: 1 quoted line was not in the Record"));
    assert!(failing("It said \"started a helper\" I think", &record_lines(&home, 3600.0)).is_empty());
}
