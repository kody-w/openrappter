//! The Mac app's DoorsTests.swift, carried over. Tests that need the Mac's own doors (notes, reminders, texts) and the
//! socket wait for the pieces they test; they are listed in README.md.
use openrappter::doors::*;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

fn tmp(tag: &str) -> PathBuf {
    let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
    let d = std::env::temp_dir().join(format!("dt-{tag}-{n}")); std::fs::create_dir_all(&d).unwrap(); d
}
fn server(d: &PathBuf) -> Arc<DoorServer> { DoorServer::new(DoorAllowList::new(d.join("a.json")), Record::in_dir(d)) }
fn call(s: &DoorServer, j: &str) -> Value { serde_json::from_slice(&s.handle(j.as_bytes(), 0, "/usr/bin/python3")).unwrap() }

#[test]
fn hello_is_open_and_unknown_door_errors() {
    let d = tmp("h"); let s = server(&d);
    s.door("x.y", |_| Ok(json!(1)));
    let r = call(&s, r#"{"door":"doors.hello"}"#);
    assert_eq!(r["ok"], true); assert_eq!(r["result"]["contract"], "doors/1");
    assert_eq!(call(&s, r#"{"door":"nope"}"#)["ok"], false);
    assert_eq!(call(&s, "not json")["ok"], false);
}

#[test]
fn approval_once_always_no() {
    let d = tmp("o"); let s = server(&d);
    s.door("notes.read", |a| Ok(a.get("title").cloned().unwrap_or(json!(""))));
    let answers = Arc::new(Mutex::new(vec![DoorDecision::No, DoorDecision::Once, DoorDecision::Always]));
    let asked = Arc::new(Mutex::new(Vec::<String>::new()));
    let (a2, k2) = (answers.clone(), asked.clone());
    s.set_approve(move |c, door| { k2.lock().unwrap().push(format!("{}:{door}", c.name)); a2.lock().unwrap().remove(0) });
    let req = r#"{"door":"notes.read","caller":"beam","args":{"title":"T"}}"#;
    assert_eq!(call(&s, req)["ok"], false);
    assert_eq!(call(&s, req)["result"], "T");
    assert_eq!(call(&s, req)["ok"], true);
    assert_eq!(call(&s, req)["ok"], true, "always is remembered: no fourth question");
    assert_eq!(asked.lock().unwrap().len(), 3);
    assert!(DoorAllowList::new(d.join("a.json")).allows("beam", "notes.read"));
    assert!(!s.allow.allows("beam", "messages.send"));
    assert!(!s.allow.allows("python3", "notes.read"), "no caller name: the program is the caller");
}

#[test]
fn why_reaches_the_approval_card() {
    let d = tmp("w"); let s = server(&d);
    s.door("notes.read", |_| Ok(json!("ok")));
    let why = Arc::new(Mutex::new(String::new())); let w2 = why.clone();
    s.set_approve(move |c, _| { *w2.lock().unwrap() = c.why.clone(); DoorDecision::Once });
    call(&s, r#"{"door":"notes.read","caller":"notes_agent","why":"Read the note you asked about"}"#);
    assert_eq!(*why.lock().unwrap(), "Read the note you asked about");
    let card = Approval::new(d.join("n"), Duration::from_millis(300), Record::in_dir(&d));
    assert_eq!(card.ask(&DoorCaller::new("a", 1, "/x").why("W"), "notes.read"), DoorDecision::No);   // times out; card written then removed
    assert_eq!(std::fs::read_dir(d.join("n")).unwrap().count(), 0);
}

/// Speed guard: a stuck door times out in plain words, and 20 calls at once all answer fast beside it.
#[test]
fn stuck_door_times_out_and_others_stay_fast() {
    let d = tmp("s"); let s = server(&d);
    *s.call_timeout.lock().unwrap() = Duration::from_secs(1);
    s.door("doors.hello", |_| { std::thread::sleep(Duration::from_secs(300)); Ok(json!("late")) });
    let t0 = Instant::now(); let r = call(&s, r#"{"door":"doors.hello"}"#);
    // The 1 s limit plus room for a loaded machine, far under the 300 s stuck door.
    assert!(t0.elapsed() < Duration::from_secs(1 + 30), "took {:?}", t0.elapsed()); assert_eq!(r["ok"], false);
    assert!(r["error"].as_str().unwrap().contains("taking too long"));
    s.door("doors.hello", |_| Ok(json!("hi")));
    let t1 = Instant::now();
    let hs: Vec<_> = (0..20).map(|_| { let s = s.clone(); std::thread::spawn(move || call(&s, r#"{"door":"doors.hello"}"#)["ok"] == true) }).collect();
    assert_eq!(hs.into_iter().filter(|_| true).map(|h| h.join().unwrap()).filter(|ok| *ok).count(), 20);
    // Calls queued behind the stuck door would wait out its 300 s; a busy machine is still far under that.
    assert!(t1.elapsed() < Duration::from_secs(30), "took {:?}", t1.elapsed());
}

#[test]
fn approval_via_needs_folder() {
    let d = tmp("n"); let ask = Approval::new(d.join("box"), Duration::from_secs(5), Record::in_dir(&d));
    let b = d.join("box");
    std::thread::spawn(move || for _ in 0..40 {
        let f = std::fs::read_dir(&b).ok().and_then(|r| r.flatten().map(|e| e.file_name().to_string_lossy().to_string()).find(|n| n.starts_with("door-") && n.ends_with(".json") && !n.contains(".answer")));
        if let Some(f) = f { let id = f.trim_end_matches(".json"); std::fs::write(b.join(format!("{id}.answer.json")), format!(r#"{{"id":"{id}","label":"Always","action":"door:always","answered":1}}"#)).unwrap(); return; }
        std::thread::sleep(Duration::from_millis(100));
    });
    assert_eq!(ask.ask(&DoorCaller::new("beam", 1, "/x"), "reminders.open"), DoorDecision::Always);
    assert_eq!(std::fs::read_dir(d.join("box")).unwrap().count(), 0, "card and answer cleaned up");
}

/// Object, don't confirm: unanswered, the twin decides when 80% sure or more (once, never always), else a safe no; all recorded.
#[test]
fn twin_decides_when_the_person_is_quiet() {
    let d = tmp("t"); let rec = Record::in_dir(&d); let b = d.join("box");
    let caller = DoorCaller::new("beam", 1, "/bin/x").why("read errands");
    let sure = Approval::new(b.clone(), Duration::from_millis(300), rec.clone()).twin(|_, opts| { assert!(!opts.contains(&"Always")); Some(("Allow once".into(), 0.86)) });
    assert_eq!(sure.ask(&caller, "reminders.open"), DoorDecision::Once);
    let unsure = Approval::new(b.clone(), Duration::from_millis(300), rec.clone()).twin(|_, _| Some(("Allow once".into(), 0.6)));
    assert_eq!(unsure.ask(&caller, "reminders.open"), DoorDecision::No);
    let gone = Approval::new(b.clone(), Duration::from_millis(300), rec.clone()).twin(|_, _| None);
    assert_eq!(gone.ask(&caller, "reminders.open"), DoorDecision::No);
    let rows = rec.recent(10);
    assert_eq!(rows.iter().map(|r| r["by"].as_str().unwrap()).collect::<Vec<_>>(), ["twin", "default", "default"]);
    assert_eq!(rows[0]["confidence"], 0.86);
    let notes = std::fs::read_dir(&b).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().starts_with("twin-")).count();
    assert_eq!(notes, 1, "one quiet note for the stream");
}

/// One tap to object: the permission goes, the twin never decides that pair again, the report card says so.
#[test]
fn objection_teaches_and_trust_is_earned() {
    let d = tmp("j"); let rec = Record::in_dir(&d); let allow = DoorAllowList::new(d.join("a.json")); let b = d.join("box");
    let caller = DoorCaller::new("tool", 1, "/bin/x").why("w");
    let phoned = Arc::new(Mutex::new(Vec::<String>::new())); let p2 = phoned.clone();
    let ask = Approval::new(b.clone(), Duration::from_millis(100), rec.clone()).twin(|_, _| Some(("Allow once".into(), 0.9))).phone(move |l| p2.lock().unwrap().push(l.to_string()));
    assert_eq!(ask.ask(&caller, "reminders.open"), DoorDecision::Once);
    assert_eq!(phoned.lock().unwrap().len(), 1); assert!(phoned.lock().unwrap()[0].contains("object "));
    let fid = rec.recent(5).into_iter().rev().find(|r| r["by"] == "twin").unwrap()["fyi"].as_str().unwrap().to_string();
    allow.remember("tool", "reminders.open");
    assert!(rec.object(&fid[5..], Some(&allow)).is_some(), "short code from the phone works");
    assert!(!allow.allows("tool", "reminders.open"));
    assert_eq!(ask.ask(&caller, "reminders.open"), DoorDecision::No, "after an objection the twin is not asked");
    let r = rec.week(); assert_eq!(r["objected"], 1); assert_eq!(r["learned"].as_array().unwrap().len(), 1);
    // Trust: five approvals with no objection, no card at all; private doors never.
    for _ in 0..5 { rec.add(json!({"caller": "beam", "door": "notes.publish", "by": "Kody", "decision": "once"})); }
    for _ in 0..5 { rec.add(json!({"caller": "beam", "door": "messages.send", "by": "Kody", "decision": "once"})); }
    assert!(rec.trusted("beam", "notes.publish")); assert!(!rec.trusted("beam", "messages.send"));
    let never = Approval::new(b, Duration::from_millis(100), rec.clone()).twin(|_, _| panic!("trusted needs no twin"));
    assert_eq!(never.ask(&DoorCaller::new("beam", 1, "/bin/x"), "notes.publish"), DoorDecision::Once);
    assert!(rec.levels(None).iter().any(|l| l["caller"] == "tool" && l["level"].as_str().unwrap().starts_with("watched")));
}
