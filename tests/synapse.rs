use openrappter::synapse::*;

fn card(name: &str, port: Option<u16>, lane: Lane) -> Card {
    Card { name: name.into(), old_port: port, lane, world: Some("personal".into()), expires: None, ai: None, book: None, kernel: None, layer: None, python: None, env: Default::default(), repo: None, sha: None, grows: false }
}

#[test]
fn card_parses_and_rejects_bad_ones() {
    let c = parse_card(r#"{"name":"homeone","old_port":7351,"lane":"pinned","world":"personal","expires":"2027-01-01T00:00:00Z"}"#).unwrap();
    assert_eq!((c.name.as_str(), c.old_port, c.lane), ("homeone", Some(7351), Lane::Pinned));
    // older cards say owner_world; lane defaults to quick
    let c = parse_card(r#"{"name":"x","owner_world":"personal"}"#).unwrap();
    assert_eq!((c.lane, c.world.as_deref()), (Lane::Quick, Some("personal")));
    assert!(parse_card(r#"{"name":"../up"}"#).is_err());
    assert!(parse_card(r#"{"name":"x","lane":"slow"}"#).is_err());
    assert!(parse_card(r#"{"name":"x","expires":"soon"}"#).is_err());
}

#[test]
fn expiry_uses_utc() {
    assert_eq!(parse_utc("1970-01-02T00:00:00Z"), Some(86400));
    assert_eq!(parse_utc("2000-03-01"), Some(951868800));
    let mut c = card("x", None, Lane::Quick);
    c.expires = Some("2026-12-04T00:00:00Z".into());
    let t = parse_utc("2026-12-04T00:00:00Z").unwrap();
    assert!(is_expired(&c, t) && !is_expired(&c, t - 1));
    assert!(!is_expired(&card("y", None, Lane::Quick), u64::MAX));
}

#[test]
fn routes_map_old_ports_and_refuse_clashes() {
    let cards = vec![card("a", Some(7351), Lane::Quick), card("b", Some(7352), Lane::Pinned), card("c", None, Lane::Quick)];
    let r = build_routes(&cards, 7340, 7300..=7399).unwrap();
    assert_eq!(resolve_home(&r, 7351, None).as_deref(), Some("a"));
    assert_eq!(resolve_home(&r, 7351, Some("b")).as_deref(), Some("a")); // the port decides
    assert_eq!(resolve_home(&r, 7340, Some("c")).as_deref(), Some("c"));
    assert_eq!(resolve_home(&r, 7340, None), None);
    assert!(build_routes(&[card("a", Some(7351), Lane::Quick), card("b", Some(7351), Lane::Quick)], 7340, 7300..=7399).is_err());
    assert!(build_routes(&[card("a", Some(7071), Lane::Quick)], 7340, 7300..=7399).is_err());
    assert!(build_routes(&[card("a", Some(7340), Lane::Quick)], 7340, 7300..=7399).is_err());
}

#[test]
fn bundle_spare_counts_add_up() {
    let mut p = SpareCount::new(2);
    assert_eq!(p.to_start(), 2);
    p.started(2);
    assert_eq!(p.to_start(), 0);
    assert!(!p.take()); // nothing ready yet: the caller waits
    p.became_ready();
    p.became_ready();
    assert!(p.take());
    assert_eq!((p.ready, p.to_start(), p.live_taken()), (1, 1, 1));
    p.worker_exited();
    assert_eq!(p.live_taken(), 0);
    p.started(1);
    p.failed_to_start();
    assert_eq!(p.to_start(), 1); // a failed start is retried on the next top-up
}

#[test]
fn unload_check_allows_only_memory_writes() {
    let base: FileSet = [("soul.md".to_string(), 1), ("agents/a_agent.py".into(), 2), ("card.json".into(), 3)].into();
    let mut after = base.clone();
    after.insert("memory/shared_memories/memory.json".into(), 9);
    let r = unload_check(&base, &after);
    assert!(r.clean());
    assert_eq!(r.memory_writes, vec!["memory/shared_memories/memory.json"]);

    after.insert("agents/__pycache__/a.pyc".into(), 5);
    after.insert("soul.md".into(), 7);
    after.remove("card.json");
    let r = unload_check(&base, &after);
    assert!(!r.clean());
    assert_eq!(r.leaks, vec!["added: agents/__pycache__/a.pyc", "removed: card.json", "changed: soul.md"]);
}

#[test]
fn file_set_and_copy_dir_work_on_a_real_folder() {
    let d = std::env::temp_dir().join(format!("synapse-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(d.join("home/memory/x")).unwrap();
    std::fs::write(d.join("home/soul.md"), "hi").unwrap();
    std::fs::write(d.join("home/memory/x/m.json"), "{}").unwrap();
    let a = file_set(&d.join("home"));
    assert_eq!(a.keys().collect::<Vec<_>>(), vec!["memory/x/m.json", "soul.md"]);
    copy_dir(&d.join("home"), &d.join("copy")).unwrap();
    assert_eq!(file_set(&d.join("copy")), a);
    std::fs::remove_dir_all(&d).unwrap();
}

#[test]
fn http_request_is_read() {
    let raw = b"POST /chat HTTP/1.1\r\nHost: x\r\nContent-Length: 2\r\n\r\n{}";
    let (m, p, b) = read_request(&mut &raw[..]).unwrap();
    assert_eq!((m.as_str(), p.as_str(), b.as_slice()), ("POST", "/chat", &b"{}"[..]));
}

#[test]
fn a_home_can_answer_through_its_own_command() {
    let c = parse_card(r#"{"name":"homeone","old_port":7351,"ai":"copilot.cmd -s -p"}"#).unwrap();
    assert_eq!(c.ai.as_deref(), Some("copilot.cmd -s -p"));
    let p = std::path::Path::new("h");
    let job = job_for(&c, p, p, &serde_json::json!({"user_input": "hi"}));
    assert_eq!(job["ai"], "copilot.cmd -s -p");
    assert_eq!(job["body"]["user_input"], "hi");
    // no ai: the kernel's own way, and the job says nothing about it
    let plain = job_for(&card("x", None, Lane::Quick), p, p, &serde_json::json!({}));
    assert!(plain.get("ai").is_none());
    assert!(parse_card(r#"{"name":"x","ai":"  "}"#).is_err());
}

#[test]
fn a_home_can_name_its_own_kernel_layer_and_settings() {
    let c = parse_card(r#"{"name":"keeper","old_port":7150,"kernel":"/k/keeper","layer":"/k/keeper/layers.py",
        "env":{"BRAINSTEM_AI":"claude -p","CHAT_WATCH":"1"}}"#).unwrap();
    let p = Profile::of(&c, std::path::Path::new("/k/default"), None);
    assert_eq!(p.kernel, std::path::PathBuf::from("/k/keeper"));
    assert_eq!(p.layer.as_deref(), Some(std::path::Path::new("/k/keeper/layers.py")));
    assert_eq!(p.env.get("CHAT_WATCH").map(String::as_str), Some("1"));
    assert!(!p.is_default(std::path::Path::new("/k/default"), None));
}

#[test]
fn a_home_without_its_own_kernel_uses_the_shared_one_and_shares_the_spares() {
    let c = parse_card(r#"{"name":"plain","old_port":7130}"#).unwrap();
    let l = std::path::Path::new("/k/layer.py");
    let p = Profile::of(&c, std::path::Path::new("/k/default"), Some(l));
    assert_eq!(p.kernel, std::path::PathBuf::from("/k/default"));
    assert!(p.is_default(std::path::Path::new("/k/default"), Some(l)));
    // writing a plain card back adds no new fields
    let back = serde_json::to_string(&c).unwrap();
    assert!(!back.contains("kernel") && !back.contains("env"), "{back}");
}

#[test]
fn two_homes_with_the_same_kernel_and_settings_share_one_warm_parent() {
    let a = parse_card(r#"{"name":"a","kernel":"/k/x","env":{"M":"1"}}"#).unwrap();
    let b = parse_card(r#"{"name":"b","kernel":"/k/x","env":{"M":"1"}}"#).unwrap();
    let d = std::path::Path::new("/k/default");
    assert_eq!(Profile::of(&a, d, None), Profile::of(&b, d, None));
}

#[test]
fn a_user_guid_names_its_home() {
    use serde_json::json;
    assert_eq!(guid_home(&json!({"user_guid": "1F0E2D3C-4b5a-6978-8796-a5b4c3d2e1f0"})).as_deref(), Some("1f0e2d3c-4b5a-6978-8796-a5b4c3d2e1f0"));
    assert_eq!(guid_home(&json!({"user_guid": "c0p110t0-aaaa-bbbb-cccc-123456789abc"})), None, "the shared GUID picks no home");
    assert_eq!(guid_home(&json!({"user_guid": "../../etc"})), None);
    assert_eq!(guid_home(&json!({"user_input": "hi"})), None);
}
