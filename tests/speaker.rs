//! Never talk over the person: replies wait while it listens, the queue always moves on, and a dictation that
//! overlaps its own voice is dropped so none of its own words land in the message.
use openrappter::narrate::Speaker;

#[test]
fn replies_wait_while_listening_and_the_queue_always_moves_on() {
    let mut s = Speaker::new();
    s.push("first reply"); s.push("second reply");
    s.listening(true);
    assert_eq!(s.next(10.0), None, "never over the person");
    assert_eq!(s.waiting(), 2);
    s.listening(false);
    assert_eq!(s.next(11.0).as_deref(), Some("first reply"));
    assert_eq!(s.next(11.5), None, "one at a time: still saying the first");
    s.done(false, 12.0);   // the sound failed: the queue still moves on
    assert_eq!(s.next(12.1).as_deref(), Some("second reply"));
    s.done(true, 14.0);
    assert_eq!(s.next(15.0), None);
    assert_eq!(s.waiting(), 0);
}

#[test]
fn a_fake_dictation_during_playback_is_dropped() {
    let mut s = Speaker::new();
    s.push("Your meeting is at three.");
    let said = s.next(100.0).unwrap();
    // OPENRAPPTER_DICTATE stand-in: the microphone picked up the creature's own words while it was speaking.
    let heard = |from: f64, to: f64, words: &str| s.keep_dictation(from, to, words);
    assert_eq!(heard(100.5, 102.0, &said), None, "its own words never land in the message");
    s.done(true, 103.0);
    assert_eq!(s.keep_dictation(102.5, 104.0, "meeting"), None, "any overlap is dropped");
    assert_eq!(s.keep_dictation(103.5, 105.0, "send it to Ana").as_deref(), Some("send it to Ana"));
}
