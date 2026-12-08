use openrappter::creature::{CreatureEffect, CreatureEvent, CreatureStateMachine, Posture, TalkMode};
use openrappter::narrate::{approval_words, Narrator};
use openrappter::needs::{Need, NeedOption};

#[test]
fn a_progress_line_is_said_rarely_and_a_late_one_is_dropped() {
    let mut n = Narrator::new();
    assert_eq!(n.offer("Searching  Notion", Posture::Thinking, 0, 100.0).as_deref(), Some("Searching Notion"));
    // Same line again: nothing new to say.
    assert_eq!(n.offer("Searching Notion", Posture::Thinking, 0, 104.0), None);
    // Too soon (five seconds after the first): dropped, and not said later either.
    assert_eq!(n.offer("Reading the page", Posture::Thinking, 0, 105.0), None);
    assert_eq!(n.offer("Writing the answer", Posture::Idle, 0, 113.0).as_deref(), Some("Writing the answer"));
    assert_eq!(n.offer("", Posture::Idle, 0, 900.0), None);
}

#[test]
fn it_never_talks_over_the_person_or_its_own_replies() {
    for busy in [Posture::Listening, Posture::Speaking, Posture::NeedsYou] {
        let mut n = Narrator::new();
        assert_eq!(n.offer("Searching Notion", busy, 0, 100.0), None, "{busy:?}");
        // A dropped line leaves no mark: the next good moment may speak at once.
        assert_eq!(n.offer("Reading the page", Posture::Thinking, 0, 101.0).as_deref(), Some("Reading the page"));
    }
    let mut n = Narrator::new();
    assert_eq!(n.offer("Searching Notion", Posture::Thinking, 2, 100.0), None);
}

#[test]
fn an_approval_is_said_aloud_and_asks_for_a_press() {
    assert_eq!(approval_words("Gmail", "send email to Ana."), "Gmail needs your OK: send email to Ana. Approve or decline on screen.");
    assert_eq!(approval_words("", "switch off 2 things"), "I need your OK: switch off 2 things. Approve or decline on screen.");
}

#[test]
fn a_spoken_yes_never_answers_a_card() {
    let mut c = CreatureStateMachine::new();
    let need = Need::new("ok-1", "Send email to Ana?", vec![NeedOption::new("Approve"), NeedOption::new("Decline")]);
    let mut out = c.send(CreatureEvent::NeedsChanged(vec![need]));
    for said in ["yes", "approve", "Approve", "yes approve it"] {
        out.extend(c.send(CreatureEvent::Submit(TalkMode::Ask, said.into())));
    }
    assert!(!out.iter().any(|e| matches!(e, CreatureEffect::Answer(..))), "{out:?}");
}

#[test]
fn only_real_work_is_spoken_and_the_record_keeps_the_truth() {
    use openrappter::narrate::{record_words, spoken};
    assert_eq!(spoken(&[]), None, "nobody working: silence");
    assert_eq!(spoken(&["Claude Code: working in 2 windows, 3 helpers".into()]).as_deref(), Some("Claude Code is working in 2 windows, 3 helpers."));
    assert_eq!(spoken(&["Claude Code: working".into(), "Codex CLI: working".into()]).as_deref(), Some("Claude Code is working. Codex CLI is working."));
    assert_eq!(record_words("Codex CLI is working.", &Ok(())), "Said aloud: Codex CLI is working.");
    assert!(record_words("x", &Err("The voice on this computer is not running, so I stayed quiet.".into())).starts_with("Could not say aloud: x (The voice"));
}

#[test]
fn a_running_jobs_step_is_said_in_plain_words() {
    use openrappter::jobs::{step_line, Job, JobState};
    let mut j: Job = serde_json::from_value(serde_json::json!({"id": "1", "words": "find Ana's mail", "state": "working", "made": 1.0})).unwrap();
    assert_eq!(step_line(&[j.clone()]), None, "no step yet: silence");
    j.turns.push(serde_json::json!({"called": "SearchMail", "arguments": {}, "answered": "3 found"}));
    assert_eq!(step_line(&[j.clone()]).as_deref(), Some("Using search mail"));
    j.turns.push(serde_json::json!({"called": "calendar_lookup"}));
    assert_eq!(step_line(&[j.clone()]).as_deref(), Some("Using calendar lookup"));
    j.state = JobState::Done;
    assert_eq!(step_line(&[j]), None, "a finished job says nothing");
}

#[test]
fn a_permission_card_is_read_aloud_but_asks_for_a_press() {
    use openrappter::doors::{words::approval, DoorCaller};
    use openrappter::narrate::card_words;
    let caller = DoorCaller::new("Mail", 1, "mail");
    let need = approval(&caller, "messages.send", "door-x", 1.0);
    assert_eq!(card_words(&need).as_deref(), Some("Mail needs your OK: send a text for you. Approve or decline on screen."));
    let other = Need::new("job-1", "Your report is ready.", vec![NeedOption::new("Open")]);
    assert_eq!(card_words(&other), None, "only cards that need an OK are read aloud");
    // And a spoken yes while it is open never presses it.
    let mut c = CreatureStateMachine::new();
    let mut out = c.send(CreatureEvent::NeedsChanged(vec![need]));
    out.extend(c.send(CreatureEvent::Submit(TalkMode::Ask, "yes".into())));
    assert!(!out.iter().any(|e| matches!(e, CreatureEffect::Answer(..))), "{out:?}");
}
