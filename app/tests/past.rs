use openrappter::past::*;

#[test]
fn past_asks_are_read_oldest_first_and_back_forward_stop_at_the_ends() {
    let d = std::env::temp_dir().join(format!("past-{}", std::process::id())); std::fs::create_dir_all(&d).unwrap();
    let day = |n: &str, asks: &[(&str, &str)]| { let t: Vec<_> = asks.iter().flat_map(|(q, a)| vec![
        serde_json::json!({"role":"user","content":q,"timestamp":"2026-12-08T10:00:00Z"}), serde_json::json!({"role":"assistant","content":a,"timestamp":"2026-12-08T10:00:00Z"})]).collect();
        std::fs::write(d.join(n), serde_json::json!({"turns": t}).to_string()).unwrap(); };
    day("openrappter-2026-12-07.json", &[("first", "one")]);
    day("openrappter-2026-12-08.json", &[("second", "two"), ("third", "three")]);
    day("claude-code-2026-12-08.json", &[("not mine", "x")]);
    std::fs::write(d.join("openrappter-2026-12-09.json"), "broken").unwrap();
    let t = read(&d, 30);
    assert_eq!(t.iter().map(|x| x.asked.as_str()).collect::<Vec<_>>(), vec!["first", "second", "third"]);
    assert_eq!(t[2].said, "three");
    assert_eq!(read(&d, 2).len(), 2, "only the newest day files");
    assert_eq!((back(0), back(2), forward(2, 3), forward(0, 3)), (None, Some(1), None, Some(1)));
    assert_eq!(heading(0, 3, "2026-12-08T10:00:00Z"), "Ask 1 of 3, Dec 8");
}
