use openrappter::activity::{ago, live, when};

#[test]
fn pulse_times_read_right() {
    assert_eq!(when("1970-01-01T00:00:00Z"), Some(0.0));
    assert_eq!(when("2026-12-07T11:19:28-0500"), when("2026-12-07T16:19:28Z"));
    assert_eq!(when("2026-12-07T16:19:28+00:00"), when("2026-12-07T16:19:28Z"));
    assert_eq!(when("2024-02-29T00:00:00Z"), Some(1709164800.0));
    assert_eq!(when("not a time"), None);
}

#[test]
fn only_recent_real_work_shows_newest_first_one_line_per_controller() {
    let now = when("2026-12-07T16:20:00Z").unwrap();
    let log = [
        r#"{"action":"seal","at":"2026-12-07T11:19:28-0500","controller":"digest","said":"1 sealed (1 changed) of 1 looked at"}"#,
        r#"{"action":"note","at":"2026-12-07T11:03:18-0500","controller":"OpenRappter","said":"Note kept for OpenRappter."}"#,
        r#"{"action":"hold","at":"2026-12-07T11:10:00-0500","controller":"digest","said":"older digest line"}"#,
        r#"{"action":"beat","at":"2026-12-07T11:19:50-0500","controller":"","said":"the pulse"}"#,
        r#"{"action":"seal","at":"2026-12-07T09:00:00-0500","controller":"Swallow","said":"too old"}"#,
        "not json",
    ].join("\n");
    assert_eq!(live(&log, now), vec!["Digest: 1 sealed (1 changed) of 1 looked at (just now)".to_string()], "16 minutes old is past the fifteen, the pulse itself is not work, older lines lose to newer");
    assert!(live("", now).is_empty());
    assert_eq!(ago(61.0), "1 minute ago");
}

#[test]
fn a_quiet_note_only_when_who_is_working_changes() {
    use openrappter::activity::{drop_note, note_words};
    let a = vec!["Digest: 1 sealed (just now)".to_string()];
    assert_eq!(note_words(&a, "").as_deref(), Some("Your controllers right now: Digest: 1 sealed (just now)."));
    assert_eq!(note_words(&[], ""), None);
    let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos() % 1_000_000_000;
    let home = std::env::temp_dir().join(format!("act-{n}")); let mut shown = String::new();
    assert!(drop_note(&home, &a, &mut shown, 1.0));
    assert!(!drop_note(&home, &["Digest: 2 sealed (1 minute ago)".to_string()], &mut shown, 2.0), "same controller, no new note");
    assert!(drop_note(&home, &["Pulse: noted (just now)".to_string(), a[0].clone()], &mut shown, 3.0));
    let notes = std::fs::read_dir(home.join("needs")).unwrap().flatten().filter(|e| !e.file_name().to_string_lossy().ends_with(".answer.json")).count();
    assert_eq!(notes, 2);
}
