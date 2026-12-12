use openrappter::pack::*;
use openrappter::pack_engine::{Claim, Outcome, Outcomes, PackEngine, PackEvent, Verdict};
use openrappter::synapse::parse_card;
use std::collections::BTreeMap;

const A: &str = "11111111-aaaa-4bbb-8ccc-000000000001";
const B: &str = "22222222-aaaa-4bbb-8ccc-000000000002";

fn homes() -> Vec<(openrappter::synapse::Card, String)> {
    vec![
        (parse_card(&format!(r#"{{"name":"{A}"}}"#)).unwrap(), "Garden helper".into()),
        (parse_card(&format!(r#"{{"name":"{B}","lane":"quick"}}"#)).unwrap(), short_guid(B)),
    ]
}

#[test]
fn log_lines_become_plain_sentences() {
    let names: BTreeMap<String, String> = [(A.to_string(), "Garden helper".to_string())].into();
    let chat = parse_log_line(&format!(r#"{{"event":"chat","home":"{A}","t":5}}"#), &names).unwrap();
    assert_eq!((chat.text.as_str(), chat.important, chat.shown), ("Garden helper answered", false, true));
    let refused = parse_log_line(&format!(r#"{{"event":"refused.busy","home":"{B}","why":"too   many\ncallers","t":6}}"#), &names).unwrap();
    assert_eq!(refused.text, "22222222 was turned away: too many callers");
    assert!(refused.important);
    let house = parse_log_line(r#"{"event":"cleaned.child_exit","pid":1,"t":7}"#, &names).unwrap();
    assert!(!house.shown);
    assert_eq!(parse_log_line(r#"{"event":"wake","t":1}"#, &names).unwrap().text, "The pack woke up");
    assert!(parse_log_line("not json", &names).is_none());
    assert!(parse_log_line(r#"{"t":1}"#, &names).is_none());
}

#[test]
fn listen_respects_important_only_and_hidden_items() {
    let names = BTreeMap::new();
    let chat = parse_log_line(&format!(r#"{{"event":"chat","home":"{A}","t":1}}"#), &names).unwrap();
    let sleep = parse_log_line(r#"{"event":"sleep","t":2}"#, &names).unwrap();
    let hidden = parse_log_line(r#"{"event":"zygote.ready","t":3}"#, &names).unwrap();
    assert_eq!(spoken(&chat, false).as_deref(), Some("11111111 answered"));
    assert_eq!(spoken(&chat, true), None);
    assert_eq!(spoken(&sleep, true).as_deref(), Some("The pack went to sleep"));
    assert_eq!(spoken(&hidden, false), None);
}

#[test]
fn tiles_light_up_only_while_recent_and_open_engine_adds_no_badges() {
    let log = format!(
        "{{\"event\":\"chat\",\"home\":\"{A}\",\"t\":1000}}\n{{\"event\":\"chat\",\"home\":\"{A}\",\"t\":1050}}\n\
         {{\"event\":\"chat\",\"home\":\"{B}\",\"t\":100}}\ngarbage\n{{\"event\":\"cleaned.child_exit\",\"t\":1051}}\n");
    let me = std::env::current_exe().unwrap();
    let s = build_state(&homes(), &log, 1100, &mut openrappter::pack_engine::OpenEngine::default(), &[], |_| Some(me.clone()));
    assert_eq!(s.engine, None);
    let a = &s.tiles[0];
    assert_eq!((a.active, a.chats, a.last_t, a.title.as_str()), (true, 2, Some(1050), "Garden helper"));
    assert!(!s.tiles[1].active);
    assert!(s.tiles.iter().all(|t| t.badges.is_empty()));
    assert_eq!(s.feed.len(), 3, "housekeeping is not in the feed");
    assert_eq!(s.feed[0].t, 1050, "newest first");
}

struct Fake { said: Vec<PackEvent> }
impl PackEngine for Fake {
    fn name(&self) -> String { "Example engine".into() }
    fn verify(&mut self, c: &Claim) -> Verdict {
        let outcome = if c.brainstem == A && !c.evidence.is_empty() { Outcome::Verified } else { Outcome::Unverified };
        Verdict { outcome, reason: String::new(), by: self.name() }
    }
    fn events(&mut self) -> Vec<PackEvent> { std::mem::take(&mut self.said) }
    fn tune(&mut self, _: &Outcomes) -> bool { false }
}

#[test]
fn a_plugged_engine_adds_verified_badges_and_feed_events() {
    let mut e = Fake { said: vec![PackEvent { brainstem: A.into(), kind: "verdict".into(), text: "checked".into() }] };
    let extra = engine_feed(&mut e, 2000, &names_of(&homes()));
    assert_eq!(extra[0].text, "Garden helper: checked");
    assert!(extra[0].important);
    let s = build_state(&homes(), "", 2000, &mut e, &extra, |_| Some("book.json".into()));
    assert_eq!(s.engine.as_deref(), Some("Example engine"));
    assert_eq!(s.tiles[0].badges, vec!["verified"]);
    assert!(s.tiles[1].badges.is_empty());
    assert_eq!(s.feed[0].event, "engine.verdict");
    assert!(engine_feed(&mut openrappter::pack_engine::OpenEngine::default(), 0, &BTreeMap::new()).is_empty());
}

#[test]
fn text_shaping_helpers() {
    assert_eq!(soul_title("\n\n# Night  watch\nmore"), Some("Night watch".into()));
    assert_eq!(soul_title("  \n#\n"), None);
    assert_eq!(clip("abcdef", 4), "abc…");
    assert!(safe_home(A));
    assert!(!safe_home("../etc") && !safe_home("a/b") && !safe_home(""));
    assert!(check_port(7071).is_err());
    assert_eq!(check_port(0), Ok(0));
    let line = book_line(&serde_json::json!({"ts":"2026-01-02T03:04:05.6+00:00","type":"chat.request","data":{"input_len":12}}));
    assert_eq!(line, "03:04:05 chat.request input_len=12");
}

#[test]
fn reads_a_synapse_folder_and_serves_only_known_books() {
    let root = std::env::current_dir().unwrap().join("target").join(format!("pack-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(root.join("homes").join(A)).unwrap();
    std::fs::create_dir_all(root.join("synapse/books")).unwrap();
    std::fs::write(root.join("homes").join(A).join("card.json"), format!(r#"{{"name":"{A}"}}"#)).unwrap();
    std::fs::write(root.join("homes").join(A).join("soul.md"), "# Garden helper\n").unwrap();
    std::fs::write(root.join("synapse/books").join(format!("{A}.json")), r#"[{"ts":"x","type":"chat.request"}]"#).unwrap();
    std::fs::write(root.join("synapse/synapse.log"), format!("{{\"event\":\"chat\",\"home\":\"{A}\",\"t\":1}}\n")).unwrap();
    let mut open = openrappter::pack_engine::OpenEngine::default();
    let mut kept = Vec::new();
    let s = state_for(&root, &mut open, &mut kept);
    assert_eq!(s.tiles.len(), 1);
    assert!(s.tiles[0].has_book);
    assert_eq!(s.tiles[0].title, "Garden helper");
    let (st, _, body) = route(&root, &format!("/api/book/{A}"), &mut open, &mut kept);
    assert_eq!(st, "200 OK");
    let v: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(v["count"], 1);
    assert_eq!(route(&root, "/api/book/..%2Fx", &mut open, &mut kept).0, "404 Not Found");
    assert_eq!(route(&root, &format!("/api/book/{B}"), &mut open, &mut kept).0, "404 Not Found");
    assert_eq!(route(&root, "/", &mut open, &mut kept).0, "200 OK");
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn starter_pack_picker_lists_and_starts_only_through_the_page() {
    let packs = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("packs");
    let list = list_packs(&packs);
    assert!(list.iter().any(|p| p.id == "dev" && p.name == "Dev Pack" && !p.rooms.is_empty()));
    assert!(!list.iter().any(|p| p.id == "agents"), "folders without pack.json are not packs");
    std::env::set_var("OPENRAPPTER_PACKS", &packs);
    let root = std::env::current_dir().unwrap().join("target").join(format!("pack-picker-{}", std::process::id()));
    let mut open = openrappter::pack_engine::OpenEngine::default();
    let mut kept = Vec::new();
    let (st, _, body) = route(&root, "/api/packs", &mut open, &mut kept);
    assert_eq!(st, "200 OK");
    assert!(String::from_utf8_lossy(&body).contains("\"dev\""));
    // A plain GET (what any other page could make the browser send) never installs anything.
    assert_eq!(route(&root, "/api/try/dev", &mut open, &mut kept).0, "404 Not Found");
    assert_eq!(route(&root, "POST /api/try/nope", &mut open, &mut kept).0, "404 Not Found");
    assert_eq!(route(&root, "POST /api/try/../x", &mut open, &mut kept).0, "404 Not Found");
    // The improve loop's approval card: only a page POST with a plain card id reaches it.
    assert!(!list.iter().any(|p| p.id == "improve"));
    assert_eq!(route(&root, "/api/improve/approve/card-1", &mut open, &mut kept).0, "404 Not Found");
    assert_eq!(route(&root, "POST /api/improve/approve/../x", &mut open, &mut kept).0, "404 Not Found");
    assert_eq!(route(&root, "POST /api/improve/land/card-1", &mut open, &mut kept).0, "404 Not Found");
    assert!(!root.exists());
}
