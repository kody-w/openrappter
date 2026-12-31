//! The Mac app's CheckInTests.swift, carried over.
use openrappter::checkin::*;

fn temp() -> std::path::PathBuf {
    let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    std::env::temp_dir().join(format!("checkin-{n}"))
}

#[test]
fn once_a_morning_and_off_means_off() {
    assert!(due(true, None, "2026-12-07", 9));
    assert!(!due(true, None, "2026-12-07", 8));
    assert!(!due(true, None, "2026-12-07", 14));
    assert!(!due(true, Some("2026-12-07"), "2026-12-07", 10));
    assert!(!due(false, None, "2026-12-07", 10));
}

#[test]
fn the_card_has_one_primary_and_a_stop() {
    let c = card("2026-12-07", 1.0, Some("Pip"));
    assert_eq!(c.opts.iter().filter(|o| o.rec == Some(true)).count(), 1);
    assert!(c.opts.iter().any(|o| o.action.as_deref() == Some(OFF))); assert!(c.title.contains("Pip"));
    assert!(!c.title.contains("AI"));
    assert_eq!(c.source.as_deref(), Some("checkin")); assert_eq!(c.id, "checkin-2026-12-07");
}

#[test]
fn off_until_the_owner_turns_it_on() {
    let h = temp();
    assert!(!on(&h)); turn_on(&h).unwrap(); assert!(on(&h)); turn_off(&h).unwrap(); assert!(!on(&h));
    assert!(!tick(&h), "off: no card");
}
