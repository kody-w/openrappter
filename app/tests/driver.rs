//! The creature run for real, with a pretend mind: it finds the mind, answers a typed question, saves the talk,
//! shows a card from the box and writes the person's answer.
use openrappter::creature::*;
use openrappter::driver::*;
use openrappter::needs::{Need, NeedOption};
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

struct Pretend;
impl MindLink for Pretend {
    fn find(&self) -> Result<MindHealth, CreatureFailure> { Ok(MindHealth::new("ok", "1", "pretend", 3)) }
    fn chat(&self, message: &str, _: Option<&str>, _: &[BTreeMap<String, String>]) -> Result<MindReply, CreatureFailure> {
        Ok(MindReply { text: format!("You said: {message}"), senses: BTreeMap::new(), session_id: Some("s1".into()), raw: String::new(), agent_logs: String::new() })
    }
}
fn until(what: &str, mut ok: impl FnMut() -> bool) { let t = Instant::now(); while !ok() { assert!(t.elapsed() < Duration::from_secs(30), "never happened: {what}"); std::thread::sleep(Duration::from_millis(50)); } }

#[test]
fn the_creature_answers_a_typed_question_and_a_card() {
    let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos() % 1_000_000_000;
    let d = std::env::temp_dir().join(format!("dr-{n}")); let (needs, chats) = (d.join("needs"), d.join("chats")); std::fs::create_dir_all(&needs).unwrap();
    let changes = Arc::new(AtomicUsize::new(0)); let c2 = changes.clone();
    let creature = Driver::start(Arc::new(Pretend), needs.clone(), chats.clone(), Arc::new(move || { c2.fetch_add(1, Ordering::Relaxed); }));
    until("the mind is found", || changes.load(Ordering::Relaxed) >= 2 && creature.view().posture == Posture::Idle);
    creature.send(CreatureEvent::Submit(TalkMode::Ask, "hello there".into()));
    until("the answer shows", || creature.view().line.contains("You said: hello there"));
    let day: serde_json::Value = serde_json::from_slice(&std::fs::read(std::fs::read_dir(&chats).unwrap().next().unwrap().unwrap().path()).unwrap()).unwrap();
    assert_eq!(day["turns"].as_array().unwrap().len(), 2, "one question and one answer saved");
    assert_eq!(day["turns"][0]["content"], "hello there"); assert_eq!(day["turns"][1]["role"], "assistant");
    let card = Need::new("pick-1", "Tidy the folders?", vec![NeedOption::new("Yes").rec().action("yes"), NeedOption::new("No").action("no")]).source("x").created(n as f64);
    std::fs::write(needs.join("pick-1.json"), serde_json::to_vec(&card).unwrap()).unwrap();
    until("the card shows", || creature.view().need.map(|n| n.id == "pick-1").unwrap_or(false));
    creature.send(CreatureEvent::Answer(card.clone(), card.opts[0].clone()));
    until("the answer is written", || needs.join("pick-1.answer.json").exists());
    until("the card goes away", || creature.view().need.map(|n| n.id != "pick-1").unwrap_or(true));
}

#[test]
fn the_icon_shows_one_look_at_a_time() {
    use openrappter::creature::Mood as Own;
    let mut v = CreaturePresentation::default();
    assert_eq!(look(&v, true, false), Look::Asleep);
    v.no_mind = true; assert_eq!(look(&v, true, false), Look::Hungry); v.no_mind = false;
    v.hungry = true;
    v.need = Some(Need::new("creature:retry-mind", "I couldn't reach my mind.", vec![NeedOption::new("Find my mind")])); assert_eq!(look(&v, true, false), Look::Hungry, "its own can't-think card is hunger");
    v.need = Some(Need::new("b", "Allow?", vec![NeedOption::new("Yes")])); assert_eq!(look(&v, true, false), Look::NeedsYou, "someone else's card still needs you");
    v.hungry = false;
    v.mood = Some((Own::Proud, "done".into())); assert_eq!(look(&v, true, false), Look::Proud, "proud first, for its 5 seconds");
    assert_eq!(look(&v, false, false), Look::NeedsYou, "then the card it brought");
    v.need = None; v.mood = Some((Own::Busy, "errand".into())); assert_eq!(look(&v, true, false), Look::Busy);
    v.posture = Posture::Thinking; assert_eq!(look(&v, true, false), Look::Thinking);
    v.posture = Posture::Speaking; assert_eq!(look(&v, true, false), Look::Speaking);
    v.posture = Posture::Listening; assert_eq!(look(&v, true, false), Look::Listening);
}

#[test]
fn the_dino_moves_unless_motion_is_reduced() {
    assert_eq!(title(Look::Thinking, 0, None, (0, None), false), "\u{1F996}\u{1F4AD}");
    assert_eq!(title(Look::Thinking, 1_600, None, (0, None), false), "\u{1F996}\u{1F914}", "a new frame every 1.5 s");
    assert_eq!(title(Look::Thinking, 1_600, None, (0, None), true), "\u{1F996}\u{1F4AD}", "Reduce Motion keeps the first frame");
    assert_eq!(title(Look::NeedsYou, 9_000, None, (0, None), false), "\u{1F996}", "just the dino: no alarm and no words in the bar");
    assert_eq!(title(Look::Asleep, 1_600, None, (0, None), false), "\u{1F996}\u{1F4A4}", "asleep holds one frame");
    assert_eq!(title(Look::Asleep, 0, Some("\u{1F440}\u{1F996}"), (0, None), false), "\u{1F440}\u{1F996}", "little life shows when it comes");
    assert_eq!(title(Look::Asleep, 0, Some("\u{1F440}\u{1F996}"), (0, None), true), "\u{1F996}\u{1F4A4}", "no little life with Reduce Motion");
    assert_eq!(title(Look::Asleep, 0, None, (1, Some(100)), false), "\u{1F996}\u{2728}", "a poke is happy");
    assert_eq!(title(Look::Asleep, 0, None, (5, Some(100)), false), "\u{1F996}\u{1F389}", "every fifth poke is excited");
    assert_eq!(title(Look::Asleep, 0, None, (1, Some(2_000)), false), "\u{1F996}\u{1F4A4}", "then it settles");
    assert_eq!(title(Look::NeedsYou, 0, None, (5, Some(100)), false), "\u{1F996}\u{1F389}", "it plays even while a card waits");
    let mut v = CreaturePresentation::default();
    assert_eq!(look(&v, false, true), Look::Speaking, "still speaking while its answer is open");
    v.need = Some(Need::new("job-1", "Done.", vec![NeedOption::new("Thanks")]).source("openrappter-jobs"));
    assert_eq!(look(&v, false, false), Look::Content, "a job's receipt is quiet, not needs you");
    v.need = Some(Need::new("accounts-went-1", "1 waiting job went out. Its answer is ready.", vec![NeedOption::new("Open").action("open:/x"), NeedOption::new("Thanks").action("accounts:thanks:")]).source("openrappter-accounts"));
    assert_eq!(look(&v, false, false), Look::Content, "waiting jobs that went out are good news, not needs you");
}

#[test]
fn little_life_comes_now_and_then_never_on_a_beat() {
    for seed in [1u64, 42, 7_777, 123_456_789] {
        assert!(little_life(19_999, seed).is_none(), "nothing in the first 20 s");
        let moments: Vec<u128> = (0..400_000u128).step_by(250).filter(|&t| little_life(t, seed).is_some() && !little_life(t.saturating_sub(250), seed).is_some()).collect();
        assert!(moments.len() >= 4, "it does something every 20 to 90 s (seed {seed}: {moments:?})");
        let gaps: Vec<u128> = moments.windows(2).map(|w| w[1] - w[0]).collect();
        assert!(gaps.iter().all(|g| (20_000..=92_250).contains(g)), "gaps stay within 20 to 90 s (+2 s look): {gaps:?}");
        assert!(gaps.windows(2).any(|w| w[0] != w[1]), "the rhythm is not a beat: {gaps:?}");
    }
}

#[test]
fn the_creature_perches_just_under_the_notch() {
    // A 14-inch MacBook Pro: 1512 x 982 points, menu bar 33 high, notch from 662 to 850.
    let (x, y) = perch_origin((0.0, 0.0, 1512.0, 982.0), Some((662.0, 850.0)), 33.0, (60.0, 26.0));
    assert_eq!((x, y), (726.0, 923.0), "centred on the notch, its top touching the bottom of the bar");
    // No notch: centred under the bar.
    assert_eq!(perch_origin((0.0, 0.0, 1440.0, 900.0), None, 24.0, (60.0, 26.0)), (690.0, 850.0));
    // A second screen to the right: placed on that screen.
    assert_eq!(perch_origin((1512.0, 0.0, 1920.0, 1080.0), None, 24.0, (60.0, 26.0)).0, 1512.0 + 930.0);
    // Never off the edge.
    assert_eq!(perch_origin((0.0, 0.0, 800.0, 600.0), Some((0.0, 20.0)), 24.0, (60.0, 26.0)).0, 0.0);
}

#[test]
fn ear_sits_in_the_menu_bar_beside_the_notch_never_below_it() {
    use openrappter::driver::ear_frame;
    // 14-inch MacBook Pro: 1512 wide, notch from 662 to 850, menu bar 33 tall.
    let (x, y, w, h) = ear_frame((0.0, 0.0, 1512.0, 982.0), 850.0, 33.0, 64.0, 12.0);
    assert_eq!((x, w), (838.0, 64.0));          // tucked 12 under the notch's right edge
    assert_eq!((y, h), (982.0 - 33.0, 33.0));   // exactly the menu bar strip: nothing below it, so no app window is covered
    // never runs off the screen's right edge
    assert_eq!(ear_frame((0.0, 0.0, 900.0, 600.0), 890.0, 24.0, 64.0, 12.0).0, 836.0);
}

/// A real proof, run by hand (`--ignored`): the real creature, the real voice server on this computer, the real
/// speakers. Only the mind is pretend. The throwaway home is the only place anything is written.
#[test]
#[ignore]
fn the_creature_says_aloud_what_an_ai_is_doing() {
    let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos() % 1_000_000_000;
    let d = std::env::temp_dir().join(format!("dr-voice-{n}")); let (needs, chats) = (d.join("needs"), d.join("chats"));
    std::fs::create_dir_all(&needs).unwrap(); std::fs::create_dir_all(d.join("doing")).unwrap();
    std::fs::write(d.join("voice.json"), "{}").unwrap();
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs_f64();
    std::fs::write(d.join("doing/w1.json"), format!(r#"{{"tool":"claude","working":true,"helpers":2,"seen":{now}}}"#)).unwrap();
    let _creature = Driver::start(Arc::new(Pretend), needs, chats, Arc::new(|| {}));
    let t = Instant::now();
    let said = loop {
        let r = openrappter::record::read_since(&d, 3600.0);
        if let Some(e) = r.events.iter().find(|e| e.kind == "voice") { break e.what.clone(); }
        assert!(t.elapsed() < Duration::from_secs(300), "nothing was said in five minutes");
        std::thread::sleep(Duration::from_millis(500));
    };
    println!("RECORD: {said}");
    assert!(said.contains("Claude Code is working, 2 helpers."), "{said}");   // heard, or dropped as late with the reason
}

/// A real proof, run by hand (`--ignored`): the real creature in a throwaway home reads the real Pulse step log.
#[test]
#[ignore]
fn the_creature_shows_what_the_controllers_did() {
    let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos() % 1_000_000_000;
    let d = std::env::temp_dir().join(format!("dr-act-{n}")); let (needs, chats) = (d.join("needs"), d.join("chats"));
    std::fs::create_dir_all(&needs).unwrap();
    let _c = Driver::start(Arc::new(Pretend), needs.clone(), chats, Arc::new(|| {}));
    let t = Instant::now();
    let note = loop {
        if let Some(e) = std::fs::read_dir(&needs).unwrap().flatten().find(|e| { let n = e.file_name().to_string_lossy().to_string(); n.starts_with("activity-") && !n.ends_with(".answer.json") }) { break std::fs::read_to_string(e.path()).unwrap(); }
        assert!(t.elapsed() < Duration::from_secs(30), "no note in 30 s");
        std::thread::sleep(Duration::from_millis(300));
    };
    println!("NOTE: {note}");
    assert!(note.contains("Your controllers right now"));
}

/// A mind that is up but not signed in. `device` = it can do the GitHub device sign-in; `pending` = the sign-in never finishes.
struct Hungry { device: bool, pending: bool, signed: std::sync::atomic::AtomicBool }
impl Hungry { fn new(device: bool, pending: bool) -> Self { Self { device, pending, signed: Default::default() } } }
impl MindLink for Hungry {
    fn find(&self) -> Result<MindHealth, CreatureFailure> {
        Ok(MindHealth::new(if self.signed.load(Ordering::Relaxed) { "ok" } else { "unauthenticated" }, "1", "pretend", 3))
    }
    fn chat(&self, message: &str, _: Option<&str>, _: &[BTreeMap<String, String>]) -> Result<MindReply, CreatureFailure> {
        Ok(MindReply { text: format!("Offline answer: {message}"), senses: BTreeMap::new(), session_id: None, raw: String::new(), agent_logs: String::new() })
    }
    fn start_login(&self) -> Result<LoginCode, CreatureFailure> {
        if self.device { Ok(LoginCode::new("ABCD-1234", "https://github.com/login/device")) } else { Err(CreatureFailure::Unavailable) }
    }
    fn login_progress(&self) -> Result<LoginProgress, CreatureFailure> {
        if !self.device { return Err(CreatureFailure::Unavailable); }
        if self.pending { return Ok(LoginProgress { status: "pending".into(), error: None }); }
        self.signed.store(true, Ordering::Relaxed);
        Ok(LoginProgress { status: "success".into(), error: None })
    }
}
fn hungry_creature(link: Hungry) -> Driver {
    let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
    let d = std::env::temp_dir().join(format!("drl-{n}")); let needs = d.join("needs"); std::fs::create_dir_all(&needs).unwrap();
    let creature = Driver::start(Arc::new(link), needs, d.join("chats"), Arc::new(|| {}));
    until("the mind is found hungry", || creature.view().hungry);
    creature
}
fn card_id(c: &Driver) -> String { c.view().need.map(|n| n.id).unwrap_or_default() }

#[test]
fn sign_in_shows_the_code_then_the_mind_is_ready() {
    let creature = hungry_creature(Hungry::new(true, false));
    creature.send(CreatureEvent::SignIn);
    until("the code card shows the code", || creature.view().need.map(|n| n.title.contains("ABCD-1234")).unwrap_or(false));
    until("signed in and ready", || !creature.view().hungry && card_id(&creature) != "creature:signing-in");
}

#[test]
fn sign_in_the_mind_cannot_do_clears_to_a_plain_how_to() {
    let creature = hungry_creature(Hungry::new(false, false));
    creature.send(CreatureEvent::SignIn);
    until("the waiting card clears to a how-to", || { let v = creature.view();
        v.need.map(|n| n.id != "creature:signing-in" && n.title.contains("sign in")).unwrap_or(false) });
}

#[test]
fn an_ask_while_signing_in_gets_an_offline_answer() {
    let creature = hungry_creature(Hungry::new(true, true));
    creature.send(CreatureEvent::SignIn);
    until("the code card shows", || creature.view().need.map(|n| n.title.contains("ABCD-1234")).unwrap_or(false));
    creature.send(CreatureEvent::Submit(TalkMode::Ask, "plan my week".into()));
    until("an offline answer, not a refusal", || creature.view().line.contains("Offline answer: plan my week"));
    assert!(!creature.view().line.contains("Finish signing in"));
}

/// Signed out at start, signed in elsewhere later: the first look says unauthenticated, every later look says ok.
struct SignsInLater(AtomicUsize);
impl MindLink for SignsInLater {
    fn find(&self) -> Result<MindHealth, CreatureFailure> {
        if self.0.fetch_add(1, Ordering::SeqCst) == 0 { Ok(MindHealth::new("unauthenticated", "1", "pretend", 3)) } else { Ok(MindHealth::new("ok", "1", "pretend", 3)) }
    }
    fn chat(&self, message: &str, _: Option<&str>, _: &[BTreeMap<String, String>]) -> Result<MindReply, CreatureFailure> {
        Ok(MindReply { text: format!("You said: {message}"), senses: BTreeMap::new(), session_id: Some("s1".into()), raw: String::new(), agent_logs: String::new() })
    }
}
fn hungry_card(v: &CreaturePresentation) -> bool { v.need.as_ref().map(|n| n.id == "creature:mind").unwrap_or(false) }
fn scratch(tag: &str) -> (std::path::PathBuf, std::path::PathBuf) {
    let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos() % 1_000_000_000;
    let d = std::env::temp_dir().join(format!("dr-{tag}-{n}")); let (needs, chats) = (d.join("needs"), d.join("chats")); std::fs::create_dir_all(&needs).unwrap(); (needs, chats)
}

#[test]
fn signing_in_elsewhere_clears_the_hungry_card_after_an_ask() {
    let (needs, chats) = scratch("hungry-ask");
    let creature = Driver::start_with_recheck(Arc::new(SignsInLater(AtomicUsize::new(0))), needs, chats, Arc::new(|| {}), 3600.0);
    until("the can't-think card shows", || hungry_card(&creature.view()));
    creature.send(CreatureEvent::Submit(TalkMode::Ask, "hello there".into()));
    until("the answer shows", || creature.view().line.contains("You said: hello there"));
    until("the can't-think card goes away", || !hungry_card(&creature.view()) && !creature.view().hungry);
}

#[test]
fn signing_in_elsewhere_clears_the_hungry_card_with_no_ask() {
    let (needs, chats) = scratch("hungry-wait");
    let creature = Driver::start_with_recheck(Arc::new(SignsInLater(AtomicUsize::new(0))), needs, chats, Arc::new(|| {}), 0.3);
    until("the can't-think card shows", || hungry_card(&creature.view()));
    until("the can't-think card goes away by itself", || !hungry_card(&creature.view()) && !creature.view().hungry);
}

/// A mind with no clock: it would guess "9:43 PM" and counts every time it is asked.
struct Guesser(Arc<AtomicUsize>);
impl MindLink for Guesser {
    fn find(&self) -> Result<MindHealth, CreatureFailure> { Ok(MindHealth::new("ok", "1", "pretend", 3)) }
    fn chat(&self, _: &str, _: Option<&str>, _: &[BTreeMap<String, String>]) -> Result<MindReply, CreatureFailure> {
        self.0.fetch_add(1, Ordering::Relaxed);
        Ok(MindReply { text: "It's 9:43 PM.".into(), senses: BTreeMap::new(), session_id: Some("s1".into()), raw: String::new(), agent_logs: String::new() })
    }
}

#[test]
fn the_time_comes_from_the_clock_even_with_a_mind() {
    let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos() % 1_000_000_000;
    let d = std::env::temp_dir().join(format!("dr-clock-{n}")); let (needs, chats) = (d.join("needs"), d.join("chats")); std::fs::create_dir_all(&needs).unwrap();
    let (calls, changes) = (Arc::new(AtomicUsize::new(0)), Arc::new(AtomicUsize::new(0))); let c2 = changes.clone();
    let creature = Driver::start(Arc::new(Guesser(calls.clone())), needs, chats, Arc::new(move || { c2.fetch_add(1, Ordering::Relaxed); }));
    until("the mind is found", || changes.load(Ordering::Relaxed) >= 2 && creature.view().posture == Posture::Idle);
    let before = clock_words().0.to_string();
    creature.send(CreatureEvent::Submit(TalkMode::Ask, "what time is it?".into()));
    until("the time shows", || creature.view().line.starts_with("It's "));
    let after = clock_words().0.to_string();
    let line = creature.view().line;
    assert!(line == format!("It's {before}.") || line == format!("It's {after}."), "the device clock, not the guess: {line}");
    assert!(!line.contains("9:43 PM") || before == "9:43 PM", "never the mind's guess");
    assert_eq!(calls.load(Ordering::Relaxed), 0, "the mind is never asked the time");
    creature.send(CreatureEvent::Submit(TalkMode::Ask, "what is the date today".into()));
    until("the date shows", || creature.view().line.starts_with("Today is "));
    assert_eq!(calls.load(Ordering::Relaxed), 0, "nor the date");
    creature.send(CreatureEvent::Submit(TalkMode::Ask, "plan my week".into()));
    until("the mind answers", || calls.load(Ordering::Relaxed) == 1);
    until("its answer shows", || creature.view().line.contains("9:43 PM"));
}

#[test]
fn the_clock_answers_only_whole_time_asks() {
    let now = ("8:22 AM", "Wednesday, December 9");
    assert_eq!(openrappter::still::clock("What time is it?", now).as_deref(), Some("It's 8:22 AM."));
    assert_eq!(openrappter::still::clock("what's the date", now).as_deref(), Some("Today is Wednesday, December 9."));
    assert_eq!(openrappter::still::clock("what time is the meeting", now), None);
    assert_eq!(openrappter::still::clock("is today a good day to ship", now), None);
    let home = std::env::temp_dir().join(format!("dr-clock-home-{}", std::process::id()));
    assert!(matches!(openrappter::companion::before_ask(&home, "what time is it?\n\nAnswer in under 100 words."), openrappter::companion::Turn::Local(t) if t.starts_with("It's ")));
    assert!(matches!(openrappter::companion::before_ask(&home, "plan my week"), openrappter::companion::Turn::Mind(_)));
}

/// Hands that remember what they were asked to do, with a pretend clipboard.
#[derive(Default)]
struct Recorded { pages: Mutex<Vec<String>>, files: Mutex<Vec<std::path::PathBuf>>, clip: Mutex<Option<String>>, slow: Duration }
impl Hands for Recorded {
    fn open_page(&self, url: &str) { self.pages.lock().unwrap().push(url.into()); }
    fn show_file(&self, path: &std::path::Path) { self.files.lock().unwrap().push(path.into()); }
    fn clipboard(&self) -> Option<String> { std::thread::sleep(self.slow); self.clip.lock().unwrap().clone() }
    fn set_clipboard(&self, text: &str) -> bool { *self.clip.lock().unwrap() = Some(text.into()); true }
}
use std::sync::Mutex;

#[test]
fn sign_in_opens_github_copies_the_code_and_puts_the_clipboard_back() {
    let hands = Arc::new(Recorded::default());
    *hands.clip.lock().unwrap() = Some("what the person had copied, café 🦖\n".into());
    let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
    let d = std::env::temp_dir().join(format!("drh-{n}")); let needs = d.join("needs"); std::fs::create_dir_all(&needs).unwrap();
    let creature = Driver::start_full(Arc::new(Hungry::new(true, false)), needs, d.join("chats"), Arc::new(|| {}), 3600.0, hands.clone());
    until("the mind is found hungry", || creature.view().hungry);
    creature.send(CreatureEvent::SignIn);
    until("GitHub's sign-in page was opened", || hands.pages.lock().unwrap().iter().any(|u| u == "https://github.com/login/device"));
    until("signed in and ready", || !creature.view().hungry && card_id(&creature) != "creature:signing-in");
    until("the clipboard is put back exactly", || hands.clipboard().as_deref() == Some("what the person had copied, café 🦖\n"));
}

#[test]
fn the_open_github_button_opens_the_page_again() {
    let hands = Arc::new(Recorded::default());
    let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
    let d = std::env::temp_dir().join(format!("drb-{n}")); let needs = d.join("needs"); std::fs::create_dir_all(&needs).unwrap();
    let creature = Driver::start_full(Arc::new(Hungry::new(true, true)), needs, d.join("chats"), Arc::new(|| {}), 3600.0, hands.clone());
    until("the mind is found hungry", || creature.view().hungry);
    creature.send(CreatureEvent::SignIn);
    until("the code card shows", || card_id(&creature) == "creature:signing-in" && creature.view().need.map(|n| n.title.contains("ABCD-1234")).unwrap_or(false));
    assert_eq!(hands.clipboard().as_deref(), Some("ABCD-1234"));
    let before = hands.pages.lock().unwrap().len();
    let card = creature.view().need.unwrap();
    let button = card.opts.iter().find(|o| o.label == "Open GitHub").cloned().expect("an Open GitHub button");
    creature.send(CreatureEvent::Answer(card, button));
    until("pressing Open GitHub opens the page", || hands.pages.lock().unwrap().len() > before);
}

#[test]
fn open_only_opens_web_pages_and_shows_files_never_runs_them() {
    let hands = Recorded::default();
    assert!(open_for(&hands, "https://github.com/kody-w/openrappter"));
    let here = std::env::temp_dir();
    assert!(open_for(&hands, &here.display().to_string()));
    assert!(!open_for(&hands, "http://example.com/plain"));
    assert!(!open_for(&hands, "javascript:alert(1)"));
    assert!(!open_for(&hands, "relative/path"));
    assert!(!open_for(&hands, "/no/such/thing/anywhere.app"));
    assert_eq!(*hands.pages.lock().unwrap(), vec!["https://github.com/kody-w/openrappter".to_string()]);
    assert_eq!(*hands.files.lock().unwrap(), vec![here]);
}

#[test]
fn a_sign_in_code_never_opens_a_page_off_github() {
    let hands = Recorded::default();
    let mut kept = None;
    show_code(&hands, &LoginCode::new("WXYZ-0000", "https://evil.example/login"), &mut kept);
    assert!(hands.pages.lock().unwrap().is_empty());
    assert_eq!(hands.clipboard().as_deref(), Some("WXYZ-0000"));
    *hands.clip.lock().unwrap() = Some("copied after".into());
    restore_clipboard(&hands, Some("WXYZ-0000"), &mut kept);
    assert_eq!(hands.clipboard().as_deref(), Some("copied after"), "a newer copy is never undone");
}

#[test]
fn the_code_card_names_the_page_and_the_code_in_plain_words() {
    let creature = hungry_creature(Hungry::new(true, true));
    creature.send(CreatureEvent::SignIn);
    until("the card names the code and the page", || creature.view().need.map(|n| n.title.contains("ABCD-1234") && n.title.contains("github.com/login/device")).unwrap_or(false));
}

/// A mind whose sign-in code points at a page that is not GitHub's.
struct OffGithub;
impl MindLink for OffGithub {
    fn find(&self) -> Result<MindHealth, CreatureFailure> { Ok(MindHealth::new("unauthenticated", "1", "pretend", 3)) }
    fn chat(&self, m: &str, _: Option<&str>, _: &[BTreeMap<String, String>]) -> Result<MindReply, CreatureFailure> {
        Ok(MindReply { text: m.into(), senses: BTreeMap::new(), session_id: None, raw: String::new(), agent_logs: String::new() })
    }
    fn start_login(&self) -> Result<LoginCode, CreatureFailure> { Ok(LoginCode::new("EVIL-0001", "https://evil.example/login/device")) }
}

#[test]
fn a_code_for_a_page_that_is_not_githubs_is_never_shown() {
    let hands = Arc::new(Recorded::default());
    let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
    let d = std::env::temp_dir().join(format!("dre-{n}")); let needs = d.join("needs"); std::fs::create_dir_all(&needs).unwrap();
    let creature = Driver::start_full(Arc::new(OffGithub), needs, d.join("chats"), Arc::new(|| {}), 3600.0, hands.clone());
    until("the mind is found hungry", || creature.view().hungry);
    creature.send(CreatureEvent::SignIn);
    until("it says how to sign in instead", || creature.view().need.map(|n| n.title.contains("can't get a sign-in code")).unwrap_or(false));
    assert!(!creature.view().need.map(|n| n.title.contains("evil")).unwrap_or(false));
    assert!(hands.pages.lock().unwrap().is_empty() && hands.clipboard().is_none());
}

#[test]
fn a_slow_clipboard_never_holds_up_the_code_card() {
    let hands = Arc::new(Recorded { slow: Duration::from_secs(3), ..Default::default() });
    let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
    let d = std::env::temp_dir().join(format!("drs-{n}")); let needs = d.join("needs"); std::fs::create_dir_all(&needs).unwrap();
    let creature = Driver::start_full(Arc::new(Hungry::new(true, true)), needs, d.join("chats"), Arc::new(|| {}), 3600.0, hands.clone());
    until("the mind is found hungry", || creature.view().hungry);
    let t = Instant::now();
    creature.send(CreatureEvent::SignIn);
    until("the code card shows", || card_id(&creature) == "creature:signing-in" && creature.view().need.map(|n| n.title.contains("ABCD-1234")).unwrap_or(false));
    assert!(t.elapsed() < Duration::from_secs(2), "the card waited for the clipboard: {:?}", t.elapsed());
}

#[test]
fn ready_is_seen_from_any_thread_only_once_the_mind_is_signed_in() {
    let (needs, chats) = { let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos(); let d = std::env::temp_dir().join(format!("drr-{n}")); (d.join("needs"), d.join("chats")) };
    std::fs::create_dir_all(&needs).unwrap();
    let ok = Driver::start(Arc::new(Pretend), needs, chats, Arc::new(|| {}));
    let probe = ok.ready_probe();
    until("a signed-in mind is ready", || probe());
    let hungry = hungry_creature(Hungry::new(true, true));
    std::thread::sleep(Duration::from_millis(300));
    assert!(!hungry.ready_probe()(), "a mind that is not signed in is not ready");
}

/// Which agents ran is kept with the answer (Shared Presents): the saved chat says what was done, not only what was said.
#[test]
fn saved_answer_keeps_which_agents_ran() {
    let d = std::env::temp_dir().join(format!("orp-logs-{}-{}", std::process::id(), SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
    save_turn_from(&d, None, "remember the checkpoint", "Saved.", false, "[ManageMemory] stored");
    save_turn(&d, None, "hello", "Hi.");
    let (day, _) = stamp_for_tests();
    let doc: serde_json::Value = serde_json::from_slice(&std::fs::read(d.join(format!("openrappter-{day}.json"))).unwrap()).unwrap();
    let t = doc["turns"].as_array().unwrap();
    assert_eq!(t[1]["agent_logs"], "[ManageMemory] stored");
    assert!(t[3].get("agent_logs").is_none(), "no agents ran, so nothing is claimed");
    let _ = std::fs::remove_dir_all(&d);
}

/// A mind that takes its time: it is found once the test lets it.
struct Slow(Arc<std::sync::atomic::AtomicBool>);
impl MindLink for Slow {
    fn find(&self) -> Result<MindHealth, CreatureFailure> {
        while !self.0.load(Ordering::Relaxed) { std::thread::sleep(Duration::from_millis(20)); }
        Pretend.find()
    }
    fn chat(&self, m: &str, s: Option<&str>, h: &[BTreeMap<String, String>]) -> Result<MindReply, CreatureFailure> { Pretend.chat(m, s, h) }
}

#[test]
fn a_long_look_for_the_mind_says_that_it_can_take_a_while() {
    let d = std::env::temp_dir().join(format!("drs-{}", SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
    std::fs::create_dir_all(d.join("needs")).unwrap();
    let found = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let creature = Driver::start(Arc::new(Slow(found.clone())), d.join("needs"), d.join("chats"), Arc::new(|| {}));
    until("it looks", || creature.view().line == "Finding my mind.");
    until("it says that this can take a while", || creature.view().line.contains("The first time can take a while"));
    found.store(true, Ordering::Relaxed);
    until("the mind is found, and the words go", || creature.view().posture == Posture::Idle && !creature.view().line.contains("take a while"));
}
