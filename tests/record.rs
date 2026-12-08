use openrappter::needs::NeedAnswer;
use openrappter::record::*;
use std::path::PathBuf;

fn tmp(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("or-record-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap(); d
}

#[test]
fn iso_is_plain_utc() {
    assert_eq!(iso(0.0), "1970-01-01T00:00:00Z");
    assert_eq!(iso(1_764_892_800.0 + 3661.0), "2025-12-05T01:01:01Z");
    assert_eq!(iso(951_782_400.0), "2000-02-29T00:00:00Z");
    assert_eq!(at(1_764_892_800.0, -5 * 3600), "2025-12-04T19:00:00-05:00");
    assert_eq!(at(0.0, 19800), "1970-01-01T05:30:00+05:30");
    assert_eq!(parse_offset("-0500\n"), Some(-18000));
    assert_eq!(parse_offset("+0530"), Some(19800));
    assert_eq!(parse_offset("EST"), None);
}

#[test]
fn since_reads_days_hours_minutes() {
    assert_eq!(since_secs("7d"), Some(7.0 * 86400.0));
    assert_eq!(since_secs("24h"), Some(86400.0));
    assert_eq!(since_secs("30m"), Some(1800.0));
    assert_eq!(since_secs("2"), Some(2.0 * 86400.0));
    assert_eq!(since_secs("7y"), None);
    assert_eq!(since_secs(""), None);
}

#[test]
fn a_bad_line_is_skipped_and_counted_never_a_crash() {
    let good = serde_json::to_string(&Event::new("you", "card", "hi")).unwrap();
    let r = parse(&format!("{good}\nnot json\n{{\"half\": \n\n{good}\n"));
    assert_eq!(r.events.len(), 2);
    assert_eq!(r.skipped, 2);
    assert!(plain_all(&r).contains("2 lines could not be read"));
}

#[test]
fn appends_never_rewrites() {
    let h = tmp("append");
    let mut a = Event::new("openrappter", "job", "first"); a.time = "2026-12-05T10:00:00Z".into();
    let mut b = Event::new("Claude Code", "tidy", "second").undo("nightly:undo:/r.json").refs(&["/r.json".into()]);
    b.time = "2026-12-05T11:00:00Z".into();
    log_in(&h, &a).unwrap();
    let before = std::fs::read_to_string(h.join("record/2026-12-05.jsonl")).unwrap();
    log_in(&h, &b).unwrap();
    let after = std::fs::read_to_string(h.join("record/2026-12-05.jsonl")).unwrap();
    assert!(after.starts_with(&before));
    assert_eq!(after.lines().count(), 2);
    let r = read_from(&h, "2026-12-05");
    assert_eq!(r.events, vec![a, b]);
    assert!(read_from(&h, "2026-12-06").events.is_empty());
}

#[test]
fn days_go_in_their_own_files_and_read_in_order() {
    let h = tmp("days");
    for (t, w) in [("2026-12-04T09:00:00Z", "older"), ("2026-12-02T09:00:00Z", "oldest"), ("2026-12-05T09:00:00Z", "newest")] {
        let mut e = Event::new("you", "card", w); e.time = t.into(); log_in(&h, &e).unwrap();
    }
    let words: Vec<String> = read_from(&h, "2026-12-03").events.into_iter().map(|e| e.what).collect();
    assert_eq!(words, ["older", "newest"]);
}

#[test]
fn plain_words_name_who_files_and_undo() {
    let mut e = Event::new("Claude Code", "job", "Did the job").undo("jobs:undo:7").refs(&["/a.txt".into()]);
    e.time = "2026-12-05T14:03:09Z".into();
    assert_eq!(plain(&e), "2026-12-05 14:03  Claude Code  Did the job  [/a.txt]  (undo: openrappter --card jobs:undo:7)");
    assert!(plain_all(&Read::default()).contains("Nothing in the record"));
}

#[test]
fn exports_json_and_markdown() {
    let h = tmp("export");
    let mut e = Event::new("you", "card", "Said yes"); e.time = "2026-12-05T08:00:00Z".into();
    let r = Read { events: vec![e.clone()], skipped: 1 };
    export(&r, &h.join("x.json")).unwrap();
    let v: serde_json::Value = serde_json::from_slice(&std::fs::read(h.join("x.json")).unwrap()).unwrap();
    assert_eq!(v["format"], "openrappter-record/1");
    assert_eq!(v["skipped"], 1);
    let back: Event = serde_json::from_value(v["events"][0].clone()).unwrap();
    assert_eq!(back, e);
    export(&r, &h.join("x.md")).unwrap();
    let md = std::fs::read_to_string(h.join("x.md")).unwrap();
    assert!(md.starts_with("# The Record") && md.contains("Said yes"));
}

#[test]
fn answers_become_permission_or_card_events() {
    let a = NeedAnswer { id: "cc-s1-x".into(), label: "Allow".into(), action: None, answered: 0.0, by: None };
    let e = from_answer(&a, "Run git push?", "claude-code");
    assert_eq!((e.kind.as_str(), e.who.as_str(), e.time.as_str()), ("permission", "you", local(0.0).as_str()));
    assert!(e.what.contains("Run git push?") && e.what.contains("Allow"));
    let d = NeedAnswer { by: Some("default".into()), ..a };
    let e = from_answer(&d, "Tidy?", "openrappter-nightly");
    assert_eq!((e.kind.as_str(), e.who.as_str()), ("card", "openrappter"));
}

#[test]
fn sweep_takes_each_answer_once() {
    let h = tmp("sweep");
    let needs = h.join("needs"); std::fs::create_dir_all(&needs).unwrap();
    std::fs::write(needs.join("cc-s1-a.json"), r#"{"id":"cc-s1-a","title":"Edit main.rs?","source":"claude-code","opts":[]}"#).unwrap();
    std::fs::write(needs.join("cc-s1-a.answer.json"), r#"{"id":"cc-s1-a","label":"Allow","answered":1764892800.0}"#).unwrap();
    std::fs::write(needs.join("broken.answer.json"), "{oops").unwrap();
    assert_eq!(sweep_answers(&h), 1);
    assert_eq!(sweep_answers(&h), 0);
    let r = read_from(&h, "2025-12-04");
    assert_eq!(r.events.len(), 1);
    assert_eq!(r.events[0].kind, "permission");
}

#[test]
fn cli_only_answers_to_record() {
    let h = tmp("cli");
    assert_eq!(cli(&h, &["openrappter".into(), "--job".into(), "x".into()]), None);
    assert_eq!(cli(&h, &["openrappter".into(), "--record".into(), "--since".into(), "7y".into()]), Some(2));
    let out = h.join("all.json");
    assert_eq!(cli(&h, &["openrappter".into(), "--record".into(), "--since".into(), "7d".into(), "--export".into(), out.display().to_string()]), Some(0));
    assert!(out.exists());
}

#[test]
fn undo_is_one_command_either_way() {
    assert_eq!(undo_command("jobs:undo:7"), "openrappter --card jobs:undo:7");
    assert_eq!(undo_command("openrappter --tidy --undo copy-7997"), "openrappter --tidy --undo copy-7997");
}

#[test]
fn a_copy_with_its_own_home_keeps_its_own_record() {
    let d = std::env::temp_dir().join(format!("or-home-{}", std::process::id()));
    unsafe { std::env::set_var("OPENRAPPTER_HOME", &d); }
    assert_eq!(openrappter::record::default_home(), d);
    unsafe { std::env::remove_var("OPENRAPPTER_HOME"); }
    assert!(openrappter::record::default_home().ends_with(".openrappter"));
}

#[test]
fn csv_is_one_quoted_row_per_event_and_query_makes_a_table() {
    let home = std::env::temp_dir().join(format!("or-q-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&home);
    let mut e = Event::new("you", "tidy", "Switched off \"a, b\"");
    e.refs = vec!["x".into(), "y".into()];
    log_in(&home, &e).unwrap();
    let c = csv(&read_since(&home, 86400.0));
    let rows: Vec<&str> = c.lines().collect();
    assert_eq!(rows[0], "time,who,kind,what,undo,refs");
    assert_eq!(rows.len(), 2);
    assert!(rows[1].contains("\"Switched off \"\"a, b\"\"\"") && rows[1].ends_with("\"x; y\""));
    let said = query(&home, false);
    assert!(said.contains("1 rows"), "{said}");
    assert!(home.join("query").join("record.csv").exists());
}
