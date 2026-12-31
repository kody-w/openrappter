//! The Mac app's CreatureStateMachineTests.swift, carried over one for one.
use openrappter::creature::*;
use openrappter::needs::{Need, NeedOption};
use std::collections::BTreeMap;
use CreatureEffect as E;
use CreatureEvent as Ev;
use CreatureWake as W;

const NONE: Vec<CreatureEffect> = Vec::new();

fn fed() -> MindHealth { MindHealth::new("ok", "test", "fake", 1) }
fn hungry() -> MindHealth { MindHealth::new("unauthenticated", "test", "fake", 1) }
fn code() -> LoginCode { LoginCode::new("ABCD-1234", "https://github.com/login/device") }

#[track_caller]
fn effect_id(effects: &[CreatureEffect]) -> i64 {
    for effect in effects {
        match effect {
            E::FindMind(id) | E::StartLogin(id) | E::Authorize(id) | E::StartEars(id)
            | E::StopEars(id) | E::PollLogin(id) | E::ConfirmLogin(id) | E::InstallAtLogin(id) => return *id,
            E::Chat(id, ..) | E::ReadScreen(id, _) | E::Dictate(id, _) | E::Speak(id, _) => return *id,
            _ => continue,
        }
    }
    panic!("No work effect in {effects:?}");
}

fn ready_with(health: MindHealth) -> CreatureStateMachine {
    let mut state = CreatureStateMachine::new();
    let id = effect_id(&state.send(Ev::FindMind));
    state.send(Ev::Found(id, Ok(health)));
    state
}
fn ready() -> CreatureStateMachine { ready_with(fed()) }

fn signing_in() -> (CreatureStateMachine, i64) {
    let mut state = ready_with(hungry());
    let id = effect_id(&state.send(Ev::SignIn));
    state.send(Ev::LoginStarted(id, Ok(code())));
    (state, id)
}

#[track_caller]
fn start_listening(state: &mut CreatureStateMachine, mode: TalkMode) -> i64 {
    let id = effect_id(&state.send(Ev::KeyDown(mode)));
    assert_eq!(state.send(Ev::Authorized(id, HearingPermission::Allowed)), vec![E::StartEars(id)]);
    state.send(Ev::EarsStarted(id, true));
    id
}

fn reply(text: &str) -> MindReply {
    MindReply { text: text.into(), senses: BTreeMap::from([("voice".to_string(), "Hi.".to_string())]), session_id: Some("conversation".into()), raw: text.into(), agent_logs: String::new() }
}
fn hello() -> MindReply { reply("Hello.") }

#[track_caller]
fn notice_wake(effects: &[CreatureEffect]) -> CreatureWake {
    let timers: Vec<CreatureWake> = effects.iter().filter_map(|effect| {
        if let E::Wait(seconds, W::Notice(id)) = effect {
            assert_eq!(*seconds, 8.0);
            return Some(W::Notice(*id));
        }
        None
    }).collect();
    assert_eq!(timers.len(), 1, "Exactly one eight-second notice timeout");
    timers.first().copied().unwrap_or(W::Notice(-1))
}

fn poll(status: &str) -> Result<LoginProgress, CreatureFailure> { Ok(LoginProgress::new(status)) }
fn first_action(state: &CreatureStateMachine) -> Option<&str> {
    state.presentation.need.as_ref().and_then(|n| n.opts.first()).and_then(|o| o.action.as_deref())
}
fn need_id(state: &CreatureStateMachine) -> Option<&str> { state.presentation.need.as_ref().map(|n| n.id.as_str()) }

/// The Swift test's whole-word, any-case search for machine words.
#[track_caller]
fn assert_plain(words: &str) {
    let machine = ["kernel", "launchd", "plist", "json", "http", "https", "port", "socket", "token", "process", "pid", "405"];
    let lower = words.to_lowercase();
    let found = lower.split(|c: char| !(c.is_alphanumeric() || c == '_')).find(|w| machine.contains(w));
    assert!(found.is_none(), "{words}");
}

#[test]
fn sign_in_without_mind_finds_before_starting() {
    let mut state = CreatureStateMachine::new();
    let find = effect_id(&state.send(Ev::SignIn));
    assert_eq!(state.presentation.need.as_ref().unwrap().opts[0].label, "Cancel sign-in", "said, and it can be stopped");
    assert!(state.presentation.line.starts_with("Finding my mind, then"));
    state.send(Ev::FindingProgress(find));
    assert!(state.presentation.line.contains("The first time can take a while"));
    let login = effect_id(&state.send(Ev::Found(find, Ok(hungry()))));
    assert_eq!(state.send(Ev::LoginStarted(login, Ok(code()))),
               vec![E::ShowCode(code()), E::Wait(2.0, W::Poll(login))]);
    assert!(state.presentation.line.contains(&code().code));
}

#[test]
fn only_successful_poll_can_feed() {
    let (mut state, mut id) = signing_in();
    assert_eq!(state.send(Ev::LoginConfirmed(id, Ok(fed()))), NONE);
    let pending = state.send(Ev::LoginPolled(id, poll("pending")));
    assert_eq!(pending, vec![E::Wait(2.0, W::Poll(id))]);
    assert!(state.presentation.hungry);
    assert!(state.presentation.line.contains(&code().code));
    assert_eq!(state.send(Ev::LoginPolled(id, poll("success"))), vec![E::ConfirmLogin(id)]);
    state.send(Ev::LoginConfirmed(id, Ok(MindHealth::new("ok", "", "", 0).copilot("no_access"))));
    assert!(state.presentation.hungry);
    assert!(state.presentation.line.contains("Enable Copilot"));

    (state, id) = signing_in();
    state.send(Ev::LoginPolled(id, poll("ok")));
    assert!(state.presentation.hungry, "A successful poll still needs a confirming health read");
    let done = state.send(Ev::LoginConfirmed(id, Ok(fed())));
    assert!(done.contains(&E::RestoreClipboard));
    assert_eq!(state.presentation.posture, Posture::Idle);
    assert!(!state.presentation.hungry);
}

#[test]
fn login_failures_have_distinct_next_steps() {
    for (progress, words) in [
        (LoginProgress::new("expired"), "expired"),
        (LoginProgress::new("error").error("Login failed: access_denied"), "cancelled"),
        (LoginProgress::new("error").error("NO_COPILOT_ACCESS:owner"), "Enable Copilot"),
        (LoginProgress::new("error").error("Something unfamiliar"), "GitHub couldn't finish"),
    ] {
        let (mut state, id) = signing_in();
        let effects = state.send(Ev::LoginPolled(id, Ok(progress)));
        assert!(state.presentation.line.contains(words), "{}", state.presentation.line);
        assert_eq!(first_action(&state), Some("creature:sign-in"));
        assert!(effects.contains(&E::RestoreClipboard));
    }
}

#[test]
fn lost_login_restarts_once_instead_of_calling_it_expired() {
    let (mut state, id) = signing_in();
    let lost = LoginProgress::new("expired").error("No login in progress");
    assert_eq!(state.send(Ev::LoginPolled(id, Ok(lost.clone()))), vec![E::RestoreClipboard, E::StartLogin(id)]);
    state.send(Ev::LoginStarted(id, Ok(code())));
    assert!(state.send(Ev::LoginPolled(id, Ok(lost))).contains(&E::RestoreClipboard));
    assert!(state.presentation.line.contains("expired"));
}

#[test]
fn needs_appear_without_mind_and_immediately_after_sign_in() {
    let cards = vec![
        Need::new("door", "Beam wants to add a reminder.", vec![NeedOption::new("Allow once")]).source("doors"),
        Need::new("local", "Let me hear you.", vec![NeedOption::new("Open the setting")]).source("openrappter"),
        Need::new("helper", "May I edit this?", vec![NeedOption::new("Yes")]).source("claude-code"),
    ];
    for health in [hungry(), fed()] {
        let mut state = ready_with(health);
        for card in &cards {
            state.send(Ev::NeedsChanged(vec![card.clone()]));
            assert_eq!(need_id(&state), Some(card.id.as_str()));
        }
    }
    let mut state = CreatureStateMachine::new();
    state.send(Ev::NeedsChanged(cards.clone()));
    assert_eq!(need_id(&state), Some("door"), "Even a mind-less creature can ask for approval");
    let (mut signing, id) = signing_in();
    signing.send(Ev::NeedsChanged(cards));
    signing.send(Ev::LoginPolled(id, poll("ok")));
    signing.send(Ev::LoginConfirmed(id, Ok(fed())));
    assert_eq!(need_id(&signing), Some("door"), "No timer tick is necessary");
}

#[test]
fn repeat_sign_in_restores_code_and_can_cancel() {
    let (mut state, id) = signing_in();
    // An ask while signing in goes out for an offline answer; the code card stays.
    let asked = state.send(Ev::Submit(TalkMode::Ask, "Hello".into()));
    let chat = asked.iter().find_map(|e| if let E::Chat(i, ..) = e { Some(*i) } else { None }).expect("asks still get an answer while signing in");
    state.send(Ev::Replied(chat, Ok(MindReply { text: "Offline hello".into(), senses: Default::default(), session_id: None, raw: String::new(), agent_logs: String::new() })));
    assert!(state.presentation.line.contains("Offline hello"));
    state.send(Ev::Spoken(chat)); state.send(Ev::Wake(W::Rest(chat))); state.send(Ev::DismissLine);
    assert!(state.presentation.need.as_ref().map(|n| n.title.contains(&code().code)).unwrap_or(false), "Hunger must not erase the active code");
    assert_eq!(state.send(Ev::SignIn), vec![E::ShowCode(code())]);
    let card = state.presentation.need.clone().unwrap();
    let effects = state.send(Ev::Answer(card.clone(), card.opts.last().unwrap().clone()));
    assert!(effects.contains(&E::Cancel(CreatureLane::Login)));
    assert!(effects.contains(&E::RestoreClipboard));
    assert_eq!(state.presentation.posture, Posture::Idle);
    assert_eq!(state.send(Ev::Wake(W::Poll(id))), NONE, "No more polls after cancel");
    assert_eq!(state.send(Ev::LoginConfirmed(id, Ok(fed()))), NONE, "Late completions cannot feed a cancelled flow");
}

#[test]
fn shutdown_cancels_sign_in_and_restores_clipboard() {
    let (mut state, _) = signing_in();
    let effects = state.send(Ev::Shutdown);
    assert!(effects.contains(&E::Cancel(CreatureLane::Login)));
    assert!(effects.contains(&E::RestoreClipboard));
    assert_eq!(state.send(Ev::SignIn), NONE);
}

#[test]
fn release_during_permission_never_starts_ears() {
    let mut state = ready();
    let id = effect_id(&state.send(Ev::KeyDown(TalkMode::Ask)));
    state.send(Ev::KeyUp(TalkMode::Ask));
    let granted = state.send(Ev::Authorized(id, HearingPermission::Allowed));
    assert_eq!(granted, vec![E::Wait(8.0, notice_wake(&granted))]);
    assert_eq!(state.presentation.posture, Posture::Idle);
    let next = start_listening(&mut state, TalkMode::Ask);
    assert_ne!(id, next);
    assert_eq!(state.presentation.posture, Posture::Listening);
}

#[test]
fn release_during_audio_start_stops_it_immediately() {
    let mut state = ready();
    let id = effect_id(&state.send(Ev::KeyDown(TalkMode::Ask)));
    state.send(Ev::Authorized(id, HearingPermission::Allowed));
    state.send(Ev::KeyUp(TalkMode::Ask));
    assert_eq!(state.send(Ev::EarsStarted(id, true)), vec![E::StopEars(id)]);
    state.send(Ev::Heard(id, "".into()));
    assert_eq!(state.presentation.posture, Posture::Idle);
}

#[test]
fn old_rest_cannot_collapse_new_listen_or_card() {
    let mut state = ready();
    let ask = effect_id(&state.send(Ev::Submit(TalkMode::Ask, "Hello".into())));
    state.send(Ev::Replied(ask, Ok(hello())));
    assert_eq!(state.send(Ev::Spoken(ask)), vec![E::Wait(2.0, W::Rest(ask))]);
    let listen = start_listening(&mut state, TalkMode::Ask);
    state.send(Ev::Partial(listen, "The new words".into()));
    state.send(Ev::Wake(W::Rest(ask)));
    assert_eq!(state.presentation.posture, Posture::Listening);
    assert_eq!(state.presentation.line, "The new words");
    let card = Need::new("choice", "Can I write a note?", vec![NeedOption::new("Yes")]);
    state.send(Ev::NeedsChanged(vec![card.clone()]));
    state.send(Ev::KeyUp(TalkMode::Ask)); state.send(Ev::Heard(listen, "".into()));
    assert_eq!(need_id(&state), Some(card.id.as_str()));
    state.send(Ev::Wake(W::Rest(ask)));
    assert_eq!(need_id(&state), Some(card.id.as_str()));
}

#[test]
fn only_one_question_can_be_in_flight() {
    let mut state = ready();
    let first = effect_id(&state.send(Ev::Submit(TalkMode::Ask, "First question".into())));
    assert_eq!(state.send(Ev::Submit(TalkMode::Ask, "Second question".into())), NONE);
    assert_eq!(state.presentation.posture, Posture::Thinking);
    state.send(Ev::Replied(first, Ok(reply("First answer"))));
    assert_eq!(state.history.iter().map(|h| h["content"].as_str()).collect::<Vec<_>>(), ["First question", "First answer"]);
    let _ = start_listening(&mut state, TalkMode::Ask);
    assert_eq!(state.send(Ev::Replied(first, Ok(reply("Late duplicate")))), NONE);
    assert_eq!(state.history.len(), 2);
}

#[test]
fn blocked_states_have_dismiss_and_setting_actions() {
    for permission in [HearingPermission::Microphone, HearingPermission::Speech] {
        let mut state = ready();
        let id = effect_id(&state.send(Ev::KeyDown(TalkMode::Ask)));
        state.send(Ev::Authorized(id, permission));
        let need = state.presentation.need.clone().unwrap();
        assert_eq!(state.presentation.posture, Posture::NeedsYou);
        assert!(need.opts.first().unwrap().action.as_ref().unwrap().starts_with("open:"));
        state.send(Ev::Answer(need.clone(), need.opts.last().unwrap().clone()));
        assert_eq!(state.presentation.posture, Posture::Idle);
        assert!(!state.presentation.expanded);
    }
    for mode in [TalkMode::Dictate, TalkMode::Screen] {
        let mut state = ready();
        let id = effect_id(&state.send(Ev::Submit(mode, "Do this".into())));
        state.send(if mode == TalkMode::Dictate { Ev::Dictated(id, false) } else { Ev::ScreenRead(id, Err(CreatureFailure::Unavailable)) });
        let need = state.presentation.need.clone().unwrap();
        assert!(need.opts.first().unwrap().action.as_ref().unwrap().starts_with("open:"));
        state.send(Ev::Later(need));
        assert_eq!(state.presentation.posture, Posture::Idle);
    }
}

#[test]
fn failed_lookup_retries_with_clock_and_still_has_working_button() {
    let mut state = CreatureStateMachine::new();
    let id = effect_id(&state.send(Ev::FindMind));
    let failed = state.send(Ev::Found(id, Err(CreatureFailure::Unavailable)));
    assert_eq!(failed, vec![E::Wait(30.0, W::Retry(id))]);
    assert!(state.presentation.need.is_none(), "no 'find my mind' card: it keeps looking quietly");
    let retry = effect_id(&state.send(Ev::Wake(W::Retry(id))));
    assert!(retry > id);
    state.send(Ev::Found(retry, Ok(fed())));
    assert_eq!(state.presentation.posture, Posture::Idle);
    assert_eq!(state.send(Ev::Wake(W::Retry(id))), NONE);
}

#[test]
fn a_missing_mind_shows_no_card_and_asking_still_goes_through() {
    let mut state = CreatureStateMachine::new();
    let id = effect_id(&state.send(Ev::FindMind));
    state.send(Ev::Found(id, Err(CreatureFailure::Unavailable)));
    assert!(state.presentation.need.is_none());
    assert_eq!(state.presentation.posture, Posture::Idle);
    // The ask is sent anyway; with no mind the driver answers without a model.
    let sent = state.send(Ev::Submit(TalkMode::Ask, "What time is it?".into()));
    assert!(sent.iter().any(|e| matches!(e, E::Chat(..))), "{sent:?}");
    assert!(state.presentation.need.is_none());
}

#[test]
fn unreachable_mind_mid_ask_leaves_no_card() {
    let mut state = ready();
    let id = effect_id(&state.send(Ev::Submit(TalkMode::Ask, "Question".into())));
    state.send(Ev::Replied(id, Err(CreatureFailure::Unavailable)));
    assert!(state.presentation.need.is_none());
}

#[test]
fn failed_sign_in_reattaches_before_retry() {
    let mut state = ready_with(hungry());
    let id = effect_id(&state.send(Ev::SignIn));
    state.send(Ev::LoginStarted(id, Err(CreatureFailure::Unavailable)));
    assert!(!state.presentation.line.contains("Is it running"));
    assert!(state.presentation.line.contains("Press Sign in"));
    let find = effect_id(&state.send(Ev::SignIn));
    assert!(state.presentation.line.starts_with("Finding my mind, then"), "{}", state.presentation.line);
    let login = effect_id(&state.send(Ev::Found(find, Ok(hungry()))));
    assert_ne!(login, id);
    state.send(Ev::LoginStarted(login, Ok(code())));
    assert!(state.presentation.line.contains(&code().code));
}

#[test]
fn login_setup_failure_shows_plain_recovery() {
    let mut state = ready();
    let id = effect_id(&state.send(Ev::InstallAtLogin));
    state.send(Ev::InstalledAtLogin(id, Err(CreatureFailure::Unavailable)));
    let need = state.presentation.need.clone().unwrap();
    assert_eq!(state.presentation.posture, Posture::NeedsYou);
    assert!(need.title.contains("Choose Try again"));
    assert_eq!(need.opts.first().and_then(|o| o.action.as_deref()), Some("creature:install-login"));
    assert!(!need.title.contains("Couldn't set that up:"));
    let retry = effect_id(&state.send(Ev::Answer(need.clone(), need.opts[0].clone())));
    assert_ne!(retry, id);
}

#[test]
fn missing_apple_tools_has_install_action_without_retry_loop() {
    let mut state = CreatureStateMachine::new();
    let id = effect_id(&state.send(Ev::FindMind));
    let failed = state.send(Ev::Found(id, Err(CreatureFailure::ToolsMissing)));
    assert_eq!(failed, NONE);
    let need = state.presentation.need.clone().unwrap();
    assert_eq!(need.opts.first().map(|o| o.label.as_str()), Some("Install"));
    assert_eq!(state.send(Ev::Answer(need.clone(), need.opts[0].clone())), vec![E::InstallTools]);
    assert_eq!(state.send(Ev::Wake(W::Retry(id))), NONE);
}

#[test]
fn every_permission_has_correct_setting_and_dismissal() {
    for (permission, pane) in [
        (Permission::Microphone, "Microphone"), (Permission::Speech, "SpeechRecognition"),
        (Permission::Typing, "Accessibility"), (Permission::Screen, "ScreenCapture"), (Permission::Texts, "AllFiles"),
    ] {
        let card = CreatureStateMachine::permission_card(permission);
        assert_eq!(card.opts[0].label, "Open the setting");
        assert_eq!(card.opts[0].action,
                   Some(format!("open:x-apple.systempreferences:com.apple.preference.security?Privacy_{pane}")));
        assert_eq!(card.opts.last().map(|o| o.label.as_str()), Some("Not now"));
        assert!(card.title.contains("Choose Open the setting"));
        let mut state = ready();
        state.send(Ev::NeedsChanged(vec![card.clone()]));
        let effects = state.send(Ev::Answer(card.clone(), card.opts[0].clone()));
        assert!(effects.contains(&E::Open(card.opts[0].action.as_ref().unwrap()[5..].to_string())));
        assert_eq!(state.presentation.posture, Posture::Idle);
    }
}

#[test]
fn dictation_and_screen_use_their_own_injected_effects() {
    let mut state = ready();
    let dictate = effect_id(&state.send(Ev::Submit(TalkMode::Dictate, "Write these words".into())));
    assert_eq!(state.send(Ev::Dictated(dictate, true)), vec![E::Wait(1.0, W::Rest(dictate))]);
    state.send(Ev::Wake(W::Rest(dictate)));
    assert_eq!(state.presentation.posture, Posture::Idle);
    let screen = effect_id(&state.send(Ev::Submit(TalkMode::Screen, "Explain this".into())));
    let effects = state.send(Ev::ScreenRead(screen, Ok("A picture of a cat".into())));
    let Some(E::Chat(id, message, _, _)) = effects.first() else { panic!("Expected a screen question") };
    assert_eq!(*id, screen);
    assert!(message.contains("A picture of a cat"));
    assert!(message.contains("Explain this"));
}

#[test]
fn history_stays_ordered_and_bounded_across_eleven_questions() {
    let mut state = ready();
    for n in 0..11 {
        let id = effect_id(&state.send(Ev::Submit(TalkMode::Ask, format!("Question {n}"))));
        state.send(Ev::Replied(id, Ok(reply(&format!("Answer {n}")))));
        state.send(Ev::Spoken(id)); state.send(Ev::Wake(W::Rest(id)));
    }
    assert_eq!(state.history.len(), 20);
    assert_eq!(state.history.first().and_then(|h| h.get("content")).map(String::as_str), Some("Question 1"));
    assert_eq!(state.history.last().and_then(|h| h.get("content")).map(String::as_str), Some("Answer 10"));
    assert_eq!(state.session_id.as_deref(), Some("conversation"));
}

#[test]
fn needs_you_always_has_action_and_no_machine_words() {
    let mut cases: Vec<CreatureStateMachine> = vec![];
    cases.push(ready_with(hungry())); cases.push(signing_in().0);
    let mut help = ready(); help.send(Ev::ShowHelp); cases.push(help);
    for connected in [true, false] {
        let mut state = ready();
        state.send(Ev::ConnectedHelper(connected));
        cases.push(state);
    }
    for state in &cases {
        assert_eq!(state.presentation.posture, Posture::NeedsYou);
        assert!(!state.presentation.need.as_ref().map(|n| n.opts.is_empty()).unwrap_or(true));
        assert_plain(&state.presentation.line);
    }
    let mut state = ready();
    let id = effect_id(&state.send(Ev::Submit(TalkMode::Ask, "What is a kernel HTTP port?".into())));
    assert_eq!(state.presentation.line, "What is a kernel HTTP port?");
    let effects = state.send(Ev::Replied(id, Ok(MindReply {
        text: "The kernel process uses a socket, token and JSON.".into(),
        senses: BTreeMap::from([("voice".to_string(), "HTTP port 405".to_string())]), session_id: None, raw: "".into(), agent_logs: String::new() })));
    assert_eq!(state.presentation.line, "The kernel process uses a socket, token and JSON.");
    let Some(E::Speak(_, spoken)) = effects.first() else { panic!("Expected speech") };
    assert_eq!(spoken, "HTTP port 405");
}

// Companion pieces: a suggestion's "ask:" button asks, and a suggestion never hides a sign-in card.
#[test]
fn a_suggestion_button_that_asks_sends_the_question() {
    let mut state = ready();
    let n = Need::new("checkin-1", "Good morning", vec![NeedOption::new("Yes").rec().action("ask:Help me pick one thing."), NeedOption::new("Not today")]).source("checkin");
    state.send(Ev::NeedsChanged(vec![n.clone()]));
    let effects = state.send(Ev::Answer(n.clone(), n.opts[0].clone()));
    assert!(matches!(effects.first(), Some(E::Answer(..))));
    assert!(effects.iter().any(|e| matches!(e, E::Chat(_, m, ..) if m.starts_with("Help me pick one thing."))), "{effects:?}");
    let plain = state.send(Ev::Answer(n.clone(), n.opts[1].clone()));
    assert!(!plain.iter().any(|e| matches!(e, E::Chat(..))));
}

#[test]
fn a_suggestion_never_hides_the_sign_in_card() {
    let mut state = ready_with(hungry());
    state.send(Ev::NeedsChanged(vec![Need::new("f1", "Which deadline?", vec![NeedOption::new("A").action("a"), NeedOption::new("B")]).source("follow-up")]));
    assert_eq!(state.presentation.need.as_ref().map(|n| n.id.as_str()), Some("creature:mind"));
    let mut fine = ready();
    fine.send(Ev::NeedsChanged(vec![Need::new("f1", "Which deadline?", vec![NeedOption::new("A").action("a"), NeedOption::new("B")]).source("follow-up")]));
    assert_eq!(fine.presentation.need.as_ref().map(|n| n.id.as_str()), Some("f1"));
}

#[test]
fn the_final_reply_is_spoken_when_the_ask_started_by_voice() {
    let mut state = ready();
    let listen = start_listening(&mut state, TalkMode::Ask);
    state.send(Ev::KeyUp(TalkMode::Ask));
    state.send(Ev::Heard(listen, "What time is it?".into()));
    let out = state.send(Ev::Replied(listen, Ok(hello())));
    assert!(out.iter().any(|e| matches!(e, E::Speak(..))), "{out:?}");
    assert!(state.asked_by_voice(listen), "a spoken ask gets a spoken answer, even with the voice switched off");
    let typed = effect_id(&state.send(Ev::Submit(TalkMode::Ask, "Hello".into())));
    state.send(Ev::Replied(typed, Ok(hello())));
    assert!(!state.asked_by_voice(typed), "a typed ask stays quiet unless the voice is on");
}

// Never signed in: an ask still goes out (the driver answers offline), and the sign-in card stays one quiet way in.
#[test]
fn an_ask_before_signing_in_goes_to_the_offline_answers() {
    let mut state = ready_with(hungry());
    let effects = state.send(Ev::Submit(TalkMode::Ask, "what is taking up space on my drive".into()));
    assert!(effects.iter().any(|e| matches!(e, E::Chat(_, m, ..) if m.starts_with("what is taking up space on my drive"))), "{effects:?}");
    assert!(!effects.iter().any(|e| matches!(e, E::Speak(_, w) if w.contains("hasn't been sent"))), "{effects:?}");
    assert!(!state.presentation.line.contains("hasn't been sent"));
}

#[test]
fn a_sign_in_waits_at_most_ten_minutes() {
    let mut state = ready_with(hungry());
    let effects = state.send(Ev::SignIn);
    let id = effect_id(&effects);
    assert!(effects.contains(&E::Wait(LOGIN_LIMIT_SECONDS, W::GiveUp(id))), "a wall-clock limit starts with the sign-in");
    assert!(LOGIN_LIMIT_SECONDS <= 600.0);
    state.send(Ev::Wake(W::GiveUp(id)));
    assert_ne!(need_id(&state), Some("creature:signing-in"), "the waiting card is cleared");
    assert!(state.presentation.line.contains("Press Sign in"));
}

#[test]
fn talking_while_it_thinks_adds_to_the_question_and_a_slip_of_the_key_loses_nothing() {
    let mut state = ready();
    let first = effect_id(&state.send(Ev::Submit(TalkMode::Ask, "Plan my Friday".into())));
    let listen = start_listening(&mut state, TalkMode::Ask);
    assert_eq!(state.send(Ev::Replied(first, Ok(reply("The old answer")))), NONE, "the answer on its way is dropped");
    state.send(Ev::KeyUp(TalkMode::Ask));
    let asked = state.send(Ev::Heard(listen, "without the dentist".into()));
    assert!(asked.iter().any(|e| matches!(e, E::Chat(_, q, _, _) if q.contains("Plan my Friday") && q.contains("without the dentist"))), "{asked:?}");
    // Only touched: the same question goes on.
    let id = match state.send(Ev::KeyDown(TalkMode::Ask)).last() { Some(E::Authorize(id)) => *id, e => panic!("{e:?}") };
    state.send(Ev::KeyUp(TalkMode::Ask));
    let again = state.send(Ev::Authorized(id, HearingPermission::Allowed));
    assert!(again.iter().any(|e| matches!(e, E::Chat(_, q, _, _) if q.contains("Plan my Friday"))), "{again:?}");
}

#[test]
fn what_is_said_over_the_answer_is_the_next_question_and_stop_is_only_quiet() {
    let mut state = ready();
    let first = effect_id(&state.send(Ev::Submit(TalkMode::Ask, "Plan my week".into())));
    assert_eq!(state.send(Ev::CutIn("too early".into())), NONE, "nothing is being said yet");
    state.send(Ev::Replied(first, Ok(reply("A long answer"))));
    let asked = state.send(Ev::CutIn("what about tomorrow".into()));
    let id = asked.iter().find_map(|e| match e { E::Chat(id, q, _, _) if q.contains("what about tomorrow") => Some(*id), _ => None }).expect("asked");
    assert!(state.asked_by_voice(id), "and it is answered aloud");
    state.send(Ev::Replied(id, Ok(reply("Free."))));
    let quiet = state.send(Ev::CutIn("".into()));
    assert!(quiet.contains(&E::StopVoice) && !quiet.iter().any(|e| matches!(e, E::Chat(..))), "{quiet:?}");
}

/// steady.rs asks this to know whether the card on screen can still be answered.
#[test]
fn a_card_still_waits_while_it_talks_and_behind_another() {
    let card = |id: &str| Need::new(id, id, vec![NeedOption::new("Allow"), NeedOption::new("Not now")]);
    let mut state = ready();
    state.send(Ev::NeedsChanged(vec![card("b"), card("a")]));
    assert_eq!(state.presentation.waiting, ["b", "a"]);
    let mut idea = card("idea"); idea.source = Some("habit".into());
    state.send(Ev::NeedsChanged(vec![card("b"), idea, card("a")]));
    assert!(state.presentation.waiting.contains(&"idea".to_string()) && state.presentation.asking == ["b", "a"], "a suggestion asks for no answer");
    state.send(Ev::NeedsChanged(vec![card("b"), card("a")]));
    state.send(Ev::Submit(TalkMode::Ask, "Hello".into()));
    assert!(state.presentation.need.is_none() && state.presentation.waiting == ["b", "a"]);
    state.send(Ev::Later(card("a")));
    assert_eq!(state.presentation.waiting, ["b"]);
    let (mut signing, _) = signing_in();
    signing.send(Ev::NeedsChanged(vec![card("b")]));
    assert_eq!(signing.presentation.waiting, ["b", "creature:signing-in"], "its own card can be pressed too");
}

#[test]
fn its_own_card_can_be_pressed_with_another_before_it_and_says_when_it_changed() {
    use openrappter::steady::{keep, meant, Kept};
    let other = Need::new("b", "b", vec![NeedOption::new("Allow"), NeedOption::new("Not now")]);
    // "I can't think yet": Sign in works, whatever came before it meanwhile.
    let mut hungry = ready_with(self::hungry());
    let drawn = hungry.presentation.need.clone().unwrap();
    assert_eq!(drawn.id, "creature:mind");
    hungry.send(Ev::NeedsChanged(vec![other.clone()]));
    let now = &hungry.presentation;
    assert_eq!(now.need.as_ref().unwrap().id, "b");
    assert_eq!(meant(Some(&drawn), now.need.as_ref(), &now.waiting).unwrap().id, "creature:mind");
    assert!(!hungry.send(Ev::Answer(drawn.clone(), drawn.opts[0].clone())).is_empty(), "the press does something");
    // What stands in the window, refresh after refresh, as both windows do it.
    let seen = |state: &CreatureStateMachine, shown: &Need| { let mut v = state.presentation.clone(); let k = keep(&mut v, Some(shown), true); (v.need.unwrap(), k) };
    // After "Sign in" comes the sign-in, not the other card's "Allow"; then its code, in the same place.
    let mut state = ready_with(self::hungry());
    state.send(Ev::NeedsChanged(vec![other.clone()]));
    let id = effect_id(&state.send(Ev::Answer(drawn.clone(), drawn.opts[0].clone())));
    let (early, k) = seen(&state, &drawn);
    assert_eq!((early.id.as_str(), k), ("creature:signing-in", Kept::GoesOn));
    assert_eq!(seen(&state, &early), (early.clone(), Kept::Stays), "drawn once, then still");
    state.send(Ev::LoginStarted(id, Ok(code())));
    let (late, k) = seen(&state, &early);
    assert!(late.id == early.id && late.title.contains("ABCD-1234") && k == Kept::Stays, "{late:?}");
    let mut away = state.presentation.clone();
    assert_eq!(keep(&mut away, Some(&late), false), Kept::No, "nobody looks: the first in line is shown");
    assert_eq!(away.need.unwrap().id, "b");
    // It fails: why, in the same place. Sign in again looks for the mind first, and that is their sign-in too.
    state.send(Ev::Wake(CreatureWake::GiveUp(id)));
    let (failed, k) = seen(&state, &late);
    assert_eq!((failed.id.as_str(), k), ("creature:sign-in", Kept::GoesOn));
    let find = effect_id(&state.send(Ev::Answer(failed.clone(), failed.opts[0].clone())));
    let (again, _) = seen(&state, &failed);
    assert!(again.id == "creature:signing-in" && again.title.starts_with("Finding my mind"), "{again:?}");
    // The other card goes meanwhile: this one stays, with its Cancel.
    let mut alone = state.clone();
    alone.send(Ev::NeedsChanged(vec![]));
    let (still, _) = seen(&alone, &again);
    assert_eq!(still, again);
    alone.send(Ev::Answer(still.clone(), still.opts[0].clone()));
    assert!(!alone.send(Ev::Found(find, Ok(self::hungry()))).iter().any(|e| matches!(e, E::StartLogin(_))));
    // The mind is not found: why, in the same place, for as long as nobody presses; then Sign in looks again.
    for failure in [CreatureFailure::Unavailable, CreatureFailure::ToolsMissing] {
        let mut lost = state.clone();
        lost.send(Ev::Found(find, Err(failure)));
        let (why, k) = seen(&lost, &again);
        assert_eq!((why.id.as_str(), k), (if failure == CreatureFailure::ToolsMissing { "creature:tools" } else { "creature:sign-in" }, Kept::GoesOn));
        lost.send(Ev::Wake(W::Retry(find)));
        assert_eq!(seen(&lost, &why), (why.clone(), Kept::Stays));
        assert_eq!(meant(Some(&why), lost.presentation.need.as_ref(), &lost.presentation.waiting), Some(why.clone()));
        if failure == CreatureFailure::ToolsMissing { continue; }
        assert!(lost.send(Ev::Answer(why.clone(), why.opts[0].clone())).iter().any(|e| matches!(e, E::FindMind(_))));
        assert_eq!(seen(&lost, &why).0.id, "creature:signing-in");
    }
    // Its Cancel is a real one: no sign-in starts once the mind is found, and the other card may come.
    let mut cancelled = state.clone();
    cancelled.send(Ev::Answer(again.clone(), again.opts[0].clone()));
    assert_eq!(seen(&cancelled, &again).0.id, "b");
    assert!(!cancelled.send(Ev::Found(find, Ok(self::hungry()))).iter().any(|e| matches!(e, E::StartLogin(_))));
    assert!(state.send(Ev::Found(find, Ok(self::hungry()))).iter().any(|e| matches!(e, E::StartLogin(_))));
    assert!(seen(&state, &again).0.title.starts_with("Getting your sign-in code"));
}

/// "I can't find my mind" stood until somebody pressed something, also long after the mind was back.
#[test]
fn a_mind_that_comes_back_takes_its_card_away() {
    let looks = |effects: &[E]| effects.iter().find_map(|e| if let E::FindMind(id) = e { Some(*id) } else { None });
    let waits = |effects: &[E]| effects.iter().find_map(|e| if let E::Wait(_, W::Retry(id)) = e { Some(*id) } else { None });
    let mut lost = CreatureStateMachine::new();
    let first = looks(&lost.send(Ev::SignIn)).unwrap();
    let again = waits(&lost.send(Ev::Found(first, Err(CreatureFailure::Unavailable)))).unwrap();
    let card = lost.presentation.need.clone().unwrap();
    assert!(card.title.starts_with("I can't find my mind"), "{card:?}");
    // It looks behind the card, and as long as the mind is gone nothing on the screen changes.
    let look = looks(&lost.send(Ev::Wake(W::Retry(again)))).expect("it looks with a card in front");
    assert_eq!(lost.presentation.need.as_ref(), Some(&card));
    assert_eq!(looks(&lost.send(Ev::Wake(W::Retry(look)))), None, "one look at a time");
    let next = waits(&lost.send(Ev::Found(look, Err(CreatureFailure::Unavailable)))).expect("and again later");
    assert_eq!(lost.presentation.need.as_ref(), Some(&card));
    let look = looks(&lost.send(Ev::Wake(W::Retry(next)))).unwrap();
    // Back and signed in: the card goes. Back and signed out: it stays, with the next step.
    let mut out = lost.clone();
    lost.send(Ev::Found(look, Ok(fed())));
    assert!(lost.presentation.ready);
    let over = lost.presentation.need.clone().unwrap();
    assert_eq!((over.id.as_str(), over.title.as_str()), (card.id.as_str(), "I'm ready now."), "in its own place, or the Mac's small window keeps the old words");
    assert!(over.only_tells() && !card.only_tells());
    lost.send(Ev::Answer(over.clone(), over.opts[0].clone()));
    assert!(lost.presentation.need.is_none());
    let later = waits(&out.send(Ev::Found(look, Ok(self::hungry())))).unwrap();
    let next = out.presentation.need.clone().unwrap();
    assert!(next.id == card.id && next.title.starts_with("My mind is back"), "{next:?}");
    // Signed in somewhere else meanwhile: it asks for no sign-in any more.
    let mut elsewhere = out.clone();
    let look = looks(&elsewhere.send(Ev::Wake(W::Retry(later)))).unwrap();
    elsewhere.send(Ev::Found(look, Ok(fed())));
    assert_eq!(elsewhere.presentation.need.as_ref().map(|n| n.title.as_str()), Some("I'm ready now."));
    // With somebody's question in front, nothing is said about it later.
    let mut busy = out.clone();
    busy.send(Ev::NeedsChanged(vec![Need::new("choice", "Can I write a note?", vec![NeedOption::new("Yes")])]));
    let look = looks(&busy.send(Ev::Wake(W::Retry(later)))).unwrap();
    busy.send(Ev::Found(look, Ok(fed())));
    busy.send(Ev::NeedsChanged(vec![]));
    assert!(busy.presentation.need.is_none() && busy.presentation.ready);
    assert!(out.send(Ev::Answer(next.clone(), next.opts[0].clone())).iter().any(|e| matches!(e, E::StartLogin(_))));
    // Pressed while it looks behind the card: their look is the one that counts.
    let mut pressed = CreatureStateMachine::new();
    let first = looks(&pressed.send(Ev::SignIn)).unwrap();
    let again = waits(&pressed.send(Ev::Found(first, Err(CreatureFailure::Unavailable)))).unwrap();
    let quiet = looks(&pressed.send(Ev::Wake(W::Retry(again)))).unwrap();
    let theirs = looks(&pressed.send(Ev::Answer(card.clone(), card.opts[0].clone()))).unwrap();
    assert!(pressed.send(Ev::Found(quiet, Ok(self::hungry()))).is_empty());
    assert!(pressed.send(Ev::Found(theirs, Ok(self::hungry()))).iter().any(|e| matches!(e, E::StartLogin(_))));
}
