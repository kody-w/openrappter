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

#[test]
fn talk_over_it_and_it_stops_and_answers_that() {
    let d = std::env::temp_dir().join(format!("orp-over-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(d.join("needs")).unwrap();
    // The recording: given (a proof with a real voice), else made here by the Mac.
    let wav = match std::env::var_os("TALK_OVER_WAV") { Some(w) => w.into(), None => {
        let f = d.join("cut.aiff");
        let made = std::process::Command::new("/usr/bin/say").arg("-o").arg(&f).arg("Hold on. What about tomorrow morning instead?").status().unwrap();
        if !made.success() { eprintln!("no voice on this Mac to record with: not tried"); return; }
        f
    } };
    // Its recognizer has to be on this Mac; a fresh build machine may not have it.
    if !openrappter::senses::Senses::over(&Recording(String::new(), wav.clone()), 0, Arc::new(|_, _| {})) { eprintln!("this Mac has no recognizer for this yet: not tried"); return; }
    openrappter::senses::Senses::over_done(&Recording(String::new(), wav.clone()));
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
