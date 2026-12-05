//! The whole chain a device needs, with no screen: a caller knocks on the socket, a card lands in the needs box,
//! the person answers the top card, the caller gets its reply.
use openrappter::doors::*;
use openrappter::line::*;
use openrappter::needs::NeedsQueue;
use serde_json::json;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[test]
fn a_knock_becomes_a_card_and_the_answer_opens_the_door() {
    let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos() % 1_000_000_000;
    let d = std::env::temp_dir().join(format!("ch-{n}")); let needs = d.join("needs"); std::fs::create_dir_all(&needs).unwrap();
    let s = DoorServer::new(DoorAllowList::new(d.join("a.json")), Record::in_dir(&d));
    s.door("notes.read", |_| Ok(json!("the note")));
    let ask = Approval::new(needs.clone(), Duration::from_secs(10), Record::in_dir(&d));
    s.set_approve(move |c, door| ask.ask(c, door));
    let line = DoorLine::start(s, &d.join("doors.sock")).unwrap();
    let person = std::thread::spawn(move || {
        let mut q = NeedsQueue::new(Some(needs));
        for _ in 0..80 {
            q.reload();
            if let Some(card) = q.top().cloned() {
                assert_eq!(card.title, "helper wants to read a note.");
                assert_eq!(card.ctx.as_deref(), Some("You asked for it\nChoose Allow once to let it, or No to stop it."));
                let yes = card.opts.iter().find(|o| o.label == "Allow once").unwrap().clone();
                q.answer(&card, &yes); return true;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        false
    });
    let got = call(&line.path, r#"{"door":"notes.read","caller":"helper","why":"You asked for it"}"#).unwrap();
    assert!(person.join().unwrap(), "the card never showed");
    assert!(got.contains("\"ok\":true") && got.contains("the note"), "{got}");
    line.stop();
}
