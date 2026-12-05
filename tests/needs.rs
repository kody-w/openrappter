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
