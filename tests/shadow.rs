use openrappter::shadow::*;

#[test]
fn the_shadow_run_scores_offline_against_the_model_and_changes_nothing() {
    let h = std::env::temp_dir().join(format!("shadow-{}", std::process::id())); let c = h.join("chats"); std::fs::create_dir_all(&c).unwrap();
    std::fs::write(c.join("openrappter-2026-12-08.json"), serde_json::json!({"turns":[
        {"role":"user","content":"Who wrote the novel Moby Dick?","timestamp":"2026-12-08T10:00:00Z"},
        {"role":"assistant","content":"Herman Melville wrote Moby Dick.","timestamp":"2026-12-08T10:00:00Z"},
        {"role":"user","content":"What is the capital of Peru?","timestamp":"2026-12-08T11:00:00Z"},
        {"role":"assistant","content":"Lima is the capital of Peru.","timestamp":"2026-12-08T11:00:00Z"}]}).to_string()).unwrap();
    // A past answer that agrees with the model: a match.
    record(&h, "who wrote moby dick, the novel?", "Moby Dick was written by Herman Melville.");
    // Nothing offline for this: a miss.
    record(&h, "write me a poem about rivers", "Rivers run...");
    // The model's own fresh answer (just saved) is never copied back as the offline answer: a miss.
    record(&h, "what is the capital of peru", "Lima is the capital of Peru.");
    assert_eq!(score(&h, "2000-01-01"), (1, 3));
    assert!(!h.join("still-chat.json").exists(), "the shadow never touches the person's chat state");
    assert!(matched("saved app", "", "x") && !matched("nothing", "", "x"));
}

#[test]
fn about_three_in_ten_asks_are_sealed_and_it_never_changes() {
    let asks: Vec<String> = (0..1000).map(|i| format!("ask number {i}")).collect();
    let n = asks.iter().filter(|a| sealed(a)).count();
    assert!((230..370).contains(&n), "{n}");
    assert_eq!(sealed("Is my spreadsheet ok?"), sealed("  is my SPREADSHEET ok? "));
}
