//! Talking over it, with a real recording and the Mac's own recognizer: it stops at once and answers what was said.
#![cfg(target_os = "macos")]
use openrappter::creature::{CreatureEvent, CreatureFailure, MindHealth, MindReply, TalkMode};
use openrappter::driver::{Driver, MindLink, NoHands};
use openrappter::senses::Recording;
use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const LONG: &str = "Your week is quiet. On Tuesday you have the dentist at nine, on Wednesday nothing at all, on Thursday lunch with the team, and on Friday the launch, which everybody has been waiting for since the summer.";

struct Mind(Mutex<Vec<(String, Instant)>>);
impl MindLink for Mind {
    fn find(&self) -> Result<MindHealth, CreatureFailure> { Ok(MindHealth::new("ok", "1", "m", 1)) }
    fn chat(&self, m: &str, _: Option<&str>, _: &[BTreeMap<String, String>]) -> Result<MindReply, CreatureFailure> {
        self.0.lock().unwrap().push((m.to_string(), Instant::now()));
        let text = if self.0.lock().unwrap().len() == 1 { LONG } else { "Tomorrow is free." }.to_string();
        Ok(MindReply { text: text.clone(), raw: text, ..Default::default() })
    }
}

fn wait(what: &str, secs: u64, f: impl Fn() -> bool) { let t = Instant::now(); while !f() { assert!(t.elapsed() < Duration::from_secs(secs), "waited for: {what}"); std::thread::sleep(Duration::from_millis(20)); } }

/// Somebody cutting in: a recording that was given (a proof with a real voice), else one made here by the Mac. None: this Mac
/// cannot make one, or has no recognizer for it.
fn recording(d: &std::path::Path) -> Option<std::path::PathBuf> {
    let wav: std::path::PathBuf = match std::env::var_os("TALK_OVER_WAV") { Some(w) => w.into(), None => {
        let f = d.join("cut.aiff");
        let made = std::process::Command::new("/usr/bin/say").arg("-o").arg(&f).arg("Hold on. What about tomorrow morning instead?").status().unwrap();
        if !made.success() { let _ = std::io::Write::write_all(&mut std::io::stderr(), b"NOT TRIED: no voice on this Mac to record with\n"); return None; }
        f
    } };
    if !openrappter::senses::Senses::over(&Recording(String::new(), wav.clone()), 1, Arc::new(|_, _| {})) { let _ = std::io::Write::write_all(&mut std::io::stderr(), b"NOT TRIED: this Mac has no recognizer for this yet\n"); return None; }
    openrappter::senses::Senses::over_done(&Recording(String::new(), wav.clone()));
    Some(wav)
}

/// The two hear with one recognizer: one after the other.
static ONE: Mutex<()> = Mutex::new(());

#[test]
fn talk_over_it_and_it_stops_and_answers_that() {
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let d = std::env::temp_dir().join(format!("orp-over-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(d.join("needs")).unwrap();
    let Some(wav) = recording(&d) else { return };
    let mind = Arc::new(Mind(Mutex::new(vec![])));
    let c = Driver::start_whole(mind.clone(), d.join("needs"), d.join("chats"), Arc::new(|| {}), 60.0, Arc::new(NoHands), Arc::new(Recording("what is my week like".into(), wav)));
    wait("its mind", 10, || c.view().ready);
    c.send(CreatureEvent::KeyDown(TalkMode::Ask));
    wait("listening", 5, || c.view().posture == openrappter::creature::Posture::Listening);
    c.send(CreatureEvent::KeyUp(TalkMode::Ask));
    wait("the first question", 5, || mind.0.lock().unwrap().len() == 1);
    wait("the question that cut in", 30, || mind.0.lock().unwrap().len() == 2);
    let asked = mind.0.lock().unwrap().clone();
    let took = asked[1].1.duration_since(asked[0].1);
    println!("asked {:?} after {took:?}; the whole answer takes {:.0} s to say", asked[1].0, LONG.split(' ').count() as f64 / 2.8);
    if std::env::var_os("TALK_OVER_WAV").is_none() { assert!(asked[1].0.to_lowercase().contains("tomorrow morning"), "{}", asked[1].0); }
    assert!(!asked[1].0.contains("dentist"));
    let _ = std::fs::remove_dir_all(&d);
}

/// The window's talk (thread_bridge::say_over): the reply to "say this" brings the next question and how far its voice came.
#[test]
fn the_window_is_told_what_was_said_over_its_voice() {
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let d = std::env::temp_dir().join(format!("orp-over-window-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let Some(wav) = recording(&d) else { return };
    let got = Arc::new(Mutex::new(String::new()));
    let g = got.clone();
    let sink: openrappter::thread_bridge::Sink = Box::new(move |js| *g.lock().unwrap() = js);
    let t = Instant::now();
    openrappter::thread_bridge::say_over(Arc::new(Recording(String::new(), wav)), d.clone(), LONG.into(), "7".into())(&sink);
    let js = got.lock().unwrap().clone();
    println!("{js} after {:?}", t.elapsed());
    if std::env::var_os("TALK_OVER_WAV").is_none() { assert!(js.to_lowercase().contains("tomorrow morning"), "{js}"); }
    assert!(js.contains("\"asked\"") && js.contains("\"heard\"") && t.elapsed() < Duration::from_secs(30), "{js}");
    let _ = std::fs::remove_dir_all(&d);
}

/// The line before ends a moment after the next has begun: the next one still hears.
#[test]
fn a_line_that_ends_does_not_make_the_next_one_deaf() {
    #[derive(Default)]
    struct Ears { on: Mutex<Option<openrappter::senses::Words>>, off: std::sync::atomic::AtomicUsize }
    impl openrappter::senses::Senses for Ears {
        fn may_hear(&self) -> openrappter::creature::HearingPermission { openrappter::creature::HearingPermission::Allowed }
        fn listen(&self, _: i64, _: openrappter::senses::Words) -> Result<(), openrappter::senses::Deaf> { Ok(()) }
        fn heard(&self, _: i64) -> String { String::new() }
        fn cancel(&self) {}
        fn type_words(&self, _: &str) -> bool { false }
        fn read_window(&self) -> Result<String, CreatureFailure> { Err(CreatureFailure::NothingToRead) }
        fn over(&self, _: i64, to: openrappter::senses::Words) -> bool { *self.on.lock().unwrap() = Some(to); true }
        fn over_done(&self) { *self.on.lock().unwrap() = None; self.off.fetch_add(1, std::sync::atomic::Ordering::SeqCst); }
    }
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let ears = Arc::new(Ears::default());
    let first = openrappter::driver::hear_over(ears.clone(), "one", |_, _| {});
    let second = openrappter::driver::hear_over(ears.clone(), "two", |_, _| {});
    assert_eq!(first(), None);
    let say = ears.on.lock().unwrap().clone().expect("the second still hears");
    say(0, "what about Friday".into());
    assert_eq!(second(), Some(Some("what about Friday".into())));
    assert_eq!(ears.off.load(std::sync::atomic::Ordering::SeqCst), 1);
}
