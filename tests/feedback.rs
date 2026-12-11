use openrappter::feedback::*;
use serde_json::json;

fn temp() -> std::path::PathBuf {
    let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    std::env::temp_dir().join(format!("feedback-{n}"))
}

#[test]
fn off_by_default_keeps_nothing() {
    let h = temp();
    assert!(!on(&h));
    assert!(!add(&h, json!({"kind": "note", "text": "hi"})).unwrap());
    assert!(!file(&h).exists());
}

#[test]
fn on_keeps_notes_locally_and_caps_text() {
    let h = temp();
    set_on(&h, true).unwrap();
    assert!(add(&h, json!({"kind": "note", "text": "x".repeat(MAX_TEXT + 10)})).unwrap());
    let all = read_all(&h);
    assert_eq!(all.len(), 1);
    assert_eq!(all[0]["text"].as_str().unwrap().len(), MAX_TEXT);
    let _ = std::fs::remove_dir_all(&h);
}

#[test]
fn time_to_wow_per_pack() {
    let e = vec![
        json!({"mark": "start", "pack": "dev", "t": 100}), json!({"mark": "start", "pack": "dev", "t": 150}),
        json!({"mark": "wow", "pack": "dev", "t": 130}), json!({"mark": "wow", "pack": "dev", "t": 200}),
        json!({"mark": "wow", "pack": "company", "t": 50}),
    ];
    assert_eq!(time_to_wow(&e), vec![("dev".to_string(), 30)]);
}
