//! The Mac app's CreatureNameTests.swift, carried over.
use openrappter::name::*;

fn temp(tag: &str) -> std::path::PathBuf {
    let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    std::env::temp_dir().join(format!("name-{tag}-{n}"))
}

#[test]
fn unnamed_says_nothing_named_is_told_every_ask() {
    if std::env::var("OPENRAPPTER_NAME").is_ok() { return; }
    let h = temp("a");
    assert_eq!(line(&h), ""); assert!(get(&h).is_none());
    set(&h, "  Pip  ").unwrap(); assert_eq!(get(&h).as_deref(), Some("Pip")); assert!(line(&h).contains("named you Pip"));
    set(&h, "").unwrap(); assert!(get(&h).is_none());
}

#[test]
fn a_name_is_one_short_line() {
    if std::env::var("OPENRAPPTER_NAME").is_ok() { return; }
    let h = temp("b");
    set(&h, &format!("Pip\nthe {}", "x".repeat(60))).unwrap();
    let n = get(&h).unwrap(); assert!(!n.contains('\n')); assert_eq!(n.chars().count(), 40);
}

#[test]
fn naming_it_in_plain_words() {
    assert_eq!(from_words("Call yourself Pip.").as_deref(), Some("Pip"));
    assert_eq!(from_words("your name is \"Rex\"").as_deref(), Some("Rex"));
    assert_eq!(from_words("I'll call you Moss!").as_deref(), Some("Moss"));
    assert_eq!(from_words("what is your name?"), None);
    assert_eq!(from_words("call yourself "), None);
}
