//! The Mac app's NeedsTests.swift, carried over one for one.
use openrappter::needs::*;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

fn temp_dir(tag: &str) -> PathBuf {
    let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
    let d = std::env::temp_dir().join(format!("needs-{tag}-{n}"));
    std::fs::create_dir_all(&d).unwrap();
    d
}
fn ids(v: &[Need]) -> Vec<&str> { v.iter().map(|n| n.id.as_str()).collect() }

#[test]
fn add_answer_later() {
    let mut q = NeedsQueue::new(Some(temp_dir("a")));
    assert!(q.top().is_none());
    let a = Need::new("a", "Approve the thing?", vec![NeedOption::new("Yes").rec().action("allow"), NeedOption::new("No").action("deny")]).created(1.0);
    let b = Need::new("b", "Later one", vec![NeedOption::new("OK")]).created(2.0);
    q.add(&b); q.add(&a);
    assert_eq!(ids(&q.needs), ["a"], "only a real choice pops");
    assert_eq!(ids(&q.stream), ["b"], "the note flows into the stream");
    q.answer(&a, &a.opts[0]);
    assert!(q.top().is_none());
    let ans: NeedAnswer = serde_json::from_slice(&std::fs::read(q.dir.join("a.answer.json")).unwrap()).unwrap();
    assert_eq!(ans.action.as_deref(), Some("allow")); assert_eq!(ans.label, "Yes"); assert_eq!(ans.by, None, "the person's own press names nobody");
    q.later(&b);
    assert!(q.top().is_none());
    // An answer file that appears from outside (a hook, a script) also clears the card.
    let c = Need::new("c", "From a script", vec![NeedOption::new("OK")]).created(3.0);
    q.add(&c); assert!(q.top().is_none()); assert_eq!(q.stream.first().map(|n| n.id.as_str()), Some("c"));
    std::fs::write(q.dir.join("c.answer.json"), r#"{"id":"c","label":"OK","answered":1}"#).unwrap();
    q.reload(); assert!(q.top().is_none());
}

#[test]
fn tower_shape_decodes() {
    let json = r#"{"id":"m1","title":"Ship the deck?","ctx":"Three slides changed","opts":[{"label":"Ship","rec":true,"action":"ship"},{"label":"Hold","action":"hold"}]}"#;
    let n: Need = serde_json::from_str(json).unwrap();
    assert_eq!(n.opts.len(), 2); assert_eq!(n.opts[0].rec, Some(true)); assert!(n.created.is_none());
}

#[test]
fn door_cards_jump_the_queue() {
    let mut q = NeedsQueue::new(Some(temp_dir("d")));
    q.add(&Need::new("old", "Claude finished", vec![NeedOption::new("OK")]).source("claude-code").created(1.0));
    q.add(&Need::new("door", "beam wants to reminders.open", vec![NeedOption::new("No")]).source("doors").created(9.0));
    assert_eq!(q.top().map(|n| n.id.as_str()), Some("door"));
}

/// Object, don't confirm: an old note clears itself; only the newest "finished" per session shows.
#[test]
fn idle_cards_take_their_default() {
    let mut q = NeedsQueue::new(Some(temp_dir("i")));
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs_f64();
    q.add(&Need::new("cc-s1-done-1", "old", vec![NeedOption::new("OK").rec()]).source("claude-code").created(now - 5.0));
    q.add(&Need::new("cc-s1-done-2", "new", vec![NeedOption::new("OK").rec()]).source("claude-code").created(now));
    q.add(&Need::new("fyi", "stale", vec![NeedOption::new("OK")]).source("x").created(now - 60.0));
    q.add(&Need::new("pick", "choice", vec![NeedOption::new("A").rec(), NeedOption::new("B")]).source("x").created(now - 60.0));
    assert_eq!(ids(&q.needs), ["pick"]);
    assert_eq!(ids(&q.stream), ["cc-s1-done-2", "cc-s1-done-1", "fyi"]);
    assert!(q.dir.join("fyi.answer.json").exists());
}

// The Mac app's QuietNeedsTests, carried over. (Here a card with one plain button is a note, so the cards below
// carry a real choice.)
/// "Give your skills to the other AIs?" left alone for hours is not a yes: it waits, and nothing is written down as pressed.
#[test]
fn what_does_something_waits_for_a_press() {
    let d = temp_dir("press");
    let mut q = NeedsQueue::new(Some(d.clone()));
    let old = now_s() - 7200.0;
    q.add(&Need::new("shelf-kept", "3 skills kept. Give them to your helpers?", vec![NeedOption::new("Give").rec().action("shelf:give:all"), NeedOption::new("Not now").action("shelf:no:")]).source("openrappter-accounts").created(old));
    q.add(&Need::new("theirs", "Tabs or spaces?", vec![NeedOption::new("Spaces").rec(), NeedOption::new("Tabs")]).source("claude-code").created(old));
    q.reload();
    assert_eq!(q.top().map(|n| n.id.as_str()), Some("shelf-kept"));
    assert!(!d.join("shelf-kept.answer.json").exists(), "nobody pressed it");
    assert!(d.join("theirs.answer.json").exists(), "another AI's question goes on with what it recommended");
}

fn choice() -> Vec<NeedOption> { vec![NeedOption::new("A").action("a"), NeedOption::new("B").action("b")] }
fn now_s() -> f64 { SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs_f64() }

#[test]
fn old_suggestion_is_gone() {
    let mut q = NeedsQueue::new(Some(temp_dir("q1")));
    q.add(&Need::new("f1", "Which deadline?", choice()).source("follow-up").created(now_s() - 3.0 * 86400.0));
    assert!(q.top().is_none());
    q.add(&Need::new("f1b", "Which deadline?", choice()).source("follow-up").created(now_s() - 3700.0));
    assert!(q.top().is_none(), "over an hour old is stale");
}

#[test]
fn fresh_suggestion_stays_but_waiting_card_comes_first() {
    let mut q = NeedsQueue::new(Some(temp_dir("q2"))); let now = now_s();
    q.add(&Need::new("f2", "Suggest", choice()).source("follow-up").created(now - 60.0));
    q.add(&Need::new("c1", "Allow?", choice()).source("claude-code").created(now));
    assert_eq!(q.top().map(|n| n.id.as_str()), Some("c1"));
    assert_eq!(ids(&q.needs), ["c1", "f2"]);
}

#[test]
fn later_puts_suggestion_away_for_good() {
    let d = temp_dir("q3"); let mut q = NeedsQueue::new(Some(d.clone()));
    let n = Need::new("f3", "S", choice()).source("follow-up").created(now_s());
    q.add(&n); q.later(&n);
    assert!(NeedsQueue::new(Some(d)).top().is_none(), "a fresh queue (an app restart) does not bring it back");
}

#[test]
fn later_on_waiting_card_only_snoozes() {
    let d = temp_dir("q4"); let mut q = NeedsQueue::new(Some(d.clone()));
    let n = Need::new("c2", "Allow?", choice()).source("claude-code").created(now_s());
    q.add(&n); q.later(&n);
    assert!(q.top().is_none()); assert_eq!(NeedsQueue::new(Some(d)).top().map(|n| n.id.as_str()), Some("c2"));
}

#[test]
fn a_suggestion_is_never_answered_for_the_person() {
    let mut q = NeedsQueue::new(Some(temp_dir("q5")));
    let n = Need::new("checkin-x", "Good morning", vec![NeedOption::new("Yes").rec().action("ask:hi"), NeedOption::new("Not today")]).source("checkin").created(now_s() - 1200.0);
    q.add(&n);
    assert_eq!(q.top().map(|n| n.id.as_str()), Some("checkin-x"), "twenty minutes on, still waiting, not pressed Yes by itself");
    assert!(!q.dir.join("checkin-x.answer.json").exists());
}

#[test]
fn half_written_card_shows_once_it_is_whole() {
    let d = temp_dir("half");
    std::fs::write(d.join("x.json"), "{").unwrap();
    let mut q = NeedsQueue::new(Some(d.clone()));
    assert!(q.needs.is_empty());
    let x = Need::new("x", "Pick one", vec![NeedOption::new("Yes").rec().action("allow"), NeedOption::new("No").action("deny")]).created(SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs_f64());
    std::fs::write(d.join("x.json"), serde_json::to_vec(&x).unwrap()).unwrap();
    q.reload_now();
    assert_eq!(ids(&q.needs), ["x"]);
}

#[test]
fn old_broken_card_moves_to_broken() {
    let d = temp_dir("broken");
    let f = d.join("y.json");
    std::fs::write(&f, "{").unwrap();
    let mut q = NeedsQueue::new(Some(d.clone()));
    assert!(f.exists(), "a fresh broken card may still be being written");
    std::fs::File::options().write(true).open(&f).unwrap().set_modified(SystemTime::now() - std::time::Duration::from_secs(120)).unwrap();
    q.reload_now();
    assert!(!f.exists());
    assert!(d.join("broken").join("y.json").exists());
    assert!(q.needs.is_empty());
}

// ---- The gateway's cards (docs/needs.md in the main repository) ----

fn gateway_card(dir: &std::path::Path, id: &str, extra: &str) {
    std::fs::write(dir.join(format!("{id}.json")), format!(r#"{{"v":1,"id":"{id}","title":"Update?","opts":[{{"label":"Update","rec":true,"action":{{"run":1}}}},{{"label":"Later"}}],"source":"update","created":1.0{extra}}}"#)).unwrap();
}
fn answer_of(dir: &std::path::Path, id: &str) -> Option<serde_json::Value> { serde_json::from_slice(&std::fs::read(dir.join(format!("{id}.answer.json"))).ok()?).ok() }

#[test]
fn a_gateway_card_is_never_answered_moved_or_dropped_by_itself() {
    let d = temp_dir("gw");
    gateway_card(&d, "u1", r#","page":"<script>choose('Update')</script>""#);   // created in 1970: every deadline of the app's own cards is long past
    std::fs::write(d.join("one.json"), r#"{"v":1,"id":"one","title":"Read this","opts":[{"label":"OK"}],"created":2.0}"#).unwrap();
    let old = SystemTime::now() - std::time::Duration::from_secs(9 * 86400);
    for f in ["u1.json", "one.json"] { std::fs::File::options().write(true).open(d.join(f)).unwrap().set_modified(old).unwrap(); }
    let mut q = NeedsQueue::new(Some(d.clone()));
    for _ in 0..3 { q.reload_now(); }
    assert_eq!(ids(&q.needs), ["u1", "one"]);
    assert!(q.needs[0].page.is_none(), "a page could press its own button");
    assert!(answer_of(&d, "u1").is_none() && answer_of(&d, "one").is_none());
}

#[test]
fn a_question_that_runs_out_is_not_hidden_behind_old_news() {
    let d = temp_dir("turn");
    let write = |id: &str, body: &str| std::fs::write(d.join(format!("{id}.json")), format!(r#"{{"id":"{id}","title":"{id}",{body}}}"#)).unwrap();
    let t = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs_f64();
    let two = r#""opts":[{"label":"Allow"},{"label":"Not now"}]"#;
    write("news", r#""v":1,"opts":[{"label":"Got it"}],"source":"update","created":1.0"#);
    write("door", &format!(r#""v":1,{two},"source":"doors","created":2.0"#));
    write("asks", &format!(r#""v":1,{two},"source":"task","created":3.0"#));
    write("post2", &format!(r#""v":1,{two},"source":"publish","created":{},"expires":{}"#, t - 1.0, t + 60.0));
    write("post1", &format!(r#""v":1,{two},"source":"publish","created":{},"expires":{}"#, t - 2.0, t + 3600.0));
    write("code", &format!(r#""v":1,"opts":[{{"label":"I approved it"}}],"source":"github-login","created":{t},"expires":{}"#, t + 900.0));
    write("join", &format!(r#""v":1,"opts":[{{"label":"Got it"}}],"source":"lan","created":{},"expires":{}"#, t - 3.0, t + 86400.0));
    let q = NeedsQueue::new(Some(d));
    // The one with a minute left before the one with an hour; a day is time enough to stand in line; a code is no news.
    assert_eq!(ids(&q.needs), ["post2", "code", "post1", "door", "asks", "join", "news"]);
}

#[test]
fn a_press_on_a_gateway_card_is_an_answer_the_gateway_reads() {
    let d = temp_dir("gw2");
    gateway_card(&d, "u1", "");
    // Words of an assistant beside it are no answer: the card still shows, and the press counts.
    std::fs::write(d.join("u1.answer.json"), r#"{"id":"u1","label":"Later","by":"copilot","answered":1.0}"#).unwrap();
    let mut q = NeedsQueue::new(Some(d.clone()));
    let card = q.top().cloned().expect("still open");
    q.answer(&card, &card.opts[0]);
    let a = answer_of(&d, "u1").unwrap();
    assert_eq!((a["v"].as_u64(), a["choice"].as_u64(), a["label"].as_str(), a["by"].as_str()), (Some(1), Some(1), Some("Update"), Some("app")));
    assert_eq!(a["action"], serde_json::json!({"run": 1}));
    assert!(q.top().is_none());
    // First answer wins.
    q.answer(&card, &card.opts[1]);
    assert_eq!(answer_of(&d, "u1").unwrap()["choice"], 1);
    assert!(std::fs::read_dir(&d).unwrap().any(|e| e.unwrap().file_name().to_string_lossy().starts_with("u1.note-")));
}

#[test]
fn a_gateway_card_that_ran_out_or_changed_takes_no_press() {
    let d = temp_dir("gw3");
    gateway_card(&d, "old", r#","expires":5.0"#);
    gateway_card(&d, "u1", "");
    let mut q = NeedsQueue::new(Some(d.clone()));
    assert_eq!(ids(&q.needs), ["u1"]);
    let card = q.top().cloned().unwrap();
    std::fs::write(d.join("u1.json"), r#"{"v":1,"id":"u1","title":"Erase everything?","opts":[{"label":"Update"},{"label":"No"}],"created":1.0}"#).unwrap();
    q.answer(&card, &card.opts[0]);
    assert!(answer_of(&d, "u1").is_none(), "the press was for another question");
}

#[test]
fn an_ai_cannot_press_a_gateway_card() {
    let d = temp_dir("gw4");
    gateway_card(&d, "u1", "");
    assert!(openrappter::mcp::answer_card(&d, "u1", "Update").is_err());
    assert!(answer_of(&d, "u1").is_none());
}
