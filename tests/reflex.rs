use openrappter::reflex::{self, Rule, World};
use std::fs;

fn tmp(n: &str) -> std::path::PathBuf { let t = std::env::temp_dir().join(format!("reflex-{n}-{}", std::process::id())); let _ = fs::remove_dir_all(&t); fs::create_dir_all(&t).unwrap(); t }

#[test]
fn fires_once_on_new_files_and_not_on_first_look() {
    let r = reflex::starting_rules();
    let w = |n| World { files: vec![("Downloads".into(), n)], hour: 10, idle_minutes: 0 };
    let (said, seen) = reflex::fire(&r, &w(5), &[]);
    assert!(said.is_empty(), "first look only learns what is there");
    let (said, seen) = reflex::fire(&r, &w(8), &seen);
    assert_eq!(said, vec!["3 new files landed in Downloads.".to_string()]);
    let (said, _) = reflex::fire(&r, &w(8), &seen);
    assert!(said.is_empty(), "nothing new, nothing said");
}

#[test]
fn the_log_reaches_the_mind_once_and_is_kept() {
    let h = tmp("log");
    let w = |n| World { files: vec![("Downloads".into(), n)], hour: 10, idle_minutes: 0 };
    reflex::tick(&h, &w(1)); reflex::tick(&h, &w(4));
    let told = reflex::hand_to_mind(&h).expect("something to tell");
    assert!(told.contains("3 new files landed in Downloads."));
    assert!(reflex::hand_to_mind(&h).is_none(), "told once");
    assert!(fs::read_to_string(h.join("reflex-log.seen.jsonl")).unwrap().contains("3 new files"));
}

#[test]
fn the_mind_may_change_a_habit_within_limits_and_undo_works() {
    let h = tmp("mind");
    let (text, c) = reflex::take_from_mind(&h, "Sure.\nREFLEX {\"watch\": \"hour\", \"at\": \"17\", \"say\": \"Time to stretch.\"}");
    assert_eq!(text, "Sure."); assert!(c.unwrap().starts_with("New habit: Time to stretch."));
    assert!(reflex::load(&h).iter().any(|r: &Rule| r.at == "17" && r.by == "mind"));
    let (_, c) = reflex::take_from_mind(&h, "REFLEX {\"watch\": \"shell\", \"at\": \"rm -rf\", \"say\": \"x\"}");
    assert_eq!(c.unwrap(), "A habit change was not allowed; none changed.");
    let (_, c) = reflex::take_from_mind(&h, "REFLEX {\"watch\": \"new_files\", \"at\": \"../../etc\", \"say\": \"x\"}");
    assert_eq!(c.unwrap(), "A habit change was not allowed; none changed.");
    // Second change saves the first as the undo point; undo brings back the rules with only the 5pm habit.
    reflex::take_from_mind(&h, "REFLEX {\"watch\": \"hour\", \"at\": \"9\", \"say\": \"Morning.\"}");
    assert!(reflex::undo(&h));
    let r = reflex::load(&h); assert!(r.iter().any(|r| r.at == "17") && !r.iter().any(|r| r.at == "9"));
}

#[test]
fn hours_are_understood_however_the_mind_writes_them() {
    for (a, b) in [("17", Some("17")), ("17:00", Some("17")), ("5pm", Some("17")), ("5 PM", Some("17")), ("12am", Some("0")), ("25", None), ("noon", None)] {
        assert_eq!(reflex::hour_of(a).as_deref(), b, "{a}");
    }
    let h = tmp("hour");
    let (_, c) = reflex::take_from_mind(&h, "REFLEX {\"watch\": \"hour\", \"at\": \"17:00\", \"say\": \"Stretch.\"}");
    assert!(c.unwrap().starts_with("New habit"));
    let r = reflex::load(&h);
    let (said, seen) = reflex::fire(&r, &World { files: vec![("Downloads".into(), 0)], hour: 17, idle_minutes: 0 }, &[]);
    assert_eq!(said, vec!["Stretch.".to_string()]);
    let (said, _) = reflex::fire(&r, &World { files: vec![("Downloads".into(), 0)], hour: 17, idle_minutes: 0 }, &seen);
    assert!(said.is_empty(), "once per hour, not every minute");
}
