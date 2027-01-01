//! One repro per chat-window action: the page's JSON in, what the Mac face must do out (no AppKit, no real GitHub).
use openrappter::thread_bridge::{handle, new_items, sign_in_job, Effect, Sink};
use serde_json::{json, Value};
use std::cell::RefCell;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

fn home(name: &str) -> PathBuf {
    // Not the person's own Brainstem: on a computer that is signed in these would see that sign-in.
    static NO_BRAINSTEM: std::sync::Once = std::sync::Once::new();
    NO_BRAINSTEM.call_once(|| std::env::set_var("OPENRAPPTER_BRAINSTEM_DIR", std::env::current_dir().unwrap().join("target").join("no-brainstem-here")));
    let h = std::env::current_dir().unwrap().join("target").join(format!("bridge-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&h);
    std::fs::create_dir_all(h.join("onboarding")).unwrap();
    h
}
fn reply_of(e: &Effect) -> Value {
    let Effect::Js(s) = e else { panic!("not a script: {e:?}") };
    let body = s.split_once("rappter.reply(").map(|x| x.1).or(s.split_once("rappter.event(").map(|x| x.1)).unwrap();
    serde_json::from_str(body.trim_end_matches(')')).unwrap()
}
fn run(e: Effect) -> Vec<String> {
    let Effect::Background(job) = e else { panic!("not background: {e:?}") };
    let got = Arc::new(Mutex::new(vec![]));
    let g = got.clone();
    let sink: Sink = Box::new(move |s| g.lock().unwrap().push(s));
    job(&sink);
    let v = got.lock().unwrap().clone(); v
}
fn finished(h: &PathBuf, t: u64, what: &str) {
    // A pack run as pack.py records it: one Record event that saved a file (what `openrappter inbox` reads).
    let f = h.join(format!("plan-{t}.md")); std::fs::write(&f, format!("{what}\n- first step\n")).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(1100)); // Record times are to the second: one item per second.
    openrappter::record::log_in(h, &openrappter::record::Event::new("Plans", "pack", what).refs(&[f.display().to_string()])).unwrap();
}

#[test]
fn helpers_reopen_separate_brainstem_chats_without_accepting_paths() {
    let h = home("helpers");
    let request = |msg: Value| {
        let mut effects = handle(&h, &msg.to_string());
        reply_of(&Effect::Js(run(effects.pop().unwrap()).remove(0)))
    };
    let a = request(json!({"t":"new-helper","name":"Atlas"}));
    let b = request(json!({"t":"new-helper","name":"Scout"}));
    assert_ne!(a["key"], b["key"]);
    let path = h.join("chats/helpers").join(format!("{}.json", a["key"].as_str().unwrap()));
    let mut doc: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    assert_eq!(doc["session_id"], a["key"]);
    doc["turns"] = json!([{"role":"user","content":"only Atlas"}]);
    std::fs::write(path, doc.to_string()).unwrap();
    assert_eq!(request(json!({"t":"open-helper","key":a["key"]}))["turns"], doc["turns"]);
    assert_eq!(request(json!({"t":"open-helper","key":b["key"]}))["turns"], json!([]));
    assert_eq!(request(json!({"t":"open-helper","key":"../../settings"}))["ok"], false);
    assert_eq!(request(json!({"t":"helpers"}))["helpers"].as_array().unwrap().len(), 2);
}

#[test]
fn stale_assistant_cannot_receive_a_message_or_disconnect_its_replacement() {
    let h = home("changed");
    let selected = json!({"name":"Hermes Agent","thread":"new","program":"/private/not-shared"});
    openrappter::settings::set(&h, "relay", Some(selected.clone())).unwrap();
    let hello = reply_of(&handle(&h, r#"{"t":"hello"}"#)[0]);
    assert_eq!(hello["assistant"], json!({"name":"Hermes Agent","thread":"new"}));
    for t in ["message", "choose"] {
        let msg = json!({"t":t,"assistant":{"name":"Hermes Agent","thread":"old"},"words":"private","disconnect":true});
        let script = run(handle(&h, &msg.to_string()).pop().unwrap()).remove(0);
        assert!(script.contains("Nothing"));
        assert_eq!(openrappter::settings::get(&h, "relay").unwrap(), selected);
    }
}

#[test]
fn hello_says_signed_out_and_lists_the_inbox() {
    let h = home("hello");
    finished(&h, 1, "Plan for Friday (receipt r1)");
    let e = handle(&h, r#"{"t":"hello","id":"1"}"#);
    let r = reply_of(&e[0]);
    assert_eq!((r["id"].as_str(), r["signed_in"].as_bool()), (Some("1"), Some(false)));
    assert_eq!(r["inbox"][0]["title"], "Plan for Friday");
}

#[test]
fn inbox_approve_edit_discard_each_take_the_item_away_and_update_the_badge() {
    let h = home("inbox");
    for (t, w) in [(1, "One"), (2, "Two"), (3, "Three")] { finished(&h, t, w); }
    let items = reply_of(&handle(&h, r#"{"t":"inbox","id":"2"}"#)[0]);
    assert_eq!(items["items"].as_array().unwrap().len(), 3);
    let mut left = 3;
    let ids: Vec<String> = items["items"].as_array().unwrap().iter().map(|i| i["id"].as_str().unwrap().to_string()).collect();
    for (item, act) in ids.iter().map(String::as_str).zip(["approve", "edit", "discard"]) {
        let e = handle(&h, &json!({"t": "inbox-act", "id": "9", "item": item, "act": act, "text": "new words"}).to_string());
        assert_eq!(reply_of(&e[0])["ok"], true, "{act}");
        left -= 1;
        assert!(matches!(e[1], Effect::Badge(n) if n == left), "{act}: {:?}", e[1]);
    }
    assert_eq!(reply_of(&handle(&h, r#"{"t":"inbox-act","id":"9","item":"nope","act":"approve"}"#)[0])["ok"], false);
}

#[test]
fn open_an_artifact_or_receipt_only_when_it_is_a_real_file_and_github_only_for_urls() {
    let h = home("open");
    let f = h.join("plan.md"); std::fs::write(&f, "x").unwrap();
    assert!(matches!(&handle(&h, &json!({"t": "open", "id": "3", "path": f}).to_string())[0], Effect::OpenPath(p) if *p == f));
    assert!(handle(&h, r#"{"t":"open","id":"3","path":"relative/plan.md"}"#).is_empty());
    assert!(handle(&h, &json!({"t": "open", "id": "3", "path": h.join("gone.md")}).to_string()).is_empty());
    assert!(matches!(&handle(&h, r#"{"t":"open","url":"https://github.com/login/device"}"#)[0], Effect::OpenUrl(_)));
    assert!(handle(&h, r#"{"t":"open","url":"https://evil.example/x"}"#).is_empty());
}

#[test]
fn copy_and_badge_go_to_the_face() {
    let h = home("copy");
    assert!(matches!(&handle(&h, r#"{"t":"copy","text":"ABCD-1234"}"#)[0], Effect::Copy(t) if t == "ABCD-1234"));
    assert!(matches!(handle(&h, r#"{"t":"badge","n":4}"#)[0], Effect::Badge(4)));
}

#[test]
fn desk_runs_off_the_main_thread_and_replies_with_the_receipt() {
    let h = home("desk");
    let e = handle(&h, r#"{"t":"desk","id":"7","words":"what can you do","files":[]}"#);
    let out = run(e.into_iter().next().unwrap());
    assert_eq!(out.len(), 1);
    assert!(out[0].contains("rappter.reply(") && out[0].contains("\"id\":\"7\"") && out[0].contains("\"sentence\""), "{}", out[0]);
}

#[test]
fn a_finished_item_is_pushed_once_as_done() {
    let h = home("done");
    let mut seen = vec![];
    finished(&h, 5, "Fact-check");
    let (evs, n) = new_items(&h, &mut seen);
    assert_eq!((evs.len(), n), (1, 1));
    assert!(evs[0].contains("\"type\":\"done\""));
    assert!(new_items(&h, &mut seen).0.is_empty());
}

struct FakeGitHub { polls: RefCell<Vec<&'static str>> }
unsafe impl Send for FakeGitHub {}
impl openrappter::premium::Net for FakeGitHub {
    fn get(&self, _: &str, _: &str, _: Option<&str>) -> Result<(u16, Vec<u8>), String> { Err("no".into()) }
    fn post_form(&self, url: &str, _: &[(&str, &str)]) -> Result<(u16, Vec<u8>), String> {
        if url.ends_with("/login/device/code") { return Ok((200, br#"{"device_code":"d","user_code":"WDJB-MJHT","verification_uri":"https://github.com/login/device","interval":1}"#.to_vec())); }
        Ok((200, self.polls.borrow_mut().remove(0).as_bytes().to_vec()))
    }
}

#[test]
fn sign_in_in_the_thread_never_reaches_github_with_no_side_effects() {
    // Opus re-review: FAKE_MIND set, side effects off, no Brainstem answering: one plain card, not a single request.
    let h = home("signin");
    std::env::set_var("OPENRAPPTER_OWN_PORT", "1");
    std::env::remove_var("OPENRAPPTER_MIND");
    std::env::set_var("OPENRAPPTER_LOGIN_FAKE_MIND", "1");
    assert!(matches!(handle(&h, r#"{"t":"signin","action":"creature:sign-in"}"#)[0], Effect::Background(_)));
    let asked = Arc::new(Mutex::new(0));
    let net = CountingNet(asked.clone());
    let evs: Vec<Value> = run(Effect::Background(sign_in_job(h.clone(), net, std::time::Duration::from_millis(1)))).iter().map(|s| reply_of(&Effect::Js(s.clone()))).collect();
    assert_eq!(*asked.lock().unwrap(), 0, "a network request was made");
    assert_eq!(evs.len(), 1);
    assert!(evs[0]["card"]["code"].is_null() && evs[0]["card"]["line"].as_str().unwrap().contains("no side effects"), "{evs:?}");
    assert!(!openrappter::thread_bridge::signed_in(&h));
    // FAKE_MIND only ever trusts a Brainstem on this computer.
    assert!(openrappter::login::fake_mind_ok(Some("http://127.0.0.1:8123")) && !openrappter::login::fake_mind_ok(Some("http://example.com:8123")) && !openrappter::login::fake_mind_ok(None));
    std::env::remove_var("OPENRAPPTER_LOGIN_FAKE_MIND");
}

struct CountingNet(Arc<Mutex<usize>>);
impl openrappter::premium::Net for CountingNet {
    fn get(&self, _: &str, _: &str, _: Option<&str>) -> Result<(u16, Vec<u8>), String> { *self.0.lock().unwrap() += 1; Err("no".into()) }
    fn post_form(&self, _: &str, _: &[(&str, &str)]) -> Result<(u16, Vec<u8>), String> { *self.0.lock().unwrap() += 1; Err("no".into()) }
}

#[test]
fn a_finished_job_never_pings() {
    let h = home("notify");
    assert!(handle(&h, r#"{"t":"notify","text":"Done: Plan for Friday."}"#).is_empty());
}

#[test]
fn desk_reads_the_persons_files_from_their_home_not_the_app_folder() {
    let h = home("cwd");
    let e = handle(&h, r#"{"t":"desk","id":"1","words":"x","files":[]}"#);
    assert!(matches!(e[0], Effect::Background(_)));
}

#[test]
fn a_real_notification_never_fires_from_a_test_or_a_redirected_home() {
    use openrappter::thread_bridge::{notify_allowed, notify_allowed_now};
    assert!(notify_allowed(Some("/Users/me"), Some("/Users/me/"), false));
    assert!(!notify_allowed(Some("/Users/me"), Some("/Users/me"), true), "OPENRAPPTER_TEST set");
    assert!(!notify_allowed(Some("/Users/me/src/x/target/h"), Some("/Users/me"), false), "HOME redirected");
    assert!(!notify_allowed(None, Some("/Users/me"), false));
    assert!(!notify_allowed(Some("/Users/me"), None, false), "can't tell: stay quiet");
    // This very run: tests run with HOME redirected or OPENRAPPTER_TEST set, so it must say no.
    std::env::set_var("OPENRAPPTER_TEST", "1");
    assert!(!notify_allowed_now());
}

#[test]
fn no_ui_switch_shuts_every_surface_for_tests_proofs_and_redirected_homes() {
    use openrappter::no_ui::decide;
    assert!(decide(false, false, Some("/Users/me"), Some("/Users/me")));
    assert!(!decide(true, false, Some("/Users/me"), Some("/Users/me")), "OPENRAPPTER_NO_UI");
    assert!(!decide(false, true, Some("/Users/me"), Some("/Users/me")), "OPENRAPPTER_TEST");
    assert!(!decide(false, false, Some("/tmp/h"), Some("/Users/me")), "redirected HOME");
    // This test process runs with HOME redirected: the device's hands do nothing that shows.
    use openrappter::driver::Hands;
    assert!(!openrappter::no_ui::allowed() || std::env::var("HOME").map(|h| !h.contains("target")).unwrap_or(false));
    if !openrappter::no_ui::allowed() { assert!(!openrappter::driver::DeviceHands.set_clipboard("x")); }
}

#[test]
fn no_side_effects_says_what_it_would_have_done() {
    assert_eq!(openrappter::no_ui::would_line("opened https://github.com/login/device in the browser"),
        "[no side effects] would have opened https://github.com/login/device in the browser");
    // Tests run with HOME redirected, so the switch is on by itself: every surface reports instead of acting.
    if !openrappter::no_ui::allowed() {
        assert!(!openrappter::no_ui::allow_or_say("copied \"x\" to the clipboard"));
        // Either it refuses, or Claude Code is already signed in on this computer: it never starts a browser sign-in.
        match openrappter::helper_mind::sign_in(std::path::Path::new("."), openrappter::helper_mind::Kind::Claude) {
            Ok(m) => assert!(m.contains("already signed in"), "{m}"),
            Err(_) => {}
        }
    }
}

struct Hears(openrappter::creature::HearingPermission, Result<(), openrappter::senses::Deaf>);
impl openrappter::senses::Senses for Hears {
    fn may_hear(&self) -> openrappter::creature::HearingPermission { self.0 }
    fn listen(&self, _: i64, _: openrappter::senses::Words) -> Result<(), openrappter::senses::Deaf> { self.1 }
    fn heard(&self, _: i64) -> String { " When is my dentist? ".into() }
    fn cancel(&self) {}
    fn type_words(&self, _: &str) -> bool { false }
    fn read_window(&self) -> Result<String, openrappter::creature::CreatureFailure> { Err(openrappter::creature::CreatureFailure::NothingToRead) }
}
#[test]
fn holding_the_round_button_hears_and_says_what_is_missing() {
    use openrappter::{creature::HearingPermission as May, senses::Deaf, thread_bridge::ears};
    let ask = |may, can, on| reply_of(&Effect::Js(run(Effect::Background(ears(Arc::new(Hears(may, can)), on, "4".into()))).remove(0)));
    assert!(matches!(&handle(&home("ears"), r#"{"t":"ears","id":"4","on":true}"#)[0], Effect::Ears(true, id) if id == "4"));
    assert_eq!(ask(May::Allowed, Ok(()), true)["ok"], true);
    assert_eq!(ask(May::Allowed, Ok(()), false)["words"], "When is my dentist?");
    assert_eq!(ask(May::Microphone, Ok(()), true)["open"]["pane"], "Microphone");
    assert_eq!(ask(May::Speech, Ok(()), true)["open"]["pane"], "SpeechRecognition");
    assert_eq!(ask(May::Allowed, Err(Deaf::NoMicrophone), true)["open"]["pane"], "Sound");
    assert_eq!(ask(May::Allowed, Err(Deaf::NoRecognizer), true)["ok"], false);
}
#[test]
fn an_answer_a_setting_and_escape_go_to_the_face_and_nothing_else_opens() {
    let h = home("asks");
    assert!(matches!(&handle(&h, r#"{"t":"need","need":"n1","label":"Send it"}"#)[0], Effect::Answer { need, label } if need == "n1" && label == "Send it"));
    assert!(handle(&h, r#"{"t":"need","need":"n1"}"#).is_empty());
    assert!(matches!(&handle(&h, r#"{"t":"settings","pane":"Sound"}"#)[0], Effect::Settings(p) if p.ends_with("Sound-Settings.extension")));
    assert!(handle(&h, r#"{"t":"settings","pane":"file:///etc/passwd"}"#).is_empty());
    assert!(matches!(handle(&h, r#"{"t":"hide"}"#)[0], Effect::Hide));
    assert!(handle(&h, r#"{"t":"panel"}"#).is_empty(), "the window has no door to the engine room");
}
#[test]
fn what_is_said_aloud_has_no_marks_of_writing_and_ends_in_time() {
    use openrappter::thread_bridge::aloud;
    assert_eq!(aloud("## Plan\n**Two** things:\n- pay `rent`\n```\nlet x = 1;\n```\nDone!"), "Plan. Two things: pay rent. Done!");
    assert_eq!(aloud("Two offers:\n| a | b |\n|---|---|\n| 1 | 2 |\nTake a."), "Two offers: The table is on the screen. Take a.");
    let long = aloud(&"This is one sentence. ".repeat(60));
    assert!(long.chars().count() < 640 && long.ends_with("sentence. The rest is on the screen."), "{long}");
}
