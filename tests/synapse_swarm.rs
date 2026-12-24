use openrappter::synapse::*;
use openrappter::synapse_swarm::*;
use serde_json::json;
use std::time::{Duration, Instant};

#[test]
fn addresses_split_on_the_machine() {
    assert_eq!(split_address("pc/homeone"), (Some("pc"), "homeone"));
    assert_eq!(split_address("homeone"), (None, "homeone"));
}

#[test]
fn team_needs_homes_and_a_question() {
    let (h, a) = parse_team(&json!({"homes": ["a", "b"], "ask": " hi "})).unwrap();
    assert_eq!((h.len(), a.as_str()), (2, "hi"));
    assert!(parse_team(&json!({"homes": [], "ask": "hi"})).is_err());
    assert!(parse_team(&json!({"homes": ["a", "a"], "ask": "hi"})).is_err());
    assert!(parse_team(&json!({"homes": ["a"], "ask": "  "})).is_err());
    assert!(parse_team(&json!({"homes": [1], "ask": "hi"})).is_err());
    let many: Vec<String> = (0..=MAX_TEAM).map(|i| format!("h{i}")).collect();
    assert!(parse_team(&json!({"homes": many, "ask": "hi"})).is_err());
}

#[test]
fn votes_and_majority() {
    assert_eq!(vote_of("Yes, because it is."), "yes");
    assert_eq!(vote_of("  **No** thanks"), "no");
    assert_eq!(vote_of(""), "");
    let v = |s: &[&str]| s.iter().map(|x| x.to_string()).collect::<Vec<_>>();
    assert_eq!(majority(&v(&["yes", "yes", "no"]), 3).as_deref(), Some("yes"));
    assert_eq!(majority(&v(&["yes", "no"]), 2), None); // a tie is not a majority
    assert_eq!(majority(&v(&["yes", "yes", "", ""]), 4), None); // failed answers count against
    assert_eq!(majority(&v(&["4", "4", "4", "5", "3"]), 5).as_deref(), Some("4"));
}

#[test]
fn judge_sees_every_answer() {
    let p = judge_prompt("2+2?", &[("a".into(), "4".into()), ("b".into(), "five".into())]);
    assert!(p.contains("2+2?") && p.contains("1. (a) 4") && p.contains("2. (b) five"));
}

#[test]
fn similarity_and_drift() {
    assert_eq!(similarity("Hi there", "hi THERE!"), 1.0);
    assert_eq!(similarity("a b", "c d"), 0.0);
    assert_eq!(similarity("", ""), 1.0);
    assert_eq!(similarity("a b c d", "a b"), 0.5);
    let old = vec![json!({"home": "x", "answer": "the sky is blue"}), json!({"home": "y", "answer": "four"})];
    let new = vec![json!({"home": "y", "answer": null}), json!({"home": "x", "answer": "The sky is blue."})];
    let r = drift_rows(&old, &new);
    assert_eq!((r[0]["alike"].as_f64(), r[0]["changed"].as_bool()), (Some(1.0), Some(false)));
    assert_eq!((r[1]["alike"].as_f64(), r[1]["changed"].as_bool()), (Some(0.0), Some(true)));
}

#[test]
fn branch_refs_stay_in_their_folder() {
    assert_eq!(parse_branch_ref("123/2"), Some(("123".into(), 2)));
    assert_eq!(parse_branch_ref("../2"), None);
    assert_eq!(parse_branch_ref("12/x"), None);
    assert_eq!(parse_branch_ref("12"), None);
    assert!(plain_name("homeone") && !plain_name("../x") && !plain_name(".hidden") && !plain_name("a/b"));
}

#[test]
fn wake_cap_refuses_instead_of_queueing() {
    let g = WakeGate::new(2);
    let a = g.take(Duration::from_millis(10)).unwrap();
    let _b = g.take(Duration::from_millis(10)).unwrap();
    let t = Instant::now();
    let e = g.take(Duration::from_millis(200)).err().unwrap();
    assert!(e.contains("busy") && t.elapsed() < Duration::from_millis(1000));
    assert_eq!(g.running(), 2);
    drop(a); // a place frees up: the next wake gets in
    assert!(g.take(Duration::from_millis(10)).is_ok());
    // a waiting wake gets the place when one frees within the wait
    std::thread::scope(|s| {
        let held = g.take(Duration::from_millis(10)).unwrap();
        s.spawn(move || { std::thread::sleep(Duration::from_millis(50)); drop(held); });
        assert!(g.take(Duration::from_millis(1500)).is_ok());
    });
}

fn root_with_home(name: &str) -> (std::path::PathBuf, std::sync::Arc<Synapse>) {
    let root = std::env::temp_dir().join(format!("swarm-test-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let h = root.join("homes").join(name);
    std::fs::create_dir_all(h.join("memory")).unwrap();
    std::fs::write(h.join("card.json"), format!(r#"{{"name":"{name}"}}"#)).unwrap();
    std::fs::write(h.join("memory").join("old.json"), "old").unwrap();
    let sy = Synapse::new(Config { root: root.clone(), kernel: "k".into(), python: "p".into(), worker: "w".into(),
        layer: None, spares: 1, main_port: 0, style: Style::Spares, keep_pinned: true, site: None, model: None,
        max_wakes: 20, wait_ms: 2000, socket: None, machines: Default::default() });
    (root, sy)
}

#[test]
fn keep_takes_one_branch_deletes_the_rest_and_undo_puts_it_back() {
    let (root, sy) = root_with_home("kh");
    let b = root.join("synapse/branches/kh/77");
    for (i, word) in ["red", "blue"].iter().enumerate() {
        let m = b.join(i.to_string()).join("home/memory");
        std::fs::create_dir_all(&m).unwrap();
        std::fs::write(m.join("fact.json"), word).unwrap();
    }
    let r = keep(&sy, "kh", "77/1").unwrap();
    assert_eq!(r["deleted_copies"], 2);
    let mem = root.join("homes/kh/memory");
    assert_eq!(std::fs::read_to_string(mem.join("fact.json")).unwrap(), "blue");
    assert!(!mem.join("old.json").exists() && !b.exists());
    assert!(keep(&sy, "kh", "77/0").is_err()); // gone
    assert!(keep(&sy, "kh", "../77/0").is_err());
    sy.undo("kh").unwrap();
    assert_eq!(std::fs::read_to_string(mem.join("old.json")).unwrap(), "old");
    assert!(!mem.join("fact.json").exists());
    assert!(sy.undo("../kh").is_err());
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn swarm_paths_check_the_access_list_first() {
    let (root, sy) = root_with_home("ah");
    let no = |_: &str| false;
    for (p, b) in [("/team", json!({"homes": ["ah"], "ask": "hi"})), ("/spawn", json!({"from": "ah", "ask": "hi"})),
                   ("/branch", json!({"home": "ah", "tries": ["a"]})), ("/keep", json!({"home": "ah", "branch": "1/0"})),
                   ("/jury", json!({"homes": ["ah"], "ask": "hi", "rule": "judge", "judge": "ah"}))] {
        assert_eq!(route(&sy, p, &b, &no).unwrap().0, 403, "{p}");
    }
    assert!(route(&sy, "/chat", &json!({}), &no).is_none());
    let yes = |_: &str| true;
    assert_eq!(route(&sy, "/jury", &json!({"homes": ["ah"], "ask": "hi", "rule": "coin"}), &yes).unwrap().0, 400);
    assert_eq!(route(&sy, "/replay", &json!({"run": "../x"}), &yes).unwrap().0, 400);
    // an unknown machine is an error, never a fake answer
    assert!(chat_any(&sy, "nowhere/ah", json!({"user_input": "hi"}), 0).unwrap_err().contains("no machine"));
    // too many homes asking each other
    assert!(sy.chat_hops("ah", json!({"user_input": "hi"}), MAX_HOPS + 1).unwrap_err().contains("too many"));
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn repo_pointers_are_personal_and_exact() {
    use openrappter::synapse_repo::*;
    let sha = "05582ab3faa89efb49b5b8133ae56216153908bc";
    std::env::remove_var("SYNAPSE_OWNERS");
    assert!(check_pointer("kody-w/x", sha).is_err(), "no repo is trusted until the person names its owner");
    std::env::set_var("SYNAPSE_OWNERS", "kody-w, homeone");
    assert!(check_pointer("kody-w/kody-twin", sha).is_ok());
    assert!(check_pointer("homeone/x", sha).is_ok());
    assert!(check_pointer("microsoft/x", sha).is_err());
    assert!(check_pointer("aibast/x", sha).is_err());
    assert!(check_pointer("kody-w/../x", sha).is_err());
    assert!(check_pointer("kody-w/x", "05582ab").is_err());
    assert!(cache_dir(std::path::Path::new("/s"), "kody-w/a", sha).ends_with(format!("repos/kody-w__a/{sha}")));
    assert!(parse_card(&format!(r#"{{"name":"t","repo":"kody-w/a","sha":"{sha}"}}"#)).is_ok());
    assert!(parse_card(r#"{"name":"t","repo":"kody-w/a"}"#).is_err());
    assert!(parse_card(&format!(r#"{{"name":"t","repo":"microsoft/a","sha":"{sha}"}}"#)).is_err());
}

#[test]
fn the_line_lets_a_person_go_first_and_keeps_the_order() {
    let g = WakeGate::new(1);
    let order = std::sync::Mutex::new(vec![]);
    let held = g.take(Duration::from_millis(10)).unwrap();
    std::thread::scope(|s| {
        for (n, (name, rank)) in [("work-1", BACKGROUND), ("work-2", BACKGROUND), ("person-1", PERSON), ("person-2", PERSON)].into_iter().enumerate() {
            let (g, order) = (&g, &order);
            s.spawn(move || { let _t = g.take_as(rank, Duration::from_secs(10)).unwrap(); order.lock().unwrap().push(name); });
            while g.waiting() <= n { std::thread::sleep(Duration::from_millis(1)); }
        }
        drop(held);
    });
    assert_eq!(*order.lock().unwrap(), vec!["person-1", "person-2", "work-1", "work-2"]);
    assert_eq!((g.running(), g.waiting()), (0, 0));
}
