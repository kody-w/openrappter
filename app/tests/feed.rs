//! The first win: once its mind is ready, one "Feed me" card built from what is on this computer.
use openrappter::estate::Stem;
use openrappter::feed::*;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

fn scratch(tag: &str) -> PathBuf {
    let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
    let d = std::env::temp_dir().join(format!("feed-{tag}-{n}"));
    std::fs::create_dir_all(&d).unwrap();
    d
}
fn labels(n: &openrappter::needs::Need) -> Vec<String> { n.opts.iter().map(|o| o.label.clone()).collect() }

#[test]
fn the_card_offers_what_is_here_with_a_real_first_result_always() {
    let stem = Stem { port: 7071, folder: scratch("b"), abilities: 29, signed_in: true };
    let c = card(&[stem], &["Claude Code".into(), "GitHub Copilot CLI".into()], false);
    assert_eq!(labels(&c), vec!["Use my Brainstem (29 abilities)", "Let Claude Code and GitHub Copilot CLI take my jobs", "Try one now", "Not now"]);
    assert_eq!(c.opts[0].action.as_deref(), Some("estate:use:7071"));
    assert_eq!(c.opts[2].action.as_deref(), Some("ask:what fills my disk"));

    let more = card(&[], &["Claude Code".into()], true);
    assert_eq!(labels(&more), vec!["Find and organize all my agents", "Let Claude Code take my jobs", "Try one now", "Not now"]);
    assert_eq!((more.opts[0].action.as_deref(), more.opts[0].rec), (Some("ask:Find all my agents and skills and organize them"), Some(true)));

    let bare = card(&[], &[], true);
    assert_eq!(labels(&bare), vec!["Try one now", "Not now"]);
    assert!(bare.title.contains("what fills your disk"));
}

#[test]
fn it_is_offered_once_and_feed_me_brings_it_back() {
    let home = scratch("once");
    assert!(offer(&home, &[], &[]));
    assert!(!offer(&home, &[], &[]));
    for ask in ["feed me", "Feed me something!", "what can I feed you?"] { assert!(is_feed_ask(ask), "{ask}"); }
    assert!(!is_feed_ask("feed me a recipe for dinner"));
}

#[test]
fn helpers_get_the_jobs_skill_and_undo_takes_it_back() {
    let home = scratch("home"); let user = scratch("user");
    std::fs::create_dir_all(user.join(".claude")).unwrap();
    let said = apply(&home, &user, "feed:helpers:").unwrap();
    assert!(said.contains("take my OpenRappter jobs"), "{said}");
    assert!(JOBS_SKILL.contains("<<'EOF'"), "answers go on standard input");
    let given = user.join(".claude/skills/openrappter-jobs/SKILL.md");
    assert_eq!(std::fs::read_to_string(&given).unwrap(), JOBS_SKILL);
    assert_eq!(openrappter::skills::detect(&given), Some(openrappter::skills::Kind::Skill), "instructions only, never code");
    assert_eq!(openrappter::shelf::takes_over(JOBS_SKILL), None, "it never tells a tool to take over");
    assert!(openrappter::skills::list(&home).iter().all(|a| a.name != "openrappter-jobs"), "never on its own shelf");
    assert!(openrappter::skills::instructions(&home).is_empty(), "never handed back inside jobs");
    assert!(std::fs::read_dir(home.join("needs")).unwrap().flatten().any(|e| e.file_name().to_string_lossy().starts_with("feed-done-")), "the press shows its result");
    assert!(apply(&home, &user, "feed:helpers:").unwrap().contains("already have it"));
    assert_eq!(openrappter::shelf::take_back(&home, &user, "openrappter-jobs"), 1);
    assert!(!given.exists());
}

#[test]
fn the_helpers_named_are_the_ones_that_would_get_the_skill() {
    let user = scratch("readers");
    assert!(skill_readers(&user).is_empty());
    std::fs::create_dir_all(user.join(".claude")).unwrap();
    std::fs::create_dir_all(user.join(".copilot")).unwrap();
    assert_eq!(skill_readers(&user), vec!["Claude Code".to_string(), "GitHub Copilot CLI".to_string()]);
}
